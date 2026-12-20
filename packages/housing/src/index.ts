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
export function alertFor(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
) {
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
    return;
  if (
    !["New", "Review", "Shortlist"].includes(select("Stage")) ||
    row.archived ||
    row.in_trash
  )
    return;
  const first = Date.parse(p["First seen"]?.date?.start ?? "");
  if (!Number.isFinite(first) || first < since) return;
  const rent = n("Rent"),
    fees = n("Fees"),
    park = select("Garage") === "Included" ? 0 : n("Parking");
  if (
    !rent ||
    rent <= 0 ||
    select("Garage") === "Conflict" ||
    (policy.requirePets && select("Pets") === "No")
  )
    return;
  const total = rent + (fees ?? 0) + (park ?? 0);
  const office = Math.min(
    n("Office car") ?? Infinity,
    n("Office transit") ?? Infinity,
  );
  const beach = Math.min(
    n("Beach car") ?? Infinity,
    n("Beach transit") ?? Infinity,
  );
  if (
    total > policy.budget ||
    (policy.officeMinutes !== null && office > policy.officeMinutes) ||
    (policy.beachMinutes !== null && beach > policy.beachMinutes)
  )
    return;
  const score = n("Score");
  const verified =
    select("Check") === "Verified" &&
    score !== null &&
    score >= 80 &&
    score <= 100;
  const early =
    select("Check") === "Pending" &&
    total <= policy.earlyBudget &&
    (n("Beds") ?? 0) >= 2 &&
    (policy.earlyBeachMinutes === null || beach <= policy.earlyBeachMinutes);
  if (!verified && !early) return;
  const unknown = fees === null || park === null;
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
    return { listing, text, url };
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
  return { listing, text, url };
}
