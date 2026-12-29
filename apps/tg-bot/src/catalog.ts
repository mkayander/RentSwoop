import type { Apartment } from "@rentswoop/housing";
import { listingMedia } from "./listing-media.ts";

export type SourcePage = Apartment & {
  created_time: string;
  last_edited_time: string;
};
export type Mode = "notion" | "shadow" | "paused" | "d1";
export type Catalog = { db: D1Database; workspace: string; epoch: number };
export type Mutation = {
  actor: string;
  replay: string;
  expected: number;
  row: SourcePage;
  home?: string;
  owner?: string;
  observed?: string;
  opKey?: string;
  watermark?: number;
};
// Only retain the command fingerprint beside the source snapshot.
export async function fingerprint(input: unknown) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(input)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
export const value = (row: Apartment, key: string) =>
  row.properties[key]?.rich_text
    ?.map((p) => p.plain_text)
    .join("")
    .trim() ?? "";
export const keyOf = (row: Apartment) =>
  value(row, "Listing ID").replace(/^[^:]+/, (p) => p.toLowerCase());
const hex = /^[0-9a-f]{32}$/;
export function identity(row: SourcePage, queue: boolean) {
  const page = compact(row.id),
    listing = keyOf(row),
    p = row.properties;
  if (
    !hex.test(page) ||
    !/^[-\w.]+:[\w.-]{1,180}$/.test(listing) ||
    ![row.created_time, row.last_edited_time].every((t) =>
      Number.isFinite(Date.parse(t)),
    )
  )
    throw Error("Invalid identity");
  if (queue) {
    const request = p.Request?.title?.map((x) => x.plain_text).join("");
    const batch = value(row, "Batch"),
      target = value(row, "Apartment"),
      state = p.State?.select?.name;
    if (
      !hex.test(target) ||
      !/^[a-zA-Z0-9]{1,48}$/.test(batch) ||
      request !== batch + ":" + target ||
      !state ||
      ![
        "Working",
        "Queued",
        "Done",
        "Manual",
        "Blocked",
        "Failed",
        "Expired",
      ].includes(state)
    )
      throw Error("Invalid request");
    return { page, listing, request, state, target };
  }
  const media = listingMedia(row, page, listing);
  if (
    !media.listing ||
    ["Rent", "Fees", "Parking"].some(
      (k) =>
        p[k]?.number != null &&
        (!Number.isFinite(p[k].number) || p[k].number! < 0),
    ) ||
    (p["Photo URL"]?.url && !media.photo)
  )
    throw Error("Invalid media");
  return { page, listing };
}

export async function control({ db, workspace }: Catalog) {
  return db
    .prepare("SELECT epoch,mode FROM catalog_control WHERE workspace=?")
    .bind(workspace)
    .first<{ epoch: number; mode: Mode }>();
}

const required = [
  "backup",
  "restore",
  "schema",
  "mapping",
  "parity",
  "actors",
  "view",
  "headroom",
  "drained",
  "fenced",
  "reconciled",
] as const;
export type JournalFence = {
  workspace: string;
  revision: number;
  digest: string;
};
export type Checks = Partial<Record<(typeof required)[number], boolean>> & {
  journal?: JournalFence;
};
export const blockers = (checks: Checks) =>
  required.filter((k) => checks[k] !== true);
