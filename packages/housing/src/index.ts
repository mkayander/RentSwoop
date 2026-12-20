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
export function alertFor(row: Apartment, since: number) {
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
    select("Pets") === "No"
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
  if (total > 1800 || office > 50 || beach > 30) return;
  const score = n("Score");
  const verified =
    select("Check") === "Verified" &&
    score !== null &&
    score >= 80 &&
    score <= 100;
  const early =
    select("Check") === "Pending" &&
    total <= 1650 &&
    (n("Beds") ?? 0) >= 2 &&
    beach <= 15;
  if (!verified && !early) return;
  const unknown = fees === null || park === null;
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
      : "🐈 Уточнить разрешение на кошку",
    "Уточнить постоянный договор и два места для ПК.",
    unknown ? "Итоговая цена пока неизвестна." : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { listing, text, url };
}
