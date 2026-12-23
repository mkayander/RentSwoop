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
import { parseReview } from "@rentswoop/housing/evidence";
type Action =
  | { op: "claim" | "recover" }
  | { op: "complete"; result: string }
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
type RequestData = { workspace: string; epoch: number } & (
  Command | { op: "read" | "queue"; after: string }
);
export type Grant = {
  workspace: string;
  actor: string;
  operations: ReadonlySet<RequestData["op"]>;
};
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
// Private contract prototype. Authentication supplied by the isolated host, never by request fields.
export async function catalogCall(
  c: Catalog,
  authenticate: (credential: string) => Promise<Grant | null>,
  credential: string,
  input: RequestData,
) {
  const grant = await authenticate(credential);
  if (
    !grant ||
    !grant.actor ||
    grant.actor === "shadow" ||
    JSON.stringify(input).length > 32000 ||
    grant.workspace !== c.workspace ||
    input.workspace !== c.workspace ||
    !grant.operations.has(input.op)
  )
    throw Error("Denied");
  const current = await control(c);
  if (
    current?.mode !== "d1" ||
    current.epoch !== c.epoch ||
    input.epoch !== c.epoch
  )
    throw Error("Fenced");
  if (input.op === "read" || input.op === "queue") {
    const table = input.op === "queue" ? "catalog_reviews" : "catalog_listings";
    const { results } = await c.db
      .prepare(
        `SELECT page,version,payload FROM ${table} WHERE workspace=? AND page>? ORDER BY page LIMIT 21`,
      )
      .bind(c.workspace, input.after)
      .all<{ page: string; version: number; payload: string }>();
    return {
      items: results.slice(0, 20).map((x) => ({
        version: x.version,
        row: JSON.parse(x.payload) as SourcePage,
      })),
      after: results.length > 20 ? results[19].page : null,
    };
  }
  if (
    !("page" in input) ||
    typeof input.replay !== "string" ||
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
  switch (input.op) {
    case "claim":
      if (state !== "Queued" || owner) throw Error("Claimed");
      owner = actor;
      p.State = { select: { name: "Working" } };
      break;
    case "recover":
      if (state !== "Working") throw Error("Terminal");
      owner = undefined;
      p.State = { select: { name: "Queued" } };
      break;
    case "complete":
      if (
        state !== "Working" ||
        owner !== actor ||
        typeof input.result !== "string" ||
        !input.result.trim() ||
        input.result.length > 4000 ||
        parseReview(input.result, Date.parse(row.created_time), "Done")
          .malformed
      )
        throw Error("Invalid completion");
      p.Result = rich(input.result);
      p.State = { select: { name: "Done" } };
      break;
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
      p.Rating = { number: input.rating };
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
        if (prop) row.properties[field] = prop;
      }
      row.last_edited_time = input.source.last_edited_time;
      break;
    }
    default:
      throw Error("Unsupported");
  }
  const command = { row, owner, home, actor, expected, replay, opKey };
  return persist(c, command, queue, "d1");
}
