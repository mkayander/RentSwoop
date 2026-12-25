import type { SearchPolicy } from "./index.ts";
import type { Ranked } from "./ranking.ts";
import { validRange, type Range } from "./evidence.ts";
import { classifyObservation, type Observation } from "./observation.ts";
import { reconcileTerms, type TermInput } from "./terms.ts";
import { parkingScenario, type GarageQuote } from "./parking.ts";

type Modes = { car?: Range; transit?: Range };
export type CheckSample = Observation & {
  page: string;
  observed: string;
  estimates?: { office?: Modes; beach?: Modes };
  terms?: TermInput;
  garage?: GarageQuote;
  moveInDate?: string;
  fees?: number;
  parking?: number;
  restriction?: "pets" | "lease" | "none";
};

function journey(
  x: Ranked,
  destination: "office" | "beach",
  limit: number | null,
  modes?: Modes,
) {
  if (
    modes !== undefined &&
    (!modes ||
      typeof modes !== "object" ||
      !Object.keys(modes).length ||
      Object.entries(modes).some(
        ([k, v]) => !["car", "transit"].includes(k) || !validRange(v),
      ))
  )
    throw Error("Invalid route");
  if (limit === null) return { status: "disabled" };
  const name = destination === "office" ? "Office" : "Beach";
  const measured = (["car", "transit"] as const).flatMap((mode) => {
    const value = x.row.properties[name + " " + mode]?.number;
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? [{ mode, range: [value, value] }]
      : [];
  });
  const saved = x.estimates[destination];
  const routes = measured.length
    ? measured
    : modes
      ? Object.entries(modes).map(([mode, range]) => ({ mode, range }))
      : saved
        ? [{ mode: "unspecified", range: saved }]
        : [];
  const status = !routes.length
    ? "unknown"
    : routes.some((r) => r.range[1] <= limit)
      ? "within"
      : routes.some((r) => r.range[0] <= limit)
        ? "borderline"
        : "over";
  return {
    status,
    limit,
    routes,
    confidence: measured.length
      ? "measured"
      : modes
        ? "run_estimate"
        : saved
          ? "review_estimate"
          : "unknown",
  };
}

