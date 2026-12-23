import {
  blockers,
  type Catalog,
  type Checks,
  control,
  type SourcePage,
  transition,
} from "../src/catalog.ts";
import { history } from "./catalog-view.ts";

export async function preflight(c: Catalog, checks: Checks) {
  const schema = await c.db
    .prepare("SELECT MAX(version) AS version FROM catalog_versions")
    .first<number>("version");
  const mapping = await history(c);
  const active = await c.db
    .prepare(
      "SELECT COUNT(*) AS n FROM catalog_reviews WHERE workspace=? AND state IN ('Working','Queued')",
    )
    .bind(c.workspace)
    .first<number>("n");
  const pending = await c.db
    .prepare(
      "SELECT COUNT(*) AS n FROM verification_requests WHERE terminal IS NULL",
    )
    .first<number>("n");
  return blockers({
    ...checks,
    schema: schema === 1 && checks.schema,
    mapping: !mapping.unresolved && checks.mapping,
    drained: !active && !pending && checks.drained,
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
  const paused = async () => {
    const state = await control(c);
    if (state?.mode !== "paused" || state.epoch !== c.epoch)
      throw Error("Fenced");
  };
  await paused();
  if (
    !Number.isSafeInteger(checkpoint) ||
    checkpoint < 0 ||
    blockers(checks).some((k) => k !== "drained" && k !== "reconciled")
  )
    throw Error("Hold");
  const { results } = await c.db
    .prepare(
      "SELECT seq,page,home,version,snapshot FROM catalog_events WHERE workspace=? AND seq>? AND actor!='shadow' ORDER BY seq LIMIT 21",
    )
    .bind(c.workspace, checkpoint)
    .all<Omit<Delta, "row"> & { snapshot: string }>();
  let last = checkpoint;
  for (const { snapshot, ...event } of results.slice(0, 20)) {
    await paused();
    if (
      !(await adapter.apply({
        ...event,
        row: JSON.parse(snapshot) as SourcePage,
      }))
    )
      throw Error("Unconfirmed rollback");
    last = event.seq;
  }
  if (results.length > 20) return { status: "more" as const, last };
  const held = await c.db
    .prepare(
      "SELECT stream FROM catalog_cursor WHERE workspace=? AND stream LIKE 'hold:%' LIMIT 20",
    )
    .bind(c.workspace)
    .all<{ stream: string }>();
  for (const { stream } of held.results) {
    await paused();
    if (!(await adapter.drain(stream.slice(5))))
      throw Error("Unconfirmed intake");
    await c.db
      .prepare(
        "DELETE FROM catalog_cursor WHERE workspace=? AND stream=? AND EXISTS(SELECT 1 FROM catalog_control WHERE workspace=? AND mode='paused' AND epoch=?)",
      )
      .bind(c.workspace, stream, c.workspace, c.epoch)
      .run();
  }
  if (held.results.length === 20) return { status: "more" as const, last };
  // Final comparison and stop-the-world proof are external operator attestations.
  return {
    status: "restored" as const,
    last,
    store: await transition(c, "paused", "notion", checks),
  };
}
