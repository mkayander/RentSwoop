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

function skip(reason: SkipReason): MatchDecision {
  return { status: "skipped", reason };
}

/** First failing rule wins. See packages/housing/README.md for precedence. */
export function evaluateListing(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
): MatchDecision {
  const p = row.properties;
  const select = (k: string) => p[k]?.select?.name ?? "";
  const n = (k: string): number | null => p[k]?.number ?? null;
  const val = (k: string) => n(k) ?? "?";
  const title = p.Apartment?.title
    ?.map((t) => t.plain_text)
    .join("")
    .slice(0, 160);
  const url = p.URL?.url;
  const listing = p["Listing ID"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim();
  if (
    !title ||
    !listing ||
    !url ||
    !URL.canParse(url) ||
    new URL(url).protocol !== "https:"
  )
    return skip("invalid_identity");
  if (
    !["New", "Review", "Shortlist"].includes(select("Stage")) ||
    row.archived ||
    row.in_trash
  )
    return skip("inactive");
  const first = Date.parse(p["First seen"]?.date?.start ?? "");
  if (!Number.isFinite(first)) return skip("invalid_first_seen");
  if (first < since) return skip("too_old");
  const rent = n("Rent"),
    fees = n("Fees"),
    park = select("Garage") === "Included" ? 0 : n("Parking");
  if (!rent || rent <= 0) return skip("invalid_rent");
  if (select("Garage") === "Conflict") return skip("garage_conflict");
  if (policy.requirePets && select("Pets") === "No")
    return skip("pets_forbidden");
  const total = rent + (fees ?? 0) + (park ?? 0);
  const office = Math.min(
    n("Office car") ?? Infinity,
    n("Office transit") ?? Infinity,
  );
  const beach = Math.min(
    n("Beach car") ?? Infinity,
    n("Beach transit") ?? Infinity,
  );
  if (total > policy.budget) return skip("over_budget");
  if (policy.officeMinutes !== null && office > policy.officeMinutes)
    return skip(office === Infinity ? "office_missing" : "office_too_far");
  if (policy.beachMinutes !== null && beach > policy.beachMinutes)
    return skip(beach === Infinity ? "beach_missing" : "beach_too_far");

  const check = select("Check");
  const verified = check === "Verified";
  const score = n("Score");
  if (verified) {
    if (score === null) return skip("score_missing");
    if (score < 80) return skip("score_too_low");
    if (!(score <= 100)) return skip("score_invalid");
  } else if (check === "Pending") {
    if (!(total <= policy.earlyBudget)) return skip("early_over_budget");
    const beds = n("Beds");
    if (beds === null) return skip("beds_missing");
    if (!(beds >= 2)) return skip("too_few_beds");
    if (
      policy.earlyBeachMinutes !== null &&
      !(beach <= policy.earlyBeachMinutes)
    )
      return skip(
        beach === Infinity ? "early_beach_missing" : "early_beach_too_far",
      );
  } else return skip("ineligible_check");
  const unknown = fees === null || park === null;
  const match = (text: string): MatchDecision => ({
    status: "matched",
    kind: verified ? "verified" : "early",
    cost: unknown ? "partial" : "complete",
    card: { listing, text, url },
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