// Apply current evidence after scoring. Never modify a row, its review, or
// discovery order. A successful detail check alone says nothing about move-in.
export function assessHome(
  x: Ranked,
  s: CheckSample,
  policy: SearchPolicy,
  now: number,
  holds: readonly string[] = [],
) {
  if (
    s.providerId !== x.id ||
    s.page !== x.row.id.replaceAll("-", "").toLowerCase()
  )
    throw Error("Observation key mismatch");
  const { outcome } = classifyObservation({
    ...s,
    rentMatches: s.rent === x.monthly.rent,
  });
  const terms = reconcileTerms(
    { page: s.page, providerId: s.providerId },
    s.terms === undefined ? { observations: [] } : s.terms,
    now,
    policy.requirePets,
  );
  const costs = parkingScenario(x, policy.budget, now, s.garage);
  if (
    s.estimates !== undefined &&
    (!s.estimates ||
      typeof s.estimates !== "object" ||
      Array.isArray(s.estimates) ||
      Object.keys(s.estimates).some((k) => !["office", "beach"].includes(k)))
  )
    throw Error("Invalid routes");
  const routes = {
    office: journey(x, "office", policy.officeMinutes, s.estimates?.office),
    beach: journey(x, "beach", policy.beachMinutes, s.estimates?.beach),
  };
  const reasons = new Set([...x.blockers, ...holds]);
  if (x.action === "pass") reasons.add("pass");
  if (x.check === "Blocked") reasons.add("blocked");
  if (x.review?.malformed) reasons.add("malformed_review");
  for (const risk of x.risks)
    if (
      ![
        "availability",
        "lease_unknown",
        "stale_terms",
        "office_limit",
        "beach_limit",
      ].includes(risk)
    )
      reasons.add(risk);
  for (const key of ["beds", "layout"])
    if (x.gaps.includes(key)) reasons.add(key);
  if (outcome !== "published") reasons.add(outcome);
  // Term histories can contain a newer stop for the primary. A copy's
  // status never changes the publication state of the main listing.
  let publication = outcome;
  let publicationAt = s.observed;
  if (outcome === "published") {
    for (const check of s.terms?.observations ?? []) {
      if (
        check.page !== s.page ||
        check.providerId !== s.providerId ||
        check.observed < publicationAt ||
        (check.status !== "withdrawn" && check.status !== "blocked")
      )
        continue;
      if (check.observed === publicationAt && publication === "withdrawn")
        continue;
      publication = check.status;
      publicationAt = check.observed;
    }
    if (publication !== "published") reasons.add("primary_" + publication);
  }
  if (x.check === "Blocked" || holds.includes("blocked"))
    publication = "blocked";
  else if (
    publication === "published" &&
    holds.some((h) =>
      [
        "retry_pending",
        "retry_exhausted",
        "redirect",
        "copy",
        "ambiguous",
      ].includes(h),
    )
  )
    publication = "ambiguous";
  if (
    outcome === "ambiguous" &&
    s.status === 200 &&
    s.destination === "detail"
  ) {
    if (s.areaMatches !== true) reasons.add("verify_area");
    if (s.layoutMatches !== true) reasons.add("verify_layout");
    if (s.rental !== true) reasons.add("verify_rental");
    if (!s.rent) reasons.add("verify_price");
  }
  if (outcome === "ambiguous" && s.observedId !== x.id)
    reasons.add("identity_mismatch");
  if (
    outcome === "ambiguous" &&
    s.rent !== undefined &&
    s.rent !== x.monthly.rent
  )
    reasons.add("price_changed");
  if (s.fees !== undefined && s.fees !== x.monthly.fees)
    reasons.add("verify_fees");
  if (s.parking !== undefined && s.parking !== x.monthly.parking)
    reasons.add("verify_parking");
  if (s.restriction && s.restriction !== "none") reasons.add(s.restriction);
  if (terms.exclude || terms.conflict) reasons.add("resolve_terms");
  const storedPets = x.row.properties.Pets?.select?.name;
  if (
    (storedPets === "Allowed" && terms.pets === "forbidden") ||
    (storedPets === "No" && terms.pets === "allowed")
  )
    reasons.add("pet_conflict");
  const pets =
    terms.pets !== "unknown"
      ? terms.pets
      : storedPets === "Allowed"
        ? "allowed"
        : storedPets === "No"
          ? "forbidden"
          : "unknown";
  const lease =
    terms.lease === "unknown" && x.residential ? "residential" : terms.lease;
  const noContact = outcome === "suspicious" || reasons.has("safety");
  if (noContact) reasons.add("do_not_contact");
  for (const [key, route] of Object.entries(routes))
    if (!["within", "disabled"].includes(route.status))
      reasons.add(key + "_" + route.status);
  const group = !reasons.size
    ? "qualified"
    : [...reasons].every((r) => r.endsWith("_borderline"))
      ? "borderline"
      : "unverified";
  const contact = noContact
    ? "do_not_contact"
    : group === "qualified" &&
        x.action === "contact" &&
        x.available &&
        lease === "residential" &&
        (!policy.requirePets || pets === "allowed")
      ? "ready"
      : "hold";
  return {
    page: s.page,
    providerId: s.providerId,
    observed: s.observed,
    score: x.score,
    points: x.points,
    storedCheck: x.check,
    reviewedAt: x.review ? new Date(x.review.at).toISOString() : undefined,
    storedGaps: x.gaps,
    beds: x.beds,
    area: x.area,
    publication,
    publicationAt,
    availableAtReview: x.available,
    moveIn:
      publication === "published" && s.moveInDate ? s.moveInDate : "unknown",
    pets: publication === "blocked" && pets === "allowed" ? "unknown" : pets,
    lease:
      publication === "blocked" && lease === "residential" ? "unknown" : lease,
    terms,
    contact,
    costs,
    routes,
    group,
    reasons: [...reasons],
  };
}
