import {
  type Catalog,
  type SourcePage,
  identity,
  value,
  compact,
  keyOf,
} from "./catalog.ts";

// Isolated rehearsal only. The existing delivery ledgers belong to one installation.
// Use after filtering eligibility. Unresolved outcomes and historical sends both block.
export async function claimCatalog(
  c: Catalog,
  page: string,
  listing: string,
  version: number,
) {
  const result = await c.db
    .prepare(
      `INSERT OR IGNORE INTO alerts(page,listing,created,state)
 SELECT s.page,s.listing,?,'sending' FROM catalog_listings s
 JOIN catalog_control c ON c.workspace=s.workspace
 WHERE s.workspace=? AND c.epoch=? AND c.mode='d1' AND s.page=? AND s.listing=? AND s.version=?
 AND NOT EXISTS (
   SELECT 1 FROM catalog_listings a JOIN
   (SELECT page,listing FROM alerts UNION ALL SELECT page,listing FROM promising_alerts) d
   ON d.page=a.page OR d.listing=a.listing
   WHERE a.workspace=s.workspace AND a.home=s.home
 )`,
    )
    .bind(Date.now(), c.workspace, c.epoch, page, listing, version)
    .run();
  return !!result.meta.changes;
}

// No summary here. The original verification_batches claim remains the only sender.
export async function settle(c: Catalog, row: SourcePage, version: number) {
  const { page, listing, state, request, target } = identity(row, true);
  if (
    !state ||
    !["Done", "Manual", "Blocked"].includes(state) ||
    !value(row, "Result")
  )
    return false;
  const result = await c.db
    .prepare(
      `UPDATE verification_requests SET checked=?,terminal=?
 WHERE terminal IS NULL AND batch=? AND page=? AND listing=? AND EXISTS(
 SELECT 1 FROM catalog_reviews r JOIN catalog_control c USING(workspace)
 WHERE c.workspace=? AND c.mode='d1' AND c.epoch=? AND r.page=? AND r.listing=? AND r.request=? AND r.version=? AND r.state=? AND r.payload=?
 )`,
    )
    .bind(
      Date.now(),
      state,
      value(row, "Batch"),
      target,
      listing,
      c.workspace,
      c.epoch,
      page,
      listing,
      request,
      version,
      state,
      JSON.stringify(row),
    )
    .run();
  return !!result.meta.changes;
}

// Review-only hint, never a merge. Require a matching building AND unit reference supplied privately.
export function crossPosts(
  rows: SourcePage[],
  references: Map<string, { building: string; unit: string }>,
) {
  const groups = new Map<string, SourcePage[]>();
  for (const row of rows) {
    const ref = references.get(compact(row.id));
    if (!ref?.building.trim() || !ref.unit.trim()) continue;
    const key = JSON.stringify([ref.building.trim(), ref.unit.trim()]);
    const set = groups.get(key) ?? [];
    set.push(row);
    groups.set(key, set);
  }
  return [...groups.values()]
    .filter((set) => new Set(set.map((x) => keyOf(x).split(":")[0])).size > 1)
    .map((set) => ({
      pages: set.map((x) => compact(x.id)),
      conflicts: ["Pets", "Lease"].filter(
        (k) =>
          new Set(
            set
              .map((x) => x.properties[k]?.select?.name || value(x, k))
              .filter(Boolean),
          ).size > 1,
      ),
    }));
}
