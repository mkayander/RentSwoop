import {
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
  type Property,
} from "./index.ts";
import { assessOrigin, type LocationEvidence } from "./location.ts";
import { verifiedWindow } from "./verified.ts";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function pin(value: unknown): value is LocationEvidence {
  return (
    record(value) &&
    ["listing", "operator", "title", "geocoder"].some(
      (s) => s === value.source,
    ) &&
    ["building", "street", "neighborhood", "municipality", "unknown"].some(
      (p) => p === value.precision,
    ) &&
    typeof value.confirmed === "boolean" &&
    (value.conflict === undefined || typeof value.conflict === "boolean") &&
    (value.point === undefined ||
      (record(value.point) &&
        typeof value.point.latitude === "number" &&
        typeof value.point.longitude === "number"))
  );
}
function positive(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 1440;
}
export function assessment(input: unknown) {
  if (!record(input)) return { reason: "missing_assessment" };
  if (input.source !== "external" || input.rubric !== "external-v1")
    return { reason: "unsupported_source_or_rubric" };
  const missing = [];
  let total = 0;
  for (const key of ["condition", "space", "access", "terms"]) {
    const part = input[key];
    if (
      !record(part) ||
      typeof part.points !== "number" ||
      !Number.isInteger(part.points) ||
      part.points < 0 ||
      part.points > 25 ||
      typeof part.basis !== "string" ||
      !part.basis.trim()
    )
      missing.push(key);
    else total += part.points;
  }
  if (missing.length) return { reason: "incomplete_assessment", missing };
  return input.value === total
    ? { value: total, source: "external-v1" }
    : { reason: "invalid_total" };
}
export function route(
  item: unknown,
  car: boolean,
  limit: number | null,
  origin: ReturnType<typeof assessOrigin>,
) {
  if (limit === null) return { reason: "disabled" };
  if (!record(item)) return { reason: "missing_mode" };
  if (item.mode !== (car ? "car" : "transit") && (car || item.mode !== "walk"))
    return { reason: "wrong_mode" };
  const [start, end] =
    typeof item.window === "string" ? item.window.split("-") : [];
  if (
    item.direction !== "outbound" ||
    typeof item.window !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/.test(
      item.window,
    ) ||
    start >= end
  )
    return { reason: "missing_outbound_window" };
  const context = {
    window: item.window,
    mode: item.mode,
    direction: item.direction,
  };
  if (
    item.source === "estimate" &&
    Array.isArray(item.minutes) &&
    item.minutes.length === 2 &&
    item.minutes.every(positive) &&
    item.minutes[0] <= item.minutes[1]
  )
    return {
      ...context,
      source: "estimate",
      range: item.minutes,
      reason:
        item.minutes[0] <= limit && item.minutes[1] > limit
          ? "crosses_limit"
          : "provisional",
    };
  if (origin.status !== "ready") return { ...context, reason: origin.reason };
  if (
    item.source !== "measured" ||
    !positive(item.minutes) ||
    item.access !== true ||
    (car && item.parking !== true) ||
    (item.mode === "transit" && item.waiting !== true)
  )
    return { ...context, reason: "need_door_to_door_measurement" };
  return { ...context, source: "measured", value: item.minutes };
}
export function observedRecently(observed: unknown, now: number) {
  if (typeof observed !== "string") return false;
  const at = Date.parse(observed);
  return (
    Number.isFinite(at) &&
    new Date(at).toISOString() === observed &&
    at <= now &&
    now - at <= 86400000
  );
}
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
export function preview(
  rows: Apartment[],
  input: unknown,
  policy: SearchPolicy,
  now: number,
  cutoff?: number,
  details = false,
) {
  if (
    !record(input) ||
    input.version !== 1 ||
    !Array.isArray(input.records) ||
    !input.records.length ||
    input.records.length > 20
  )
    throw Error("Expected 1–20 v1 observations");
  const since = cutoff ?? now - 7 * 86400000;
  if (!Number.isFinite(since)) throw Error("Invalid cutoff");
  const used = new Set<string>();
  const plans = input.records.map((item: unknown) => {
    if (
      !record(item) ||
      typeof item.page !== "string" ||
      !item.page ||
      typeof item.listing !== "string" ||
      !item.listing.trim() ||
      typeof item.observed !== "string"
    )
      throw Error("Missing observation identity");
    const page = compact(item.page);
    if (!observedRecently(item.observed, now))
      throw Error("Stale or invalid observation");
    const listing = (r: Apartment) =>
      r.properties["Listing ID"]?.rich_text
        ?.map((t) => t.plain_text)
        .join("")
        .trim();
    const matches = rows.filter(
      (r) => compact(r.id) === page || listing(r) === item.listing,
    );
    const [row] = matches;
    if (
      used.has(page) ||
      matches.length !== 1 ||
      compact(row.id) !== page ||
      listing(row) !== item.listing
    )
      throw Error("Changed or ambiguous identity");
    used.add(page);
    const p = row.properties;
    const blockers = eligibilityBlockers(row, since, policy);
    if (
      p.Check?.select?.name !== "Verified" ||
      blockers.includes("inactive") ||
      verifiedWindow(row, since, now) !== "current"
    )
      throw Error("Outside current Verified cohort");
    const origins = item.origins ?? [];
    if (!Array.isArray(origins) || !origins.every(pin))
      throw Error("Invalid origin");
    const origin = assessOrigin(origins);
    const score: Record<string, Property> = {},
      routes: Record<string, Property> = {};
    const evidence = item;
    function field(
      name: string,
      fact: { value?: number; reason?: string; source?: string },
    ) {
      const source =
        name === "Score"
          ? evidence.score
          : record(evidence.routes)
            ? evidence.routes[name]
            : undefined;
      if (
        record(source) &&
        "observed" in source &&
        !observedRecently(source.observed, now)
      )
        fact = { reason: "stale_field" };
      const manual = p[name]?.number;
      const { value, ...context } = fact;
      const confidence =
        value !== undefined
          ? "confirmed"
          : fact.source === "estimate"
            ? "provisional"
            : "unknown";
      if (value !== undefined && manual == null)
        (name === "Score" ? score : routes)[name] = { number: value };
      return {
        name,
        source: manual != null ? "stored" : "unknown",
        ...context,
        manualSource: manual != null ? "stored" : undefined,
        confidence,
        manual,
        proposed: manual == null ? value : undefined,
        reason:
          manual != null
            ? value != null && value !== manual
              ? "manual_disagreement"
              : "manual_preserved"
            : fact.reason,
        observedValue: value,
      };
    }
    const fields = [field("Score", assessment(item.score))];
    for (const [destination, limit] of [
      ["Office", policy.officeMinutes],
      ["Beach", policy.beachMinutes],
    ] as const) {
      for (const mode of ["car", "transit"]) {
        const name = destination + " " + mode;
        fields.push(
          field(
            name,
            route(
              record(item.routes) ? item.routes[name] : undefined,
              mode === "car",
              limit,
              origin,
            ),
          ),
        );
      }
    }
    const replay = (changes: Record<string, Property>) =>
      eligibilityBlockers(
        { ...row, properties: { ...p, ...changes } },
        since,
        policy,
      );
    const remaining = replay({ ...score, ...routes });
    return {
      page,
      listing: item.listing,
      observed: item.observed,
      origin,
      provenance: origins.map(({ source, precision, confirmed }) => ({
        source,
        precision,
        confirmed,
      })),
      fields,
      blockers,
      scoreOnly: replay(score),
      routesOnly: replay(routes),
      remaining,
      partialCost:
        p.Fees?.number == null ||
        (p.Garage?.select?.name !== "Included" && p.Parking?.number == null),
      potentialDelivery: blockers.length > 0 && !remaining.length,
    };
  });
  const gains = (key: "scoreOnly" | "routesOnly" | "remaining") =>
    plans.filter((x) => x.blockers.length && !x[key].length).length;
  return {
    records: plans.length,
    scoreOnly: gains("scoreOnly"),
    routesOnly: gains("routesOnly"),
    possibleNewMatches: gains("remaining"),
    partialCosts: plans.filter((x) => x.partialCost).length,
    disagreements: plans
      .flatMap((x) => x.fields)
      .filter((f) => f.reason === "manual_disagreement").length,
    ...(details
      ? { plans, d1History: "unknown", setupKnown: cutoff !== undefined }
      : {}),
  };
}
