import { listingOrigin } from "./location.ts";
import { questions, shortlist, type Ranked } from "./ranking.ts";
import type { SearchPolicy } from "./index.ts";

const key = (x: { page: string; listing: string }) =>
  JSON.stringify([x.page, x.listing]);
function counts(keys: string[]) {
  const totals = new Map<string, number>();
  for (const k of keys) totals.set(k, (totals.get(k) ?? 0) + 1);
  return Object.fromEntries([...totals].sort(([a], [b]) => a.localeCompare(b)));
}
function requirements(x: Ranked) {
  const reasons = new Set([
    ...questions(x),
    ...x.gaps.filter((k) => k !== "cost"),
  ]);
  if (x.review?.malformed) reasons.add("invalid_review");
  if (!reasons.size) reasons.add("fit");
  return [...reasons].sort();
}
function project(x: Ranked, now: number, providerStops?: ReadonlySet<string>) {
  const tier =
    x.action === "contact"
      ? "visit"
      : x.pursue
        ? "pursue"
        : x.action === "verify"
          ? "check"
          : "excluded";
  const reasons =
    tier === "visit"
      ? []
      : tier === "excluded"
        ? x.blockers.length
          ? x.blockers
          : ["pass"]
        : requirements(x);
  const manual =
    providerStops?.has(x.row.id.replaceAll("-", "").toLowerCase()) ||
    x.check === "Blocked" ||
    x.conflict ||
    x.review?.malformed ||
    x.review?.reviewState === "Blocked" ||
    x.review?.reviewState === "Manual";
  const next = manual
    ? "manual_hold"
    : tier === "visit"
      ? "visit"
      : tier === "excluded"
        ? "excluded"
        : tier === "check"
          ? "priority_checks"
          : "follow_ups";
  return {
    page: x.row.id.replaceAll("-", "").toLowerCase(),
    listing: x.id,
    tier,
    reasons,
    next,
    doNotContact: !!manual || tier !== "visit",
    origin: listingOrigin(x.row, now).reason,
    ...(x.partial
      ? { monthlyFloor: x.cost, combinedRoom: x.monthly.remaining }
      : {}),
  };
}
type Home = ReturnType<typeof project>;
const tiers = ["excluded", "check", "pursue", "visit"];
function compare(
  previous: unknown,
  homes: Home[],
  now: number,
  policy: SearchPolicy,
) {
  const unknown = { coverage: "unknown" };
  if (
    !previous ||
    typeof previous !== "object" ||
    !("decisionGaps" in previous)
  )
    return unknown;
  const prior = previous.decisionGaps as {
    version: number;
    asOf: number;
    coverage: string;
    details: Home[];
    active: number;
    policy: SearchPolicy;
  };
  if (
    !prior ||
    prior.version !== 1 ||
    !Number.isFinite(prior.asOf) ||
    prior.asOf > now ||
    prior.coverage !== "complete" ||
    !Array.isArray(prior.details) ||
    prior.active !== prior.details.length ||
    JSON.stringify(policy) !== JSON.stringify(prior.policy)
  )
    return unknown;
  const before = new Map<string, Home>();
  for (const x of prior.details) {
    if (
      !x ||
      typeof x.page !== "string" ||
      !x.page ||
      typeof x.listing !== "string" ||
      !x.listing ||
      !Array.isArray(x.reasons) ||
      x.reasons.some((k) => typeof k !== "string" || !/^\w+$/.test(k)) ||
      !tiers.includes(x.tier) ||
      before.has(key(x))
    )
      return unknown;
    before.set(key(x), x);
  }
  const changed = [];
  let added = 0,
    improved = 0,
    excluded = 0,
    expired = 0;
  for (const x of homes) {
    const old = before.get(key(x));
    if (!old) {
      added++;
      continue;
    }
    before.delete(key(x));
    if (old.tier === x.tier) continue;
    if (x.reasons.includes("too_old")) {
      expired++;
      continue;
    }
    if (x.tier === "excluded") excluded++;
    else if (tiers.indexOf(x.tier) > tiers.indexOf(old.tier)) improved++;
    changed.push({
      listing: x.listing,
      page: x.page,
      from: old.tier,
      to: x.tier,
      reasons: x.reasons,
      resolved:
        x.tier === "excluded"
          ? []
          : old.reasons.filter((k) => !x.reasons.includes(k)),
    });
  }
  return {
    coverage: "complete",
    added,
    expired,
    removed: before.size,
    improved,
    excluded,
    changed,
  };
}

export function decisionGaps(
  ranked: Ranked[],
  policy: SearchPolicy,
  now: number,
  complete: boolean,
  details = false,
  previous?: unknown,
  providerStops?: ReadonlySet<string>,
) {
  const picks = shortlist(ranked);
  const unresolved = picks.filter((x) => x.action !== "contact");
  const homes = ranked
    .map((x) => project(x, now, providerStops))
    .sort((a, b) => key(a).localeCompare(key(b)));
  const reliable =
    complete &&
    !ranked.some(
      (x) =>
        x.blockers.includes("duplicate") ||
        x.blockers.includes("invalid_identity"),
    ) &&
    new Set(homes.map(key)).size === homes.length;
  const groups = unresolved.map((x) => project(x, now, providerStops));
  const check = groups.filter((x) => x.tier === "check").length;
  const trips = (trip: "office" | "beach") =>
    counts(
      unresolved
        .filter((x) => x.gaps.includes(trip))
        .map((x) => listingOrigin(x.row, now).reason),
    );
  return {
    version: 1,
    asOf: now,
    policy,
    coverage: reliable ? "complete" : "unknown",
    active: homes.length,
    shortlisted: picks.length,
    check,
    pursue: groups.length - check,
    visit: picks.length - groups.length,
    sole: counts(
      groups.filter((x) => x.reasons.length === 1).map((x) => x.reasons[0]),
    ),
    combinations: counts(
      groups
        .filter((x) => x.reasons.length > 1)
        .map((x) => x.reasons.join("+")),
    ),
    overlapping: counts(groups.flatMap((x) => x.reasons)),
    next: counts(groups.map((x) => x.next)),
    missingTrips: { office: trips("office"), beach: trips("beach") },
    details: details ? homes : undefined,
    comparison:
      details && previous !== undefined
        ? reliable
          ? compare(previous, homes, now, policy)
          : { coverage: "unknown" }
        : undefined,
  };
}
