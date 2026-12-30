import { type Catalog, type SourcePage, identity, control } from "./catalog.ts";
import { trial } from "@rentswoop/housing/promising";
import { collect } from "./evidence.ts";
import type { Env } from "./transport.ts";

type RecordRow = {
  page: string;
  listing: string;
  version: number;
  payload: string;
  delivered?: number;
  home?: string;
  state?: string;
  request?: string;
};

function decode(record: RecordRow, queue: boolean) {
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
}

// The operational journal needs every review but never the full inventory.
// A left join keeps dangling references visible so a broken link cannot
// silently remove evidence from a checkpoint.
export async function journalQueue(c: Catalog, now: number) {
  const [authority, reviews] = await c.db.batch([
    c.db
      .prepare(
        "SELECT 1 FROM catalog_control WHERE workspace=? AND mode='d1' AND epoch=? AND NOT EXISTS(SELECT 1 FROM catalog_control WHERE workspace<>?)",
      )
      .bind(c.workspace, c.epoch, c.workspace),
    c.db
      .prepare(
        `SELECT r.page,r.request,r.state,r.listing,r.version,r.payload,l.page AS target FROM catalog_reviews r
 LEFT JOIN catalog_listings l ON l.workspace=r.workspace AND l.listing=r.listing
 WHERE r.workspace=? ORDER BY r.page LIMIT 2001`,
      )
      .bind(c.workspace),
  ]);
  if (
    !authority.success ||
    !reviews.success ||
    authority.results.length !== 1 ||
    reviews.results.length > 2000
  )
    throw Error("Incomplete catalog queue");
  const records = (
    reviews.results as (RecordRow & { target: string | null })[]
  ).map((record) => {
    const row = decode(record, true);
    if (!record.target || !record.request?.endsWith(":" + record.target))
      throw Error("Catalog mismatch");
    return row;
  });
  if (collect([], records, now).invalid)
    throw Error("Invalid catalog evidence");
  return records;
}

// Take one transactional snapshot. Carry its revision into the claim so a price
// change or a new safety result during Telegram group checks invalidates it.
export async function snapshot(c: Catalog, now: number, pages?: string[]) {
  const read = (sql: string, review = false) =>
    c.db
      .prepare(sql)
      .bind(
        c.workspace,
        ...(pages
          ? [...(review ? [c.workspace] : []), JSON.stringify(pages)]
          : []),
      );
  const [marker, inventory, reviews] = await c.db.batch([
    c.db
      .prepare(
        "SELECT COALESCE((SELECT MAX(seq) FROM catalog_events WHERE workspace=?),0) AS watermark FROM catalog_control WHERE workspace=? AND mode='d1' AND epoch=?",
      )
      .bind(c.workspace, c.workspace, c.epoch),
    read(
      `SELECT page,listing,home,version,payload,EXISTS(SELECT 1 FROM alerts a WHERE a.page=l.page OR a.listing=l.listing) AS delivered
 FROM catalog_listings l WHERE workspace=? ${pages ? "AND page IN (SELECT value FROM json_each(?))" : ""} ORDER BY first_seen DESC,page LIMIT 2001`,
    ),
    read(
      `SELECT page,request,state,listing,version,payload FROM catalog_reviews r ${pages ? "INDEXED BY catalog_review_listing" : ""} WHERE workspace=? ${pages ? "AND listing IN (SELECT listing FROM catalog_listings WHERE workspace=? AND page IN (SELECT value FROM json_each(?)))" : ""} ORDER BY page LIMIT 2001`,
      true,
    ),
  ]);
  const watermark = (marker.results[0] as { watermark: number } | undefined)
    ?.watermark;
  if (
    !marker.success ||
    !inventory.success ||
    !reviews.success ||
    typeof watermark !== "number" ||
    inventory.results.length > 2000 ||
    reviews.results.length > 2000
  )
    throw Error("Incomplete catalog");
  const listings = inventory.results as RecordRow[];
  const rows = listings.map((r) => decode(r, false));
  const records = (reviews.results as RecordRow[]).map((r) => decode(r, true));
  const evidence = collect(rows, records, now);
  if (evidence.invalid) throw Error("Invalid catalog evidence");
  return { rows, listings, watermark, evidence, records };
}

