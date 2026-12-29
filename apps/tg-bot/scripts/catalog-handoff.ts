import {
  blockers,
  type Catalog,
  type Checks,
  control,
  type SourcePage,
  transition,
} from "../src/catalog.ts";
import { sameEntry } from "../lib/journal.ts";
import { journalStore } from "./journal-store.ts";
import { latest, unpack } from "../src/operations.ts";
import { history } from "./catalog-view.ts";

async function journalReady(c: Catalog, checks: Checks) {
  const expected = checks.journal;
  const workspaces = await c.db
    .prepare("SELECT workspace FROM rental_backups GROUP BY workspace LIMIT 2")
    .all<{ workspace: string }>();
  if (!workspaces.success) return false;
  if (!expected)
    return (
      !workspaces.results.length &&
      !(await c.db.prepare("SELECT 1 FROM rental_journal LIMIT 1").first())
    );
  if (
    workspaces.results.length !== 1 ||
    workspaces.results[0].workspace !== expected.workspace
  )
    return false;
  const b = await latest(c.db, expected.workspace);
  if (!b || b.revision !== expected.revision || b.digest !== expected.digest)
    return false;
  const snapshot = await unpack(expected.workspace, b);
  if (snapshot.queue.some((q) => q.state === "Working" || q.state === "Queued"))
    return false;
  if (
    await c.db
      .prepare("SELECT 1 FROM rental_journal WHERE workspace<>? LIMIT 1")
      .bind(expected.workspace)
      .first()
  )
    return false;
  const events = await journalStore(c.db, expected.workspace).read();
  if (!events.complete || events.rows.length !== snapshot.rows.length)
    return false;
  const observed = new Map(events.rows.map((row) => [row.Event, row]));
  if (!snapshot.rows.every((row) => sameEntry(row, observed.get(row.Event))))
    return false;
  const queue = new Map(snapshot.queue.map((q) => [q.request, q]));
  const claims = await c.db
    .prepare(
      "SELECT batch||':'||page AS request,listing,terminal FROM verification_requests WHERE submitted IS NOT NULL OR terminal IS NOT NULL",
    )
    .all<{ request: string; listing: string; terminal: string | null }>();
  return (
    claims.success &&
    claims.results.every((claim) => {
      const entry = queue.get(claim.request);
      return entry?.listing === claim.listing && entry.state === claim.terminal;
    })
  );
}

