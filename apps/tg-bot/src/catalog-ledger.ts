import {
  type Catalog,
  type SourcePage,
  identity,
  value,
  compact,
  keyOf,
  fingerprint,
} from "./catalog.ts";

// Isolated rehearsal only. The existing delivery ledgers belong to one installation.
// Use after filtering eligibility. Unresolved outcomes and historical sends both block.
export async function claimCatalog(
  c: Catalog,
  page: string,
  listing: string,
  version: number,
  watermark?: number,
) {
  const result = await c.db
    .prepare(
      `INSERT OR IGNORE INTO alerts(page,listing,created,state)
 SELECT s.page,s.listing,?,'sending' FROM catalog_listings s
 JOIN catalog_control c ON c.workspace=s.workspace
 WHERE s.workspace=? AND c.epoch=? AND c.mode='d1' AND s.page=? AND s.listing=? AND s.version=?
 AND (? IS NULL OR (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=?)=?)
 AND NOT EXISTS (
   SELECT 1 FROM catalog_listings a JOIN
   (SELECT page,listing FROM alerts UNION ALL SELECT page,listing FROM promising_alerts) d
   ON d.page=a.page OR d.listing=a.listing
   WHERE a.workspace=s.workspace AND a.home=s.home
 )`,
    )
    .bind(
      Date.now(),
      c.workspace,
      c.epoch,
      page,
      listing,
      version,
      watermark ?? null,
      c.workspace,
      watermark ?? null,
    )
    .run();
  return !!result.meta.changes;
}

// No summary here. The original verification_batches claim remains the only sender.
export async function settle(c: Catalog, row: SourcePage, version: number) {
  const { page, listing, state, request, target } = identity(row, true);
  if (
    !state ||
    !["Done", "Manual", "Blocked", "Failed", "Expired"].includes(state) ||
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

// One requested apartment per batch in the private adapter. Seal duplicates too,
// so an old click replayed after the competing request closes cannot enqueue.
export async function enqueueCatalog(
  c: Catalog,
  batch: string,
  page: string,
  listing: string,
) {
  const { db, workspace, epoch } = c;
  const id = crypto.randomUUID().replaceAll("-", ""),
    now = Date.now(),
    stamp = new Date(now).toISOString();
  const request = batch + ":" + page;
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  const row: SourcePage = {
    id,
    url: "",
    created_time: stamp,
    last_edited_time: stamp,
    properties: {
      Request: { title: [{ plain_text: request }] },
      Batch: rich(batch),
      Apartment: rich(page),
      "Listing ID": rich(listing),
      State: { select: { name: "Queued" } },
      Result: rich(""),
    },
  };
  identity(row, true);
  const payload = JSON.stringify(row);
  const command = await fingerprint([epoch, request, listing]);
  const [claim] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO verification_requests(batch,page,listing,submitted)
 SELECT ?,page,listing,? FROM catalog_listings JOIN catalog_control USING(workspace)
 WHERE workspace=? AND epoch=? AND mode='d1' AND page=? AND listing=? AND stage IN ('New','Review','Shortlist')
 AND NOT EXISTS(SELECT 1 FROM verification_batches WHERE batch=?)
 AND NOT EXISTS(SELECT 1 FROM catalog_reviews WHERE workspace=? AND (request=? OR (listing=? AND state IN ('Queued','Working'))))
 AND NOT EXISTS(SELECT 1 FROM catalog_control WHERE workspace<>?)`,
      )
      .bind(
        batch,
        now,
        workspace,
        epoch,
        page,
        listing,
        batch,
        workspace,
        request,
        listing,
        workspace,
      ),
    db
      .prepare(
        `INSERT INTO catalog_reviews(workspace,request,page,listing,version,state,payload)
 SELECT ?,?,?,?,1,'Queued',? WHERE changes()=1`,
      )
      .bind(workspace, request, id, listing, payload),
    db
      .prepare(
        `INSERT INTO catalog_events(workspace,epoch,actor,replay,command,page,version,home,ingested,snapshot)
 SELECT ?,?,'enqueue',?,?,?,1,?,?,? WHERE changes()=1`,
      )
      .bind(workspace, epoch, request, command, id, id, now, payload),
    db
      .prepare(
        `INSERT OR IGNORE INTO verification_batches(batch,created)
 SELECT ?,? FROM catalog_control WHERE workspace=? AND epoch=? AND mode='d1'
 AND NOT EXISTS(SELECT 1 FROM catalog_control WHERE workspace<>?)
 AND EXISTS(SELECT 1 FROM catalog_listings WHERE workspace=? AND page=? AND listing=?)`,
      )
      .bind(batch, now, workspace, epoch, workspace, workspace, page, listing),
  ]);
  return claim.meta.changes ? id : null;
}
