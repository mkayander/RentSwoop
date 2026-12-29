import { validPortalPair } from "./portal.ts";
export { validPortalPair, rentalDetail, primaryIdentity } from "./portal.ts";
type TextPart = { plain_text: string };
export type Property = {
  title?: TextPart[];
  rich_text?: TextPart[];
  url?: string | null;
  number?: number | null;
  date?: { start: string } | null;
  select?: { name: string } | null;
};
export type Apartment = {
  id: string;
  url: string;
  archived?: boolean;
  in_trash?: boolean;
  properties: Record<string, Property>;
};
export type SearchPolicy = {
  language: "en" | "ru";
  budget: number;
  earlyBudget: number;
  officeMinutes: number | null;
  beachMinutes: number | null;
  earlyBeachMinutes: number | null;
  requirePets: boolean;
  workspaceException?: boolean;
};
export const defaultPolicy: SearchPolicy = {
  language: "en",
  budget: 1800,
  earlyBudget: 1650,
  officeMinutes: 50,
  beachMinutes: 30,
  earlyBeachMinutes: 15,
  requirePets: false,
};
export type SkipReason =
  | "invalid_identity"
  | "inactive"
  | "invalid_first_seen"
  | "too_old"
  | "invalid_rent"
  | "invalid_number"
  | "garage_conflict"
  | "pets_forbidden"
  | "over_budget"
  | "office_missing"
  | "office_too_far"
  | "beach_missing"
  | "beach_too_far"
  | "ineligible_check"
  | "score_missing"
  | "score_too_low"
  | "score_invalid"
  | "early_over_budget"
  | "beds_missing"
  | "too_few_beds"
  | "early_beach_missing"
  | "early_beach_too_far";

export type MatchDecision =
  | { status: "skipped"; reason: SkipReason }
  | {
      status: "matched";
      kind: "verified" | "early";
      cost: "partial" | "complete";
      card: { listing: string; text: string; url: string };
    };

// Round to currency precision before comparing against either budget.
export function monthlyCost(
  rent: number,
  fees?: number | null,
  parking?: number | null,
) {
  return Math.round((rent + (fees ?? 0) + (parking ?? 0)) * 100) / 100;
}