export async function transition(
  c: Catalog,
  from: Mode,
  to: Mode,
  checks: Checks = {},
  expectedHead?: number,
) {
  if (!(
    (from === "notion" && to === "shadow") ||
    (from !== "paused" && to === "paused") ||
    (from === "paused" &&
      (to === "d1" || to === "notion") &&
      !blockers(checks).length)
  ))
    throw Error("Hold");
  // A journal can advance independently of the catalog watermark. Gate the
  // final handoff in the same statement, including a late first checkpoint.
  const journal = checks.journal;
  const guard =
    expectedHead === undefined
      ? ""
      : ` AND NOT EXISTS(SELECT 1 FROM verification_requests WHERE terminal IS NULL)
 AND NOT EXISTS(SELECT 1 FROM votes WHERE done IS NOT 1)
 AND NOT EXISTS(SELECT 1 FROM verification_batches b WHERE b.completed IS NULL AND EXISTS(SELECT 1 FROM verification_requests r WHERE r.batch=b.batch))
 AND NOT EXISTS(SELECT 1 FROM catalog_reviews WHERE workspace=catalog_control.workspace AND state IN ('Queued','Working'))
 AND ${journal ? "NOT EXISTS(SELECT 1 FROM rental_backups WHERE workspace<>? OR revision>?) AND EXISTS(SELECT 1 FROM rental_backups WHERE workspace=? AND revision=? AND digest=?)" : "NOT EXISTS(SELECT 1 FROM rental_backups) AND NOT EXISTS(SELECT 1 FROM rental_journal)"}`;
  const result = await c.db
    .prepare(
      `UPDATE catalog_control SET epoch=epoch+1,mode=? WHERE workspace=? AND epoch=? AND mode=? AND NOT EXISTS (SELECT 1 FROM catalog_cursor h WHERE h.workspace=catalog_control.workspace AND h.stream LIKE 'hold:%') AND (? IS NULL OR (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=catalog_control.workspace)=?) ${guard} RETURNING epoch`,
    )
    .bind(
      to,
      c.workspace,
      c.epoch,
      from,
      expectedHead ?? null,
      expectedHead ?? null,
      ...(expectedHead !== undefined && journal
        ? [
            journal.workspace,
            journal.revision,
            journal.workspace,
            journal.revision,
            journal.digest,
          ]
        : []),
    )
    .first<{ epoch: number }>();
  if (!result) throw Error("Fenced");
  return { ...c, epoch: result.epoch };
}

export async function readPage(c: Catalog, page: string, queue = false) {
  const result = await c.db
    .prepare(
      queue
        ? "SELECT version,owner,payload FROM catalog_reviews WHERE workspace=? AND page=?"
        : "SELECT version,home,payload FROM catalog_listings WHERE workspace=? AND page=?",
    )
    .bind(c.workspace, page)
    .first<{
      version: number;
      payload: string;
      home?: string;
      owner?: string;
    }>();
  return (
    result && {
      version: result.version,
      home: result.home,
      owner: result.owner,
      row: JSON.parse(result.payload) as SourcePage,
    }
  );
}

