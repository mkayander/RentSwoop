import type { Apartment, SearchPolicy } from "@rentswoop/housing";
import {
  alertHold,
  inheritRisks,
  parseReview,
  reviewTerms,
  type Review,
} from "@rentswoop/housing/evidence";
import { rank } from "@rentswoop/housing/ranking";
import { notion, type Env } from "./transport.ts";

type Source = Pick<Env, "NOTION" | "NOTION_SOURCE" | "VERIFICATION_SOURCE">;
type RecordPage = Apartment & {
  created_time: string;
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
async function pages<
  T extends Apartment & { parent?: { data_source_id?: string } },
>(e: Source, path: string, query: object, expectedSource?: string) {
  const all: T[] = [];
  const cursors = new Set<string>();
  let start_cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page: {
      results: T[];
      has_more: boolean;
      next_cursor: string | null;
    } = await notion(e, path, { ...query, page_size: 100, start_cursor });
    if (!Array.isArray(page.results) || page.results.length > 100) break;
    if (
      expectedSource &&
      page.results.some(
        (row) =>
          row.parent &&
          normalize(row.parent.data_source_id ?? "") !==
            normalize(expectedSource),
      )
    )
      break;
    all.push(...page.results);
    if (page.has_more === false && !page.next_cursor) return all;
    if (page.has_more !== true || typeof page.next_cursor !== "string") break;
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
export function collect(rows: Apartment[], records: RecordPage[], now: number) {
  const states = {
    Queued: 0,
    Working: 0,
    Done: 0,
    Blocked: 0,
    Manual: 0,
    Failed: 0,
    Expired: 0,
  };
  let invalidKeys = 0,
    emptyResults = 0;
  const formats = { legacy: 0, rs1: 0, rs2: 0, malformed: 0, missing: 0 };
  const reviews = new Map<string, Review>();
  // Index once for the scan, including inventory pages not yet fetched.
  const history = new Map<string, { time: number; review: Review }[]>();
  const counts = new Map<string, number>();
  const request = (row: Apartment) => plain(row.properties.Request?.title);
  for (const row of records)
    counts.set(request(row), (counts.get(request(row)) ?? 0) + 1);
  const busy = new Set<string>();
  let pending = 0,
    invalid = 0;
  const inventory = new Map(rows.map((row) => [normalize(row.id), row]));
  for (const row of records.toSorted(
    (a, b) =>
      (Date.parse(a.created_time) || 0) - (Date.parse(b.created_time) || 0),
  )) {
    const p = row.properties;
    if (!fields.every((field) => p[field])) throw Error("Incomplete queue");
    const state = p.State?.select?.name;
    const page = plain(p.Apartment?.rich_text);
    const batch = plain(p.Batch?.rich_text);
    const id = plain(p["Listing ID"]?.rich_text);
    const target = inventory.get(page);
    const time = Date.parse(row.created_time);
    const body = plain(p.Result?.rich_text).trim();
    // Report observed states separately from valid requests usable for ranking.
    if (state && Object.hasOwn(states, state)) {
      states[state as keyof typeof states]++;
      if (state !== "Queued" && state !== "Working" && !body) emptyResults++;
    }
    if (
      !/^[a-f0-9]{32}$/.test(page) ||
      !id.trim() ||
      !/^[a-zA-Z0-9]{1,48}$/.test(batch) ||
      request(row) !== batch + ":" + page ||
      counts.get(request(row)) !== 1 ||
      (target &&
        plain(target.properties["Listing ID"]?.rich_text).trim() !== id)
    ) {
      invalidKeys++;
      invalid++;
      continue;
    }
    if (
      !Number.isFinite(time) ||
      !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z)?$/.test(
        row.created_time,
      ) ||
      new Date(time).toISOString().slice(0, 10) !==
        row.created_time.slice(0, 10) ||
      time > now ||
      time < 0
    ) {
      invalid++;
      continue;
    }
    if (state === "Queued" || state === "Working") {
      busy.add(page);
      pending++;
      continue;
    }
    if (state === "Failed" || state === "Expired") continue;
    if (row.archived || row.in_trash) continue;
    if (!state || !["Blocked", "Manual", "Done"].includes(state)) {
      invalid++;
      continue;
    }
    if (!body || body.length > 4000) {
      formats[body ? "malformed" : "missing"]++;
      invalid++;
      continue;
    }
    const review = parseReview(body, time, state);
    formats[review.format ?? "legacy"]++;
    if (review.malformed) invalid++;
    const key = page + ":" + id;
    const entries = history.get(key) ?? [];
    entries.push({ time, review });
    history.set(key, entries);
  }
  const latest = new Map<string, Review>();
  for (const [key, entries] of history) {
    for (const [i, { time, review }] of entries.entries()) {
      if (entries[i - 1]?.time === time || entries[i + 1]?.time === time) {
        if (entries[i - 1]?.time === time) invalid++;
        continue;
      }
      const previous = latest.get(key);
      latest.set(key, previous ? inheritRisks(review, previous) : review);
    }
  }
  const lookup = (row: Apartment) =>
    latest.get(
      normalize(row.id) +
        ":" +
        plain(row.properties["Listing ID"]?.rich_text).trim(),
    );
  const reason = (row: Apartment) =>
    alertHold(
      reviewTerms(lookup(row), row.properties.Rent?.number ?? null, now).risks,
    );
  const held = (row: Apartment) => !!reason(row);
  const withdrawals = new Set<string>();
  for (const row of rows) {
    const review = lookup(row);
    if (review) reviews.set(row.id, review);
    const hold = reason(row);
    if (hold === "withdrawal" || hold === "both") withdrawals.add(row.id);
  }
  return {
    status: "ok" as const,
    reviews,
    withdrawals,
    held,
    reason,
    busy,
    formats,
    states,
    invalidKeys,
    emptyResults,
    total: records.length,
    pending,
    invalid,
  };
}
export async function reviewRecords(e: Source) {
  const source = e.VERIFICATION_SOURCE ?? (await discover(e));
  if (
    !/^[a-zA-Z0-9-]+$/.test(source) ||
    normalize(source) === normalize(e.NOTION_SOURCE)
  )
    throw Error("Invalid queue");
  const query = fields
    .map((k) => "filter_properties=" + encodeURIComponent(k))
    .join("&");
  return pages<RecordPage>(
    e,
    "data_sources/" + source + "/query?" + query,
    {},
    source,
  );
}
export async function loadEvidence(
  e: Source,
  rows: Apartment[],
  now = Date.now(),
) {
  try {
    return collect(rows, await reviewRecords(e), now);
  } catch {
    return {
      status: "unavailable" as const,
      reviews: new Map<string, Review>(),
      withdrawals: new Set<string>(),
      formats: null,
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
  snapshot?: Awaited<ReturnType<typeof loadEvidence>>,
) {
  const evidence =
    snapshot ??
    (e.VERIFICATION_SOURCE ? await loadEvidence(e, rows, now) : undefined);
  return rank(
    rows,
    policy,
    now,
    e.RATING_PROPERTY || "Rating",
    evidence?.reviews,
  );
}