export async function preflight(c: Catalog, checks: Checks) {
  const state = await control(c);
  const owners = await c.db
    .prepare("SELECT COUNT(*) AS n FROM catalog_control")
    .first<number>("n");
  const schema = await c.db
    .prepare(
      "SELECT CASE WHEN COUNT(*)=1 THEN MAX(version) END AS version FROM catalog_versions",
    )
    .first<number>("version");
  const mapping = await history(c);
  const drift = await c.db
    .prepare(
      `WITH current AS (
 SELECT workspace,page,version,payload,home FROM catalog_listings WHERE workspace=?
 UNION ALL SELECT workspace,page,version,payload,NULL FROM catalog_reviews WHERE workspace=?)
 SELECT EXISTS(SELECT 1 FROM current r LEFT JOIN catalog_events e
 ON e.workspace=r.workspace AND e.page=r.page AND e.version=r.version
 WHERE e.seq IS NULL OR e.snapshot<>r.payload OR (r.home IS NOT NULL AND e.home<>r.home)
 OR r.version<>(SELECT count(*) FROM catalog_events h WHERE h.workspace=r.workspace AND h.page=r.page))
 OR EXISTS(SELECT 1 FROM catalog_events e LEFT JOIN current r
 ON r.workspace=e.workspace AND r.page=e.page
 WHERE e.workspace=? AND (r.page IS NULL OR e.version<1 OR r.version<e.version)) AS drift`,
    )
    .bind(c.workspace, c.workspace, c.workspace)
    .first<number>("drift");
  const active = await c.db
    .prepare(
      "SELECT COUNT(*) AS n FROM catalog_reviews WHERE workspace=? AND state IN ('Working','Queued')",
    )
    .bind(c.workspace)
    .first<number>("n");
  const pending = await c.db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM verification_requests WHERE terminal IS NULL)
        + (SELECT COUNT(*) FROM votes WHERE done<>1 OR done IS NULL)
        + (SELECT COUNT(*) FROM verification_batches b WHERE b.completed IS NULL AND EXISTS (
             SELECT 1 FROM verification_requests r WHERE r.batch=b.batch)) AS n`,
    )
    .first<number>("n");
  return blockers({
    ...checks,
    restore: checks.restore === true && (await journalReady(c, checks)),
    fenced: owners === 1 && state?.epoch === c.epoch && checks.fenced,
    schema: schema === 1 && checks.schema,
    mapping: drift === 0 && !mapping.unresolved && checks.mapping,
    drained: active === 0 && pending === 0 && checks.drained,
  });
}

// Acknowledgement from an exclusive writer only after idempotent application and read-back.
// Store a private event reference for paused intake. Payloads stay at the upstream source.
export async function hold(c: Catalog, event: string) {
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(event)) throw Error("Invalid reference");
  const result = await c.db
    .prepare(
      `INSERT INTO catalog_cursor(workspace,stream,position,detail)
 SELECT workspace,?,?,'pending' FROM catalog_control WHERE workspace=? AND mode='paused' AND epoch=?
 ON CONFLICT(workspace,stream) DO UPDATE SET position=excluded.position`,
    )
    .bind("hold:" + event, String(c.epoch), c.workspace, c.epoch)
    .run();
  if (!result.meta.changes) throw Error("Fenced");
}
type Delta = {
  seq: number;
  page: string;
  version: number;
  home: string;
  row: SourcePage;
};
type Reconcile = {
  apply: (event: Delta) => Promise<boolean>;
  drain: (event: string) => Promise<boolean>;
};
export async function restore(
  c: Catalog,
  checkpoint: number,
  checks: Checks,
  adapter: Reconcile,
) {
  await requirePause(c);
  if (
    !Number.isSafeInteger(checkpoint) ||
    checkpoint < 0 ||
    blockers(checks).length
  )
    throw Error("Hold");
  if (checkpoint !== (await rollbackPosition(c)))
    throw Error("Invalid checkpoint");
  if ((await preflight(c, checks)).length) throw Error("Hold");
  const head = await c.db
    .prepare(
      "SELECT COALESCE(MAX(seq),0) AS n FROM catalog_events WHERE workspace=?",
    )
    .bind(c.workspace)
    .first<number>("n");
  if (head === null || checkpoint > head) throw Error("Invalid checkpoint");
  const { results } = await c.db
    .prepare(
      "SELECT seq,page,home,version,snapshot FROM catalog_events WHERE workspace=? AND seq>? AND actor!='shadow' ORDER BY seq LIMIT 21",
    )
    .bind(c.workspace, checkpoint)
    .all<Omit<Delta, "row"> & { snapshot: string }>();
  let last = checkpoint;
  for (const { snapshot, ...event } of results.slice(0, 20)) {
    await requirePause(c);
    if (
      !(await adapter.apply({
        ...event,
        row: JSON.parse(snapshot) as SourcePage,
      }))
    )
      throw Error("Unconfirmed rollback");
    last = event.seq;
  }
  if (results.length > 20 || (await drainHeld(c, adapter.drain))) {
    await saveCheckpoint(c, last, c.epoch - 1);
    return { status: "more" as const, last };
  }
  if (
    (await preflight(c, checks)).length ||
    checkpoint !== (await rollbackPosition(c))
  )
    throw Error("Hold");
  // Final comparison and stop-the-world proof are external operator attestations.
  return {
    status: "restored" as const,
    last,
    store: await transition(c, "paused", "notion", checks, head),
  };
}

async function requirePause(c: Catalog) {
  const state = await control(c);
  if (state?.mode !== "paused" || state.epoch !== c.epoch)
    throw Error("Fenced");
}

async function saveCheckpoint(c: Catalog, last: number, epoch: number) {
  const result = await c.db
    .prepare(
      "INSERT OR REPLACE INTO catalog_cursor(workspace,stream,position,detail) SELECT workspace,'handoff',?,? FROM catalog_control WHERE workspace=? AND epoch=? AND mode='paused'",
    )
    .bind(String(last), String(epoch), c.workspace, c.epoch)
    .run();
  if (!result.meta.changes) throw Error("Fenced");
}
async function drainHeld(c: Catalog, drain: Reconcile["drain"]) {
  const held = await c.db
    .prepare(
      "SELECT stream FROM catalog_cursor WHERE workspace=? AND stream LIKE 'hold:%' LIMIT 20",
    )
    .bind(c.workspace)
    .all<{ stream: string }>();
  for (const { stream } of held.results) {
    await requirePause(c);
    if (!(await drain(stream.slice(5)))) throw Error("Unconfirmed intake");
    await c.db
      .prepare(
        "DELETE FROM catalog_cursor WHERE workspace=? AND stream=? AND EXISTS(SELECT 1 FROM catalog_control WHERE workspace=? AND mode='paused' AND epoch=?)",
      )
      .bind(c.workspace, stream, c.workspace, c.epoch)
      .run();
  }
  return held.results.length === 20;
}

// The final overlap read must be from this handoff. No new writer until every
// paused source reference has a durable, idempotent downstream receipt.
export async function activate(
  c: Catalog,
  checks: Checks,
  drain: Reconcile["drain"],
) {
  await requirePause(c);
  if ((await preflight(c, checks)).length) throw Error("Hold");
  const readReceipt = () =>
    c.db
      .prepare(
        `SELECT position,detail,
 (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=?) AS checkpoint,
 (SELECT COUNT(*) FROM catalog_listings WHERE workspace=?) AS listings,
 (SELECT COUNT(*) FROM catalog_reviews WHERE workspace=?) AS reviews
 FROM catalog_cursor WHERE workspace=? AND stream='backfill'`,
      )
      .bind(c.workspace, c.workspace, c.workspace, c.workspace)
      .first<{
        position: string;
        detail: string;
        checkpoint: number;
        listings: number;
        reviews: number;
      }>();
  const receipt = await readReceipt();
  if (!receipt) throw Error("Missing reconciliation");
  const report = JSON.parse(receipt.detail);
  const age = Date.now() - Number(receipt.position);
  if (
    report.ready !== true ||
    report.epoch !== c.epoch - 1 ||
    report.watermark !== receipt.checkpoint ||
    report.inventory?.unchanged !== receipt.listings ||
    report.reviews?.unchanged !== receipt.reviews ||
    !Number.isSafeInteger(age) ||
    age < 0 ||
    age > 900000
  )
    throw Error("Incomplete reconciliation");
  if (await drainHeld(c, drain)) return { status: "more" as const };
  if ((await preflight(c, checks)).length) throw Error("Hold");
  const current = await readReceipt();
  const elapsed = Date.now() - Number(receipt.position);
  if (
    !current ||
    JSON.stringify(current) !== JSON.stringify(receipt) ||
    elapsed < 0 ||
    elapsed > 900000
  )
    throw Error("Reconciliation changed");
  await saveCheckpoint(c, receipt.checkpoint, c.epoch + 1);
  return {
    status: "active" as const,
    checkpoint: receipt.checkpoint,
    store: await transition(c, "paused", "d1", checks, receipt.checkpoint),
  };
}
export async function rollbackPosition(c: Catalog) {
  await requirePause(c);
  const value = await c.db
    .prepare(
      "SELECT position FROM catalog_cursor WHERE workspace=? AND stream='handoff' AND detail=?",
    )
    .bind(c.workspace, String(c.epoch - 1))
    .first<string>("position");
  return Number(value ?? 0);
}