function inspect(row: Apartment, since: number, policy: SearchPolicy) {
  const blockers: SkipReason[] = [];
  const p = row.properties;
  const select = (k: string) => p[k]?.select?.name ?? "";
  const n = (k: string): number | null => p[k]?.number ?? null;
  const val = (k: string) => n(k) ?? "?";
  const title = p.Apartment?.title
    ?.map((t) => t.plain_text)
    .join("")
    .slice(0, 160);
  const url = p.URL?.url;
  const link = url && URL.parse(url);
  const listing = p["Listing ID"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim();
  if (
    !title ||
    !listing ||
    !url ||
    !validPortalPair(listing, url) ||
    !link ||
    link.protocol !== "https:" ||
    link.username ||
    link.password
  )
    blockers.push("invalid_identity");
  if (
    !["New", "Review", "Shortlist"].includes(select("Stage")) ||
    row.archived ||
    row.in_trash
  )
    blockers.push("inactive");
  const first = Date.parse(p["First seen"]?.date?.start ?? "");
  if (!Number.isFinite(first)) blockers.push("invalid_first_seen");
  if (first < since) blockers.push("too_old");
  const rent = n("Rent"),
    fees = n("Fees"),
    park = select("Garage") === "Included" ? 0 : n("Parking");
  if (!rent || !Number.isFinite(rent) || rent <= 0)
    blockers.push("invalid_rent");
  if (
    [
      "Parking",
      "Fees",
      "Office car",
      "Office transit",
      "Beach car",
      "Beach transit",
      "Beds",
      "Useful",
    ].some((field) => {
      const value = n(field);
      return value !== null && (!Number.isFinite(value) || value < 0);
    })
  )
    blockers.push("invalid_number");
  if (select("Garage") === "Conflict") blockers.push("garage_conflict");
  if (policy.requirePets && select("Pets") === "No")
    blockers.push("pets_forbidden");
  const total = rent && rent > 0 ? monthlyCost(rent, fees, park) : null;
  const office = Math.min(
    n("Office car") ?? Infinity,
    n("Office transit") ?? Infinity,
  );
  const beach = Math.min(
    n("Beach car") ?? Infinity,
    n("Beach transit") ?? Infinity,
  );
  if (total !== null && total > policy.budget) blockers.push("over_budget");
  if (policy.officeMinutes !== null && office > policy.officeMinutes)
    blockers.push(office === Infinity ? "office_missing" : "office_too_far");
  if (policy.beachMinutes !== null && beach > policy.beachMinutes)
    blockers.push(beach === Infinity ? "beach_missing" : "beach_too_far");

  const check = select("Check");
  const verified = check === "Verified";
  const score = n("Score");
  if (verified) {
    if (score === null) blockers.push("score_missing");
    else if (score < 80) blockers.push("score_too_low");
    else if (!(score <= 100)) blockers.push("score_invalid");
  } else if (check === "Pending") {
    if (total !== null && !(total <= policy.earlyBudget))
      blockers.push("early_over_budget");
    const beds = n("Beds");
    if (beds === null) blockers.push("beds_missing");
    else if (!(beds >= 2)) blockers.push("too_few_beds");
    if (
      policy.earlyBeachMinutes !== null &&
      !(beach <= policy.earlyBeachMinutes)
    )
      blockers.push(
        beach === Infinity ? "early_beach_missing" : "early_beach_too_far",
      );
  } else blockers.push("ineligible_check");
  return {
    blockers,
    title,
    listing,
    url,
    rent,
    fees,
    park,
    total,
    score,
    verified,
    select,
    val,
  };
}

/** All applicable rule failures in first-reason order. Never includes row values. */
export function eligibilityBlockers(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
): SkipReason[] {
  return inspect(row, since, policy).blockers;
}

/** First failing rule wins. See packages/housing/README.md for precedence. */
export function evaluateListing(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
): MatchDecision {
  const {
    blockers,
    title,
    listing,
    url,
    rent,
    fees,
    park,
    total,
    score,
    verified,
    select,
    val,
  } = inspect(row, since, policy);
  if (blockers.length) return { status: "skipped", reason: blockers[0] };
  const unknown = fees === null || park === null;
  const match = (text: string): MatchDecision => ({
    status: "matched",
    kind: verified ? "verified" : "early",
    cost: unknown ? "partial" : "complete",
    card: { listing: listing!, text, url: url! },
  });
  if (policy.language === "en") {
    const text = [
      verified ? "Verified · " + score + "/100" : "Early alert · unverified",
      title,
      (unknown ? "From " : "") +
        "€" +
        total +
        "/month · " +
        val("Beds") +
        " bedrooms · " +
        val("Useful") +
        " m² usable",
      "Rent €" +
        rent +
        " · parking " +
        (park === null ? "?" : "€" + park) +
        " · fees " +
        (fees === null ? "?" : "€" + fees),
      "Minutes by car / transit",
      "Office " +
        val("Office car") +
        " / " +
        val("Office transit") +
        " · Beach " +
        val("Beach car") +
        " / " +
        val("Beach transit"),
      "Pets · " + (select("Pets") || "unknown"),
      unknown ? "Confirm the full monthly cost." : "",
    ]
      .filter(Boolean)
      .join("\n");
    return match(text);
  }
  const heading = verified
    ? (score! >= 90 ? "🔥" : "🟢") + " Проверено · " + score + "/100"
    : "⚡ Ранний сигнал · объявление не проверено";
  const text = [
    heading,
    title,
    (unknown ? "от " : "") +
      "€" +
      total +
      "/мес. · " +
      val("Beds") +
      " сп. · " +
      val("Useful") +
      " м² полезной площади",
    "Аренда €" +
      rent +
      " · парковка " +
      (park === null ? "?" : "€" + park) +
      " · сборы " +
      (fees === null ? "?" : "€" + fees),
    "Минуты на авто / без авто",
    "🏢 Офис " +
      val("Office car") +
      " / " +
      val("Office transit") +
      " · 🏖 Пляж " +
      val("Beach car") +
      " / " +
      val("Beach transit"),
    select("Pets") === "Allowed"
      ? "🐈 Нужна письменная фиксация согласия"
      : "🐈 Уточнить правила проживания с животными",
    "Уточнить условия долгосрочной аренды.",
    unknown ? "Итоговая цена пока неизвестна." : "",
  ]
    .filter(Boolean)
    .join("\n");
  return match(text);
}

export function alertFor(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
) {
  const decision = evaluateListing(row, since, policy);
  return decision.status === "matched" ? decision.card : undefined;
}
