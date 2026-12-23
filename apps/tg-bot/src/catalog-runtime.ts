import { alertFor, defaultPolicy } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import {
  type Catalog,
  type Mode,
  type SourcePage,
  identity,
  control,
} from "./catalog.ts";
import { catalogVote } from "./catalog-votes.ts";
import { claimCatalog, enqueueCatalog, settle } from "./catalog-ledger.ts";
import { collect, rankedInventory } from "./evidence.ts";
import { newMetrics, type ScanMetrics } from "./metrics.ts";
import { apartments, scanCutoff } from "./scan-query.ts";
import { assertGroup, type Env } from "./transport.ts";
import { enqueue, progress, reconcile, summarize } from "./verification.ts";
import worker, { deliverClaimedCard, scan } from "./worker.ts";

type RecordRow = {
  page: string;
  listing: string;
  version: number;
  payload: string;
  state?: string;
  request?: string;
};

// Take one transactional snapshot. Carry its revision into the claim so a price
// change or a new safety result during Telegram group checks invalidates it.
async function snapshot(c: Catalog, now: number) {
  const read = (sql: string) => c.db.prepare(sql).bind(c.workspace);
  const [marker, inventory, reviews] = await c.db.batch([
    c.db
      .prepare(
        "SELECT COALESCE((SELECT MAX(seq) FROM catalog_events WHERE workspace=?),0) AS watermark FROM catalog_control WHERE workspace=? AND mode='d1' AND epoch=?",
      )
      .bind(c.workspace, c.workspace, c.epoch),
    read(
      "SELECT page,listing,version,payload FROM catalog_listings WHERE workspace=? ORDER BY first_seen DESC,page LIMIT 2001",
    ),
    read(
      "SELECT page,request,state,listing,version,payload FROM catalog_reviews WHERE workspace=? ORDER BY page LIMIT 2001",
    ),
  ]);
  const watermark = (marker.results[0] as { watermark: number } | undefined)
    ?.watermark;
  if (
    typeof watermark !== "number" ||
    inventory.results.length > 2000 ||
    reviews.results.length > 2000
  )
    throw Error("Incomplete catalog");
  const decode = (record: RecordRow, queue: boolean) => {
    const row = JSON.parse(record.payload) as SourcePage;
    const { page, listing, state, request } = identity(row, queue);
    if (
      page !== record.page ||
      listing !== record.listing ||
      record.state !== state ||
      record.request !== request
    )
      throw Error("Catalog mismatch");
    return row;
  };
  const listings = inventory.results as RecordRow[];
  const rows = listings.map((r) => decode(r, false));
  const evidence = collect(
    rows,
    (reviews.results as RecordRow[]).map((r) => decode(r, true)),
    now,
  );
  if (evidence.invalid) throw Error("Invalid catalog evidence");
  return { rows, listings, watermark, evidence };
}

async function catalogScan(c: Catalog, e: Env, m: ScanMetrics) {
  const now = Date.now(),
    since = scanCutoff(e.START, now);
  if (!Number.isFinite(since)) throw Error("Invalid start date");
  const { rows, listings, watermark, evidence } = await snapshot(c, now);
  m.inventory = rows.length ? "complete" : "empty";
  m.queue = evidence.total ? "complete" : "empty";
  const channel = m.regular;
  for (const [i, row] of rows.entries()) {
    const a = alertFor(row, since, e.SEARCH_POLICY);
    if (!a) continue;
    channel.eligible++;
    if (evidence.held(row)) {
      channel.deferred++;
      continue;
    }
    if (!channel.claimed) await assertGroup(e);
    const { page, listing, version } = listings[i];
    if (!(await claimCatalog(c, page, listing, version, watermark))) {
      channel.suppressed++;
      continue;
    }
    await deliverClaimedCard(e, row, a, channel);
    if (channel.claimed >= 4) {
      m.inventory = "limited";
      break;
    }
  }
}

async function settleBatch(c: Catalog, e: Env, m: ScanMetrics) {
  const pending = await c.db
    .prepare(
      `SELECT r.payload,r.version FROM verification_requests v JOIN catalog_reviews r
 ON r.workspace=? AND r.request=v.batch||':'||v.page AND r.listing=v.listing
 WHERE v.terminal IS NULL AND r.state NOT IN ('Queued','Working') ORDER BY v.rowid LIMIT 8`,
    )
    .bind(c.workspace)
    .all<{ payload: string; version: number }>();
  for (const record of pending.results)
    await settle(c, JSON.parse(record.payload) as SourcePage, record.version);
  await summarize(e, m, c);
}

// Private rehearsal entry point only. Every operation checks the same expected
// epoch. A delayed invocation cannot reselect another writer after a switch.
export function workerStore(
  e: Env,
  selected?: { catalog: Catalog; mode: Mode },
) {
  async function resolve() {
    if (!selected) return;
    const { catalog: c, mode } = selected;
    const state = await control(c);
    if (
      c.db !== e.DB ||
      !state ||
      state.mode !== mode ||
      state.epoch !== c.epoch ||
      mode === "paused"
    )
      throw Error("Fenced");
    if (mode !== "d1") return;
    // No mixed authority for channels whose full catalog path has not been rehearsed.
    if (e.PROMISING === "on" || e.AVAILABILITY === "on" || e.EMAIL_REVIEW_UTC)
      throw Error("Unsupported catalog channel");
    return c;
  }
  return {
    async scan(m = newMetrics()) {
      const c = await resolve();
      if (c) await catalogScan(c, e, m);
      else await scan(e, m);
      return m;
    },
    async picks() {
      const c = await resolve(),
        policy = e.SEARCH_POLICY ?? defaultPolicy,
        now = Date.now();
      if (!c)
        return rankedInventory(
          e,
          await apartments(e, false, true),
          policy,
          now,
        );
      const { rows, evidence } = await snapshot(c, now);
      return rank(
        rows.filter(
          (r) =>
            !r.archived &&
            !r.in_trash &&
            ["New", "Review", "Shortlist"].includes(
              r.properties.Stage?.select?.name ?? "",
            ),
        ),
        policy,
        now,
        e.RATING_PROPERTY || "Rating",
        evidence.reviews,
      );
    },
    async request(batch: string, page: string, listing: string) {
      const c = await resolve();
      return c
        ? !!(await enqueueCatalog(c, batch, page, listing))
        : !!(await enqueue(e, [{ page, listing }], batch));
    },
    async reconcile(m = newMetrics()) {
      const c = await resolve();
      if (c) await settleBatch(c, e, m);
      else await reconcile(e, undefined, m);
      return m;
    },
    async vote(req: Request) {
      const c = await resolve();
      return c ? catalogVote(c, e, req) : (await worker.fetch(req, e)).ok;
    },
    async diagnostics() {
      const c = await resolve();
      const source = c ? "d1" : "notion";
      const ledger = await progress(e);
      if (!c) return { source, ledger };
      const { rows, evidence } = await snapshot(c, Date.now());
      return {
        source,
        ledger,
        inventory: rows.length,
        reviews: evidence.total,
        pending: evidence.pending,
      };
    },
  };
}