// Internal adapter only. Authorize and reduce the command before entering this transaction.
export type VoteReceipt = {
  update: number;
  message: number;
  room: string;
  who: string;
  rating: number;
  buttons?: string;
  promising: boolean;
};
export async function persist(
  c: Catalog,
  m: Mutation,
  queue = false,
  mode: "shadow" | "d1" = "shadow",
  vote?: VoteReceipt,
) {
  const { db, workspace, epoch } = c,
    { row, expected, actor, replay } = m;
  const { page, listing, request, state, target } = identity(row, queue);
  const home = m.home ?? page;
  if (
    !hex.test(home) ||
    (m.observed !== undefined && !Number.isFinite(Date.parse(m.observed))) ||
    !Number.isSafeInteger(expected) ||
    expected < 0 ||
    !actor ||
    !replay
  )
    throw Error("Invalid command");
  const command = m.opKey ?? (await fingerprint([epoch, queue, m]));
  const table = queue ? "catalog_reviews" : "catalog_listings";
  const snapshot = JSON.stringify(row);
  const alias = !queue && home !== page;
  const guard = queue
    ? " AND EXISTS (SELECT 1 FROM catalog_listings WHERE workspace=? AND page=? AND listing=?)"
    : alias
      ? ` AND EXISTS (SELECT 1 FROM catalog_listings WHERE workspace=? AND page=? AND home=?)
 AND NOT EXISTS (SELECT 1 FROM catalog_listings WHERE workspace=? AND home=? AND page<>?)`
      : "";
  // Revalidate the exact delivery, order and menu generation in the write
  // transaction. A concurrent edit can retire a button while resolving its hash.
  const voteGuard = vote
    ? ` AND NOT EXISTS(SELECT 1 FROM catalog_control WHERE workspace<>?)
 AND NOT EXISTS(SELECT 1 FROM votes WHERE update_id=? OR (page=? AND who=? AND update_id>?))
 AND ${
   vote.buttons !== undefined
     ? `EXISTS(SELECT 1 FROM command_messages WHERE message=? AND buttons=? AND created>?)`
     : `1=(SELECT COUNT(*)=1 AND MAX(page)=? AND MAX(listing)=? FROM (SELECT listing,page FROM alerts WHERE message=? AND state='sent'
 UNION ALL SELECT listing,page FROM promising_alerts WHERE message=? AND state='sent' AND room=? AND ?=1))`
 }`
    : "";
  const voteParams = vote
    ? [
        workspace,
        vote.update,
        page,
        vote.who,
        vote.update,
        ...(vote.buttons !== undefined
          ? [vote.message, vote.buttons, Date.now() - 86400000]
          : [
              page,
              listing,
              vote.message,
              vote.message,
              vote.room,
              Number(vote.promising),
            ]),
      ]
    : [];
  // A concurrent review can invalidate the assessment without changing the listing.
  const snapshotGuard =
    m.watermark === undefined
      ? ""
      : " AND (SELECT coalesce(max(seq),0) FROM catalog_events WHERE workspace=?)=?";
  const add = db
    .prepare(
      `INSERT INTO catalog_events(workspace,epoch,actor,replay,command,page,version,home,observed,ingested,snapshot)
 SELECT workspace,epoch,?,?,?,?,?,?,?,?,? FROM catalog_control WHERE workspace=? AND epoch=? AND mode=?
 AND COALESCE((SELECT version FROM ${table} WHERE workspace=? AND page=?),0)=?
 ${guard} ${voteGuard} ${snapshotGuard} ON CONFLICT(workspace,actor,replay) DO NOTHING`,
    )
    .bind(
      actor,
      replay,
      command,
      page,
      expected + 1,
      home,
      m.observed ?? null,
      Date.now(),
      snapshot,
      workspace,
      epoch,
      mode,
      workspace,
      page,
      expected,
      ...(queue
        ? [workspace, target, listing]
        : alias
          ? [workspace, home, home, workspace, page, page]
          : []),
      ...voteParams,
      ...(m.watermark === undefined ? [] : [workspace, m.watermark]),
    );
  // changes() refers to the immediately preceding statement in this D1 batch.
  const update = queue
    ? db
        .prepare(
          `INSERT INTO catalog_reviews(workspace,request,page,listing,version,owner,state,payload)
 SELECT ?,?,?,?,?,?,?,? WHERE changes()=1 ON CONFLICT(workspace,page) DO UPDATE SET
 version=CASE WHEN request=excluded.request AND listing=excluded.listing THEN excluded.version END,owner=excluded.owner,state=excluded.state,payload=excluded.payload
`,
        )
        .bind(
          workspace,
          request,
          page,
          listing,
          expected + 1,
          m.owner ?? null,
          state,
          snapshot,
        )
    : db
        .prepare(
          `INSERT INTO catalog_listings(workspace,listing,page,home,version,stage,first_seen,payload)
 SELECT ?,?,?,?,?,?,?,? WHERE changes()=1 ON CONFLICT(workspace,page) DO UPDATE SET
 version=CASE WHEN listing=excluded.listing AND first_seen IS excluded.first_seen THEN excluded.version END,home=excluded.home,stage=excluded.stage,payload=excluded.payload
`,
        )
        .bind(
          workspace,
          listing,
          page,
          home,
          expected + 1,
          row.properties.Stage?.select?.name ?? "",
          row.properties["First seen"]?.date?.start ?? null,
          snapshot,
        );
  const writes = await db.batch<{ command: string }>([
    add,
    update,
    ...(vote
      ? [
          db
            .prepare(
              "INSERT INTO votes(update_id,page,who,rating,done) SELECT ?,?,?,?,1 WHERE changes()=1",
            )
            .bind(vote.update, page, vote.who, vote.rating),
        ]
      : []),
    db
      .prepare(
        "SELECT command FROM catalog_events WHERE workspace=? AND actor=? AND replay=?",
      )
      .bind(workspace, actor, replay),
  ]);
  if (
    (vote && !writes[0].meta.changes) ||
    writes.at(-1)?.results[0]?.command !== command
  )
    throw Error("Conflict");
  return expected + 1;
}
