import { remoteCatalog } from "./catalog-remote.ts";
import type { Item } from "../lib/catalog-api.ts";
import { scanProperties } from "../src/notion-schema.ts";
import { collect } from "../src/evidence.ts";
import { identity, type SourcePage } from "../src/catalog.ts";

export type Selection = { mode: "d1"; workspace: string; epoch: number };
function decode(item: Item, queue: boolean, rating: string) {
  const row: SourcePage = {
    id: item.page,
    url: "",
    created_time: item.created,
    last_edited_time: item.edited,
    archived: item.inactive,
    properties: {},
  };
  const fields: Record<string, string> = queue
    ? {
        Request: "title",
        Batch: "rich_text",
        Apartment: "rich_text",
        "Listing ID": "rich_text",
        State: "select",
        Result: "rich_text",
      }
    : {
        ...scanProperties,
        [rating]: "number",
        "Housing facts": "rich_text",
        "Location evidence": "rich_text",
        "Rental evidence": "rich_text",
        Notes: "rich_text",
      };
  for (const [name, type] of Object.entries(fields)) {
    const value = item.fields[name];
    if (value === undefined) continue;
    if (
      value !== null &&
      (type === "number"
        ? typeof value !== "number" || !Number.isFinite(value)
        : typeof value !== "string")
    )
      throw Error("Invalid field");
    if (type === "url") row.properties[name] = { url: value as string | null };
    else if (type === "number")
      row.properties[name] = { number: value as number | null };
    else if (type === "title" || type === "rich_text")
      row.properties[name] = { [type]: [{ plain_text: value ?? "" }] };
    else
      row.properties[name] = {
        [type]:
          value === null
            ? null
            : { [type === "date" ? "start" : "name"]: value },
      };
  }
  const parsed = identity(row, queue);
  if (parsed.listing !== item.listing || parsed.page !== item.page)
    throw Error("Invalid identity");
  return row;
}
export async function analysisClient(
  choice: Selection,
  rating = "Rating",
  requests = 201,
) {
  const {
    RENTSWOOP_CATALOG_ORIGIN: origin,
    RENTSWOOP_ANALYSIS_TOKEN: token,
    RENTSWOOP_INSTALLATION: installation,
    RENTSWOOP_HOUSEHOLD: household,
  } = process.env;
  if (!origin || !token || !installation || !household || choice.mode !== "d1")
    throw Error("Missing analysis grant");
  const client = remoteCatalog(
    {
      origin,
      role: "analysis",
      token,
      target: {
        installation,
        household,
        workspace: choice.workspace,
        epoch: choice.epoch,
      },
    },
    requests,
  );
  if ((await client.capabilities()).ratingProperty !== rating)
    throw Error("Rating mismatch");
  return client;
}
export async function readAnalysis(
  choice: Selection,
  rating = "Rating",
  now = Date.now(),
  since?: number,
) {
  const client = await analysisClient(choice, rating);
  const listings = await client.inventory(),
    queue = await client.inventory("queue");
  if (listings.watermark !== queue.watermark) throw Error("Catalog drift");
  const all = listings.rows.map((item) => decode(item, false, rating));
  const ids = new Map(all.map((r) => [r.id, r]));
  const homes = new Map(listings.rows.map((item) => [item.page, item.home]));
  if (
    listings.rows.some(
      (item) => !item.home || homes.get(item.home) !== item.home,
    )
  )
    throw Error("Invalid alias");
  const records = queue.rows.map((item) => decode(item, true, rating));
  if (records.some((r) => !ids.has(identity(r, true).target!)))
    throw Error("Missing target");
  const evidence = collect(all, records, now, since);
  if (evidence.invalid) throw Error("Invalid evidence");
  return {
    rows: all.filter(
      (r) =>
        !r.archived &&
        ["New", "Review", "Shortlist"].includes(
          r.properties.Stage?.select?.name ?? "",
        ),
    ),
    evidence,
    watermark: listings.watermark,
    items: listings.rows,
  };
}
