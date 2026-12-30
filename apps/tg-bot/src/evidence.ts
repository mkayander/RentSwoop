import type { Apartment, SearchPolicy } from "@rentswoop/housing";
import {
  alertHold,
  inheritRisks,
  parseReview,
  reviewTerms,
  validReviewKey,
  type Rejection,
  type Review,
} from "@rentswoop/housing/evidence";
import { rank } from "@rentswoop/housing/ranking";
import type { Env } from "./transport.ts";
import { readPages } from "./scan-query.ts";

type Source = Pick<
  Env,
  "NOTION" | "NOTION_SOURCE" | "VERIFICATION_SOURCE" | "catalog"
>;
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
// Local installs may have the queue bound only as a Worker secret.
export async function discoverQueue(e: Source) {
  const candidates = (
    await readPages<Apartment>(
      e,
      "search",
      {
        filter: { property: "object", value: "data_source" },
      },
      Error("Incomplete queue"),
    )
  ).filter((row) => fields.every((field) => row.properties[field]));
  if (candidates.length !== 1) throw Error("Ambiguous queue");
  return candidates[0].id;
}
const plain = (parts?: { plain_text: string }[]) =>
  parts?.map((p) => p.plain_text).join("") ?? "";
function diagnostics() {
  return {
    assessed: 0,
    rejected: 0,
    reasons: {
      identity: 0,
      history: 0,
      envelope: 0,
      range: 0,
      source: 0,
      terms: 0,
    },
    recovered: { reviews: 0, office: 0, beach: 0 },
  };
}

export function collect(
  rows: Apartment[],
  records: RecordPage[],
  now: number,
  since?: number,
) {
  const validation = diagnostics();
  const recent = since === undefined ? undefined : diagnostics();
  // One decision per row, after duplicate and timestamp checks. Recovered
  // ranges here describe parser output, before age and stored-route filters.
  function assess(time: number, reason?: Rejection, review?: Review) {
    for (const result of [
      validation,
      since !== undefined && time >= since && time <= now ? recent : undefined,
    ]) {
      if (!result) continue;
      result.assessed++;
      if (!reason) continue;
      result.rejected++;
      result.reasons[reason]++;
      const estimates = review?.estimates;
      if (estimates?.office || estimates?.beach) {
        result.recovered.reviews++;
        if (estimates.office) result.recovered.office++;
        if (estimates.beach) result.recovered.beach++;
      }
    }
  }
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
  const busyListings = new Set<string>();
  const stops = new Map<string, number>();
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
      !validReviewKey(request(row), batch, page, id) ||
      counts.get(request(row)) !== 1 ||
      (target &&
        plain(target.properties["Listing ID"]?.rich_text).trim() !== id)
    ) {
      assess(time, "identity");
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
      assess(time, "history");
      invalid++;
      continue;
    }
    if (state === "Queued" || state === "Working") {
      busy.add(page);
      busyListings.add(id);
      pending++;
      continue;
    }
    if (row.archived || row.in_trash) continue;
    if (state === "Failed" || state === "Blocked") stops.set(page, time);
    if (state === "Failed" || state === "Expired") continue;
    if (!state || !["Blocked", "Manual", "Done"].includes(state)) {
      assess(time, "envelope");
      invalid++;
      continue;
    }
    // A missing result still competes for the latest request timestamp.
    // Ignoring it could promote an older or tied positive review.
    const review: Review =
      body && body.length <= 4000
        ? parseReview(body, time, state)
        : {
            at: time,
            body: "",
            reviewState: state,
            format: "malformed",
            malformed: true,
            rejection: "envelope",
            estimates: {},
            risks: ["conflict"],
          };
    formats[body ? (review.format ?? "legacy") : "missing"]++;
    if (review.malformed) invalid++;
    const key = page + ":" + id;
    const entries = history.get(key) ?? [];
    entries.push({ time, review });
    history.set(key, entries);
  }
  const latest = new Map<string, Review>();
  for (const [key, entries] of history) {
    for (let i = 0; i < entries.length;) {
      const start = i;
      const { time } = entries[i];
      let review = entries[i].review;
      while (entries[i]?.time === time) i++;
      if (i - start > 1) {
        // No ordering is trustworthy within a tie. Preserve warnings, but no
        // prices, routes or resolutions from any of the competing reviews.
        const tied = entries.slice(start, i);
        invalid += Math.max(
          0,
          tied.filter((entry) => !entry.review.malformed).length - 1,
        );
        for (const entry of tied) assess(entry.time, "history");
        const risks = new Set(tied.flatMap((entry) => entry.review.risks));
        if (!risks.size && !latest.has(key)) continue;
        review = {
          rejection: "history",
          at: time,
          body: "",
          malformed: true,
          estimates: {},
          risks: [...risks].sort(),
        };
      } else assess(time, review.rejection, review);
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
    if (review) {
      reviews.set(row.id, review);
      const page = normalize(row.id);
      if (
        review.reviewState === "Done" &&
        !review.malformed &&
        review.at > (stops.get(page) ?? Infinity)
      )
        stops.delete(page);
    }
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
    busyListings,
    providerStops: new Set(stops.keys()),
    formats,
    validation,
    recent,
    states,
    invalidKeys,
    emptyResults,
    total: records.length,
    pending,
    invalid,
  };
}
export async function reviewRecords(e: Source) {
  if (e.catalog) return (await e.catalog.read()).records;
  const source = e.VERIFICATION_SOURCE ?? (await discoverQueue(e));
  if (
    !/^[a-zA-Z0-9-]+$/.test(source) ||
    normalize(source) === normalize(e.NOTION_SOURCE)
  )
    throw Error("Invalid queue");
  const query = fields
    .map((k) => "filter_properties=" + encodeURIComponent(k))
    .join("&");
  return readPages<RecordPage>(
    e,
    "data_sources/" + source + "/query?" + query,
    {},
    Error("Incomplete queue"),
    source,
  );
}
export async function loadEvidence(
  e: Source,
  rows: Apartment[],
  now = Date.now(),
  since?: number,
) {
  try {
    return collect(rows, await reviewRecords(e), now, since);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      failure: /^HTTP (401|403|404)$/.test(message)
        ? "access_denied"
        : message === "Incomplete queue"
          ? "pagination"
          : message === "Invalid queue" || message === "Ambiguous queue"
            ? "queue_source"
            : "read_failed",
      status: "unavailable" as const,
      reviews: new Map<string, Review>(),
      withdrawals: new Set<string>(),
      formats: null,
      validation: null,
      recent: since === undefined ? undefined : null,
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
