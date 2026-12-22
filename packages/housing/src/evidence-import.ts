import { assessOrigin, type LocationEvidence } from "./location.ts";
import { assessment, observedRecently, route } from "./preview.ts";

type Destination = "Office" | "Beach";
type Mode = "car" | "walk" | "transit";
type Profile = {
  destination: Destination;
  approved: boolean;
  timeZone: string;
  limit: number | null;
  window: string;
  anchor: "arrival" | "departure";
};
export type Journey = {
  observed: string;
  reference: string;
  destination: Destination;
  mode: Mode;
  direction: "outbound" | "return";
  departure: string;
  arrival: string;
  source: "measured" | "estimate";
  minutes: number | [number, number];
  independent: boolean;
  firstMile: boolean;
  lastMile: boolean;
  parking?: boolean;
  waiting?: boolean;
};
type Outcome = Journey | { failure: "timeout" | "quota" | "unavailable" };
// Provider-independent boundary. Only offline observations are supported.
export function journeyEvidence(
  origins: LocationEvidence[],
  profile: Profile,
  result: Outcome,
  now: number,
) {
  const origin = assessOrigin(origins);
  if (
    profile.approved !== true ||
    !profile.timeZone?.trim() ||
    !["departure", "arrival"].includes(profile.anchor) ||
    profile.limit === null ||
    origin.status !== "ready"
  )
    return { reason: "unapproved_or_unresolved" };
  if ("failure" in result) return { reason: result.failure };
  if (result.source !== "measured" || result.independent !== true)
    return { reason: "provisional" };
  if (
    !observedRecently(result.observed, now) ||
    !result.reference?.trim() ||
    result.destination !== profile.destination
  )
    return { reason: "unverified" };
  const departure = Date.parse(result.departure),
    arrival = Date.parse(result.arrival);
  if (
    !observedRecently(result.departure, now) ||
    !observedRecently(result.arrival, now) ||
    arrival <= departure ||
    arrival > Date.parse(result.observed) ||
    Math.ceil((arrival - departure) / 60000) !== result.minutes
  )
    return { reason: "inconsistent_time" };
  // Convert real UTC instants to local clock time. Folds remain disambiguated
  // by their original instants and spring-forward gaps have no matching instant.
  let local;
  try {
    local = new Intl.DateTimeFormat("en-GB", {
      timeZone: profile.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(profile.anchor === "arrival" ? arrival : departure);
  } catch {
    return { reason: "invalid_zone" };
  }
  const [start, end] = profile.window.split("-");
  if (local < start || local >= end) return { reason: "outside_window" };
  const car = result.mode === "car";
  const value = {
    ...result,
    access: result.firstMile === true && result.lastMile === true,
    window: profile.window,
    anchor: profile.anchor,
    timeZone: profile.timeZone,
  };
  const decision = route(value, car, profile.limit, origin);
  return !("value" in decision)
    ? { reason: decision.reason }
    : { field: profile.destination + (car ? " car" : " transit"), value };
}

type Prepared = {
  page: string;
  listing: string;
  observed: string;
  score?: unknown;
  routes?: unknown;
};
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
// Synthetic export contract only. Never fetch sources or overwrite a score.
export function joinAssessments(
  snapshot: { version: 1; records: Prepared[] },
  input: unknown,
  now: number,
) {
  if (
    snapshot.version !== 1 ||
    !snapshot.records.length ||
    snapshot.records.length > 20 ||
    !record(input) ||
    input.version !== 1 ||
    !Array.isArray(input.records) ||
    input.records.length > 20
  )
    throw Error("Invalid assessment export");
  const entries = input.records.map((entry: unknown) => {
    if (
      !record(entry) ||
      typeof entry.page !== "string" ||
      !entry.page.trim() ||
      typeof entry.listing !== "string" ||
      !entry.listing.trim()
    )
      throw Error("Invalid assessment identity");
    return {
      page: compact(entry.page),
      listing: entry.listing,
      score: entry.score,
    };
  });
  const reasons: Record<string, number> = {};
  let accepted = 0;
  const records = snapshot.records.map((row) => {
    const match = (other: { page: string; listing: string }) =>
      compact(row.page) === compact(other.page) ||
      row.listing === other.listing;
    const candidates = entries.filter(match);
    const defer = (reason: string) => {
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      return row;
    };
    if (!observedRecently(row.observed, now)) return defer("expired_template");
    if (!candidates.length) return defer("missing");
    if (candidates.length !== 1 || snapshot.records.filter(match).length !== 1)
      return defer("ambiguous");
    const { page, listing, score } = candidates[0];
    if (page !== compact(row.page) || listing !== row.listing)
      return defer("changed_identity");
    if (row.score != null) return defer("existing_assessment");
    if (
      !record(score) ||
      typeof score.reference !== "string" ||
      !score.reference.trim() ||
      !observedRecently(score.observed, now)
    )
      return defer("missing_or_stale_source");
    if (assessment(score).value === undefined)
      return defer("unsupported_assessment");
    accepted++;
    return { ...row, score };
  });
  const unmatched = entries.filter(
    (entry) =>
      !snapshot.records.some(
        (row) =>
          compact(row.page) === entry.page || row.listing === entry.listing,
      ),
  ).length;
  return {
    snapshot: { version: 1 as const, records },
    accepted,
    deferred: records.length - accepted,
    reasons,
    unmatched,
  };
}
