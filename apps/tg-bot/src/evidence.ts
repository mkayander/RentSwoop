import type { Apartment, SearchPolicy } from "@rentswoop/housing";
import {
  inheritRisks,
  parseReview,
  type Review,
} from "@rentswoop/housing/evidence";
import { rank } from "@rentswoop/housing/ranking";
import { notion, type Env } from "./transport.ts";

type Source = Pick<Env, "NOTION" | "NOTION_SOURCE" | "VERIFICATION_SOURCE">;
type RecordPage = Apartment & {
  created_time: string;
  last_edited_time: string;
};
const normalize = (id: string) => id.replaceAll("-", "").toLowerCase();
const fields = [
  "Request",
  "Batch",
  "Apartment",
  "Listing ID",
  "State",
  "Result",
];
async function pages<T>(e: Source, path: string, query: object) {
  const all: T[] = [];
  const cursors = new Set<string>();
  let start_cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page: {
      results: T[];
      has_more: boolean;
      next_cursor: string | null;
    } = await notion(e, path, { ...query, page_size: 100, start_cursor });
    all.push(...page.results);
    if (page.has_more === false) return all;
    if (!page.next_cursor || cursors.has(page.next_cursor)) break;
    start_cursor = page.next_cursor;
    cursors.add(start_cursor);
  }
  throw Error("Incomplete queue");
}
// Local installs may have the queue bound only as a Worker secret.
async function discover(e: Source) {
  const candidates = (
    await pages<Apartment>(e, "search", {
      filter: { property: "object", value: "data_source" },
    })
  ).filter((row) => fields.every((field) => row.properties[field]));
  if (candidates.length !== 1) throw Error("Ambiguous queue");
  return candidates[0].id;
}
const plain = (parts?: { plain_text: string }[]) =>
  parts?.map((p) => p.plain_text).join("") ?? "";
function collect(rows: Apartment[], records: RecordPage[]) {
  const reviews = new Map<string, Review>();
  const created = new Map<string, number>();
  const counts = new Map<string, number>();
  const request = (row: Apartment) => plain(row.properties.Request?.title);
  for (const row of records)
    counts.set(request(row), (counts.get(request(row)) ?? 0) + 1);
  let pending = 0,
    invalid = 0;
  const inventory = new Map(rows.map((row) => [normalize(row.id), row]));
  for (const row of records.toSorted(
    (a, b) =>
      (Date.parse(a.created_time) || 0) - (Date.parse(b.created_time) || 0),
  )) {
    const p = row.properties;
    const state = p.State?.select?.name;
    const page = plain(p.Apartment?.rich_text);
    const batch = plain(p.Batch?.rich_text);
    const id = plain(p["Listing ID"]?.rich_text);
    const target = inventory.get(page);
    const time = Date.parse(row.created_time);
    const body = plain(p.Result?.rich_text).trim();
    if (
      !/^[a-f0-9]{32}$/.test(page) ||
      !id.trim() ||
      !/^[a-zA-Z0-9]{1,48}$/.test(batch) ||
      request(row) !== batch + ":" + page ||
      counts.get(request(row)) !== 1 ||
      !Number.isFinite(time) ||
      (target &&
        plain(target.properties["Listing ID"]?.rich_text).trim() !== id)
    ) {
      invalid++;
      continue;
    }
    if (state === "Queued" || state === "Working") {
      pending++;
      continue;
    }
    if (state === "Failed" || state === "Expired") continue;
    if (
      !state ||
      !["Blocked", "Manual", "Done"].includes(state) ||
      !body ||
      body.length > 4000
    ) {
      invalid++;
      continue;
    }
    if (!target || row.archived || row.in_trash) continue;
    const review = parseReview(
      body,
      Date.parse(row.last_edited_time) || time,
      state,
    );
    if (review.malformed) invalid++;
    if (time > (created.get(page) ?? -Infinity)) {
      const previous = reviews.get(target.id);
      reviews.set(
        target.id,
        previous ? inheritRisks(review, previous) : review,
      );
      created.set(page, time);
    } else if (time === created.get(page)) {
      reviews.delete(target.id);
      invalid++;
    }
  }
  return {
    status: "ok" as const,
    reviews,
    total: records.length,
    pending,
    invalid,
  };
}
export async function loadEvidence(e: Source, rows: Apartment[]) {
  try {
    const source = e.VERIFICATION_SOURCE ?? (await discover(e));
    if (
      !/^[a-zA-Z0-9-]+$/.test(source) ||
      normalize(source) === normalize(e.NOTION_SOURCE)
    )
      throw Error("Invalid queue");
    const query = fields
      .map((k) => "filter_properties=" + encodeURIComponent(k))
      .join("&");
    return collect(
      rows,
      await pages<RecordPage>(
        e,
        "data_sources/" + source + "/query?" + query,
        {},
      ),
    );
  } catch {
    return {
      status: "unavailable" as const,
      reviews: new Map<string, Review>(),
      total: 0,
      pending: 0,
      invalid: 0,
    };
  }
}
export async function rankedInventory(
  e: Env,
  rows: Apartment[],
  policy: SearchPolicy,
  now: number,
) {
  const evidence = e.VERIFICATION_SOURCE
    ? await loadEvidence(e, rows)
    : undefined;
  return rank(
    rows,
    policy,
    now,
    e.RATING_PROPERTY || "Rating",
    evidence?.reviews,
  );
}
