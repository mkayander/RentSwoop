import { primaryIdentity } from "@rentswoop/housing";
import {
  control,
  fingerprint,
  identity,
  keyOf,
  persist,
  readPage,
  type Catalog,
  type SourcePage,
} from "./catalog.ts";
import { parseReview, reviewWriterLimit } from "@rentswoop/housing/evidence";
import { isReviewState, type ReviewState } from "@rentswoop/housing/review";
import { costEvidence } from "@rentswoop/housing/cost-evidence";
import {
  rentalColumn,
  field,
  rental,
  day,
} from "@rentswoop/housing/enrichment";
import { collect } from "./evidence.ts";
import type { Enrichment } from "../lib/catalog-api.ts";
export type Action =
  | Enrichment
  | { op: "claim" }
  | { op: "recover"; owner: string | null }
  | { op: "complete"; result: string; state?: ReviewState }
  | { op: "rate"; rating: number }
  | { op: "stage"; stage: string }
  | { op: "notes"; notes: string }
  | { op: "photo"; url: string }
  | { op: "alias"; home: string; proof: "confirmed-unit" }
  | { op: "intake"; source: SourcePage };
type Command = Action & {
  page: string;
  listing: string;
  expected: number;
  replay: string;
};
export type RequestData = { workspace: string; epoch: number } & (
  Command | { op: "read" | "queue"; after: string; exact?: string }
);
import { scanProperties } from "./notion-schema.ts";
const inventoryFields = {
  enrichment: ["Listing ID", "Rental evidence", "Fees", "Parking"],
  analysis: [
    ...Object.keys(scanProperties),
    "Housing facts",
    "Location evidence",
    "Rental evidence",
    "Notes",
  ],
  housing: [
    "Listing ID",
    "URL",
    "Apartment",
    "First seen",
    "Checked",
    "Stage",
    "Check",
    "Garage",
    "Pets",
    "Rent",
    "Fees",
    "Parking",
    "Beds",
    "Useful",
    "Built",
    "Office car",
    "Office transit",
    "Beach car",
    "Beach transit",
  ],
  photo: ["Listing ID", "URL", "Photo URL"],
  intake: [
    "Listing ID",
    "URL",
    "First seen",
    "Apartment",
    "Rent",
    "Fees",
    "Parking",
    "Beds",
    "Useful",
  ],
  review: [
    "Listing ID",
    "URL",
    "First seen",
    "Apartment",
    "Rent",
    "Fees",
    "Parking",
    "Beds",
    "Useful",
    "Stage",
    "Check",
    "Garage",
    "Pets",
  ],
};
export type Grant = {
  ratingProperty?: string;
  inventory?: keyof typeof inventoryFields | "operator";
  workspace: string;
  actor: string;
  operations: ReadonlySet<RequestData["op"]>;
};
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
function inventoryPage(
  row: SourcePage,
  scope: Grant["inventory"],
  rating = "Rating",
): SourcePage {
  if (scope === "operator") return row;
  if (!scope || !Object.hasOwn(inventoryFields, scope)) throw Error("Denied");
  const { id, created_time, last_edited_time, archived, in_trash } = row;
  const properties: SourcePage["properties"] = {};
  for (const field of scope === "analysis"
    ? [...inventoryFields.analysis, rating]
    : inventoryFields[scope]) {
    const value = row.properties[field];
    if (value) properties[field] = value;
  }
  return {
    id,
    url: "",
    created_time,
    last_edited_time,
    archived,
    in_trash,
    properties,
  };
}
// Private contract prototype. Authentication supplied by the isolated host, never by request fields.
export async function catalogCall(
  c: Catalog,
  authenticate: (credential: string) => Promise<Grant | null>,
  credential: string,
  input: RequestData,
  mode: "d1" | "shadow" = "d1",
) {
  const grant = await authenticate(credential);
  if (
    !grant ||
    !grant.actor ||
    ["shadow", "telegram", "enqueue"].includes(grant.actor) ||
    JSON.stringify(input).length > 32000 ||
    grant.workspace !== c.workspace ||
    input.workspace !== c.workspace ||
    (input.op === "read" &&
      (!grant.inventory ||
        (grant.inventory !== "operator" &&
          !Object.hasOwn(inventoryFields, grant.inventory)))) ||
    (grant.inventory === "housing" &&
      (input.op !== "read" || grant.operations.size !== 1)) ||
    !grant.operations.has(input.op)
  )
    throw Error("Denied");
  const current = await control(c);
  if (
    (mode === "shadow" && input.op !== "read" && input.op !== "queue") ||
    current?.mode !== mode ||
    current.epoch !== c.epoch ||
    input.epoch !== c.epoch
  )
    throw Error("Fenced");
  if (input.op === "read" || input.op === "queue") {
    const queue = input.op === "queue";
    const mayRecover = queue && grant.operations.has("recover");
    const table = queue ? "catalog_reviews" : "catalog_listings";
    // The watermark, expected count and page must describe the same transaction.
    const [meta, page] = await c.db.batch([
      c.db
        .prepare(
          `SELECT (SELECT count(*) FROM ${table} WHERE workspace=?${input.exact ? " AND page=?" : ""}) AS total, (SELECT coalesce(max(seq),0) FROM catalog_events WHERE workspace=?) AS watermark FROM catalog_control WHERE workspace=? AND epoch=? AND mode=?`,
        )
        .bind(
          c.workspace,
          ...(input.exact ? [input.exact] : []),
          c.workspace,
          c.workspace,
          c.epoch,
          mode,
        ),
      c.db
        .prepare(
          `SELECT page,${queue ? "page AS home" : "home"},version,listing,payload${mayRecover ? ",owner" : ""} FROM ${table} WHERE workspace=? AND page${input.exact ? "=" : ">"}? ORDER BY page LIMIT 21`,
        )
        .bind(c.workspace, input.exact ?? input.after),
    ]);
    const stamp = meta.results[0] as
      { total: number; watermark: number } | undefined;
    if (!stamp) throw Error("Fenced");
    const rows = page.results as {
      page: string;
      home: string;
      listing: string;
      version: number;
      payload: string;
      owner?: string | null;
    }[];
    return {
      total: Number(stamp.total),
      watermark: Number(stamp.watermark),
      items: rows.slice(0, 20).map((x) => {
        const raw: SourcePage = JSON.parse(x.payload);
        const id = identity(raw, queue);
        if (id.page !== x.page || id.listing !== x.listing)
          throw Error("Catalog mismatch");
        const row = queue
          ? raw
          : inventoryPage(raw, grant.inventory, grant.ratingProperty);
        return {
          home: x.home,
          row,
          version: x.version,
          ...(mayRecover ? { owner: x.owner } : {}),
        };
      }),
      after: rows.length > 20 ? rows[19].page : null,
    };
  }
  if (
    !("page" in input) ||
    typeof input.replay !== "string" ||
    !input.replay.trim() ||
    input.replay.length > 120
  )
    throw Error("Invalid operation");
  const { page, listing, replay, expected } = input;
  const queue = ["claim", "recover", "complete"].includes(input.op);
  const actor = grant.actor;
  const old = await readPage(c, page, queue);
  const opKey = await fingerprint([c.epoch, input]);
  const receipt = await c.db
    .prepare(
      "SELECT version,command FROM catalog_events WHERE workspace=? AND actor=? AND replay=?",
    )
    .bind(c.workspace, actor, replay)
    .first<{ version: number; command: string }>();
  if (receipt) {
    if (receipt.command !== opKey) throw Error("Replay conflict");
    return receipt.version;
  }
  if ((old?.version ?? 0) !== expected || (old && keyOf(old.row) !== listing))
    throw Error("Conflict");
  const row =
    old?.row ?? (input.op === "intake" ? structuredClone(input.source) : null);
  if (!row || identity(row, queue).page !== page || keyOf(row) !== listing)
    throw Error("Invalid target");
  let owner = old?.owner,
    home = old?.home;
  const p = row.properties;
  const state = p.State?.select?.name;
  if (
    queue &&
    p.Result?.rich_text?.some((t) => t.plain_text.trim()) &&
    ["Working", "Queued"].includes(state ?? "")
  )
    throw Error("Unsettled evidence");
  let observed: string | undefined;
  switch (input.op) {
    case "enrich": {
      const now = Date.now(),
        first = Date.parse(p["First seen"]?.date?.start ?? "");
      if (
        primaryIdentity(p.URL?.url ?? "") !== listing ||
        row.archived ||
        row.in_trash ||
        !Number.isFinite(first) ||
        first > now ||
        now - first > 30 * day ||
        !["New", "Review", "Shortlist"].includes(p.Stage?.select?.name ?? "") ||
        ["Blocked", "Conflict"].includes(p.Check?.select?.name ?? "") ||
        !Number.isSafeInteger(input.watermark) ||
        input.watermark < 1 ||
        (await c.db
          .prepare(
            "SELECT coalesce(max(seq),0) AS head FROM catalog_events WHERE workspace=?",
          )
          .bind(c.workspace)
          .first<number>("head")) !== input.watermark ||
        (!input.text && !Object.keys(input.costs).length)
      )
        throw Error("Invalid enrichment target");
      const result = await c.db
        .prepare(
          "SELECT page,request,state,payload FROM catalog_reviews WHERE workspace=? AND listing=? LIMIT 2001",
        )
        .bind(c.workspace, listing)
        .all<{
          page: string;
          request: string;
          state: string;
          payload: string;
        }>();
      if (!result.success || result.results.length > 2000)
        throw Error("Invalid review coverage");
      const reviews = result.results.map((record) => {
        const review: SourcePage = JSON.parse(record.payload);
        const id = identity(review, true);
        if (
          id.target !== page ||
          id.listing !== listing ||
          id.state !== record.state ||
          id.request !== record.request ||
          id.page !== record.page
        )
          throw Error("Invalid review mapping");
        return review;
      });
      const evidence = collect([row], reviews, now);
      if (
        evidence.invalid ||
        evidence.held(row) ||
        evidence.busy.has(page) ||
        evidence.providerStops.has(page)
      )
        throw Error("Conflict with review");
      const priorSnapshot = JSON.stringify(row);
      const allowed = costEvidence(row, evidence.reviews.get(row.id), now);
      for (const [k, v] of Object.entries(input.costs)) {
        if (
          (k !== "Parking" && k !== "Fees") ||
          p[k]?.number !== null ||
          allowed.state !== "supported" ||
          allowed.patch[k] !== v
        )
          throw Error("Conflict with cost evidence");
        p[k] = { number: v };
      }
      if (input.text !== null) {
        if (!Array.isArray(p[rentalColumn]?.rich_text))
          throw Error("Invalid rental mapping");
        const prior = field(row, rentalColumn);
        if (
          prior &&
          !(await c.db
            .prepare(
              "SELECT 1 FROM catalog_events WHERE workspace=? AND page=? AND actor=? AND version=? AND observed IS NOT NULL AND snapshot=?",
            )
            .bind(c.workspace, page, actor, expected, priorSnapshot)
            .first())
        )
          throw Error("Conflict with manual evidence");
        p[rentalColumn] = rich(input.text);
        const estimate = rental(row, now);
        if (!estimate || now - estimate.at > 900000)
          throw Error("Invalid rental evidence");
        observed = new Date(estimate.at).toISOString();
      }
      break;
    }
    case "claim":
      if (state !== "Queued" || owner) throw Error("Claimed");
      owner = actor;
      p.State = { select: { name: "Working" } };
      break;
    case "recover":
      if (state !== "Working" || (owner ?? null) !== input.owner)
        throw Error("Recovery conflict");
      owner = undefined;
      p.State = { select: { name: "Queued" } };
      break;
    case "complete": {
      const terminal = input.state === undefined ? "Done" : input.state;
      if (
        state !== "Working" ||
        owner !== actor ||
        !isReviewState(terminal) ||
        typeof input.result !== "string" ||
        !input.result.trim() ||
        input.result.length > reviewWriterLimit ||
        (["Failed", "Expired"].includes(terminal) &&
          /^\s*RS\d+:/im.test(input.result)) ||
        parseReview(input.result, Date.parse(row.created_time), terminal)
          .malformed
      )
        throw Error("Invalid completion");
      p.Result = rich(input.result);
      p.State = { select: { name: terminal } };
      break;
    }
    case "photo":
      if (p["Photo URL"]?.url || !input.url) throw Error("Photo conflict");
      p["Photo URL"] = { url: input.url };
      break;
    case "rate":
      if (
        !Number.isInteger(input.rating) ||
        input.rating < 1 ||
        input.rating > 5
      )
        throw Error("Invalid rating");
      p[grant.ratingProperty ?? "Rating"] = { number: input.rating };
      break;
    case "stage":
      if (!["New", "History", "Shortlist", "Review"].includes(input.stage))
        throw Error("Invalid stage");
      p.Stage = { select: { name: input.stage } };
      break;
    case "notes":
      if (typeof input.notes !== "string" || input.notes.length > 2000)
        throw Error("Invalid notes");
      p.Notes = rich(input.notes);
      break;
    case "alias": {
      const anchor = await readPage(c, input.home);
      if (
        input.proof !== "confirmed-unit" ||
        !anchor ||
        (input.home !== page && anchor.home !== input.home)
      )
        throw Error("Unconfirmed unit");
      home = input.home;
      break;
    }
    case "intake": {
      const incoming = identity(input.source, false);
      if (
        incoming.page !== page ||
        incoming.listing !== listing ||
        (old &&
          Date.parse(input.source.last_edited_time) <=
            Date.parse(row.last_edited_time))
      )
        throw Error("Stale source");
      if (!old) {
        if (row.archived || row.in_trash) throw Error("Inactive source");
        row.properties = {
          "Listing ID": rich(listing),
          "First seen": p["First seen"],
          Stage: { select: { name: "New" } },
        };
      }
      for (const field of [
        "URL",
        "Apartment",
        "Rent",
        "Fees",
        "Parking",
        "Beds",
        "Useful",
      ]) {
        const prop = input.source.properties[field];
        if (!prop) continue;
        if (!["URL", "Apartment"].includes(field)) {
          if (prop.number == null) continue;
          if (
            !Number.isFinite(prop.number) ||
            prop.number < 0 ||
            (field === "Beds" && !Number.isSafeInteger(prop.number)) ||
            (field === "Rent" && prop.number === 0)
          )
            throw Error("Invalid amount");
          row.properties[field] = { number: prop.number };
        } else row.properties[field] = prop;
      }
      row.last_edited_time = input.source.last_edited_time;
      break;
    }
    default:
      throw Error("Unsupported");
  }
  const command = {
    row,
    owner,
    home,
    actor,
    expected,
    replay,
    opKey,
    observed,
    watermark: input.op === "enrich" ? input.watermark : undefined,
  };
  return persist(c, command, queue, "d1");
}