export type BoundCatalog = Catalog & {
  read: () => ReturnType<typeof snapshot>;
};

export function bind(c: Catalog): BoundCatalog {
  let pending: ReturnType<typeof snapshot> | undefined;
  return { ...c, read: () => (pending ??= snapshot(c, Date.now())) };
}

// The legacy Telegram ledgers and credentials belong to one installation.
// Never infer a workspace or silently retry through another source.
export async function selectCatalog(e: Env): Promise<Env> {
  const choice = e.CATALOG_SELECTION;
  if (choice === undefined) return e;
  if (
    !choice ||
    !choice.workspace ||
    !Number.isSafeInteger(choice.epoch) ||
    choice.epoch < 1 ||
    !["notion", "d1", "shadow"].includes(choice.mode)
  )
    throw Error("Fenced");
  const c = { db: e.DB, workspace: choice.workspace, epoch: choice.epoch };
  const state = await control(c);
  if (
    !state ||
    state.mode !== choice.mode ||
    state.epoch !== choice.epoch ||
    (await e.DB.prepare(
      "SELECT 1 FROM catalog_control WHERE workspace<>? LIMIT 1",
    )
      .bind(choice.workspace)
      .first())
  )
    throw Error("Fenced");
  if (choice.mode !== "d1") return e;
  validateChannels(e, c);
  const ledgers = [
    "alerts",
    "votes",
    "promising_alerts",
    "catalog_events",
    "catalog_listings",
    "catalog_reviews",
    "catalog_cursor",
    "command_updates",
    "command_messages",
  ];
  if (e.VERIFICATION_SOURCE)
    ledgers.push("verification_requests", "verification_batches");
  if (e.AVAILABILITY === "on" || e.AVAILABILITY === "dry")
    ledgers.push("availability_watch", "availability_claim");

  if (
    !(await e.DB.prepare(
      `SELECT 1 WHERE (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN (SELECT value FROM json_each(?)))=?
 AND (SELECT count(*) FROM sqlite_master WHERE type='index' AND name IN ('catalog_watermark','catalog_review_listing'))=2
 AND (SELECT count(*) FROM catalog_versions)=1 AND EXISTS(SELECT 1 FROM catalog_versions WHERE version=1)`,
    )
      .bind(JSON.stringify(ledgers), ledgers.length)
      .first())
  )
    throw Error("Missing delivery ledger");
  return { ...e, catalog: bind(c) };
}

export function validateChannels(e: Env, c: Catalog) {
  if (
    (e.PROMISING !== undefined && !["on", "off"].includes(e.PROMISING)) ||
    (e.AVAILABILITY !== undefined &&
      !["on", "off", "dry"].includes(e.AVAILABILITY)) ||
    (e.EMAIL_REVIEW_UTC &&
      !/^([01]\d|2[0-3]):[0-5][05]$/.test(e.EMAIL_REVIEW_UTC)) ||
    (e.AVAILABILITY &&
      e.AVAILABILITY !== "off" &&
      (e.WATCH_WORKSPACE !== c.workspace || e.WATCH_RECONCILED !== "yes")) ||
    ((e.PROMISING === "on" || e.EMAIL_REVIEW_UTC) && !e.VERIFICATION_SOURCE)
  )
    throw Error("Unsupported catalog channel");
  if (e.PROMISING === "on") {
    trial(Number(e.PROMISING_FLOOR ?? 75), Number(e.PROMISING_CAP ?? 3));
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: e.PROMISING_ZONE ?? "Europe/Madrid",
    }).format(0);
  }
}
