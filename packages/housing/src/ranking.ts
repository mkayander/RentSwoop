import type { Review } from "./evidence.ts";
import {
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
} from "./index.ts";

export const modelVersion = 2;
const day = 86400000;
const ratio = (n: number) => Math.max(0, Math.min(1, n));
const key = (r: Apartment) =>
  r.properties["Listing ID"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim() ?? "";
function traits(
  row: Apartment,
  policy: SearchPolicy,
  ratingKey: string,
  review?: Review,
) {
  const p = row.properties;
  const number = (field: string) => {
    const v = p[field]?.number;
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  };
  const route = (name: string) => {
    const car = number(name + " car"),
      transit = number(name + " transit");
    return car === null
      ? transit
      : transit === null
        ? car
        : Math.min(car, transit);
  };
  const rent = number("Rent"),
    fees = number("Fees"),
    parking = p.Garage?.select?.name === "Included" ? 0 : number("Parking");
  const cost = rent === null ? null : rent + (fees ?? 0) + (parking ?? 0);
  const partial = fees === null || parking === null;
  const beds = number("Beds"),
    area = number("Useful"),
    knownOffice = route("Office"),
    knownBeach = route("Beach");
  const estimates: Review["estimates"] = {};
  if (knownOffice === null && review?.estimates.office)
    estimates.office = review.estimates.office;
  if (knownBeach === null && review?.estimates.beach)
    estimates.beach = review.estimates.beach;
  const office = knownOffice ?? estimates.office?.[1] ?? null;
  const beach = knownBeach ?? estimates.beach?.[1] ?? null;
  const risks = [...(review?.risks ?? [])];
  if (
    estimates.office &&
    policy.officeMinutes !== null &&
    estimates.office[1] > policy.officeMinutes
  )
    risks.push("office_limit");
  if (
    estimates.beach &&
    policy.beachMinutes !== null &&
    estimates.beach[1] > policy.beachMinutes
  )
    risks.push("beach_limit");
  const conflict = risks.some((k) => k !== "availability");

  const rating = number(ratingKey);
  const pets = p.Pets?.select?.name;
  const check = p.Check?.select?.name;
  const first = Date.parse(p["First seen"]?.date?.start ?? "");
  const gaps: string[] = [];
  if (partial) gaps.push("cost");
  if (policy.requirePets && pets !== "Allowed") gaps.push("pets");
  if (beds === null) gaps.push("beds");
  if (!area) gaps.push("area");
  if (knownOffice === null && policy.officeMinutes !== null)
    gaps.push("office");
  if (knownBeach === null && policy.beachMinutes !== null) gaps.push("beach");
  if (check !== "Verified") gaps.push("verification");
  // Disabled destinations have no weight. Unknowns earn no evidence credit.
  const travel = (minutes: number | null, limit: number | null) =>
    limit === null
      ? null
      : minutes === null
        ? 0
        : ratio(1 - minutes / Math.max(1, 2 * limit));
  const points = {
    cost:
      cost === null
        ? 0
        : Math.round(
            25 *
              ratio(1.5 - cost / Math.max(1, policy.budget)) *
              (partial ? 0.7 : 1),
          ),
    office: Math.round(20 * (travel(office, policy.officeMinutes) ?? 0)),
    space: Math.round(
      10 * ratio((beds ?? 0) / 3) + 10 * ratio((area ?? 0) / 80),
    ),
    access: Math.round(
      (15 *
        (
          [
            ["Office", policy.officeMinutes],
            ["Beach", policy.beachMinutes],
          ] as const
        ).filter(
          ([dest, limit]) =>
            limit !== null && (number(dest + " transit") ?? Infinity) <= limit,
        ).length) /
        Math.max(
          1,
          Number(policy.officeMinutes !== null) +
            Number(policy.beachMinutes !== null),
        ),
    ),
    beach: Math.round(10 * (travel(beach, policy.beachMinutes) ?? 0)),
    parking: parking === null ? 0 : parking === 0 ? 10 : 5,
  };
  const possible =
    55 +
    (policy.officeMinutes === null ? 0 : 20) +
    (policy.beachMinutes === null ? 0 : 10) +
    (policy.officeMinutes === null && policy.beachMinutes === null ? 0 : 15);
  const base = Math.round(
    (Object.values(points).reduce((a, b) => a + b, 0) * 100) / possible,
  );
  return {
    id: key(row),
    review,
    estimates,
    risks,
    conflict,
    row,
    first,
    check,
    cost,
    partial,
    beds,
    area,
    office,
    beach,
    gaps,
    points,
    base,
    rating: rating && Number.isInteger(rating) && rating <= 5 ? rating : null,
  };
}
type Facts = ReturnType<typeof traits>;
const dimensions = [
  "cost",
  "office",
  "space",
  "access",
  "beach",
  "parking",
] as const;
// Infer only a small preference from contrasting ratings. Never relax a hard rule.
function learn(rows: Facts[]) {
  const liked = rows.filter((x) => x.rating !== null && x.rating >= 4);
  const disliked = rows.filter((x) => x.rating !== null && x.rating <= 2);
  if (liked.length < 2 || disliked.length < 2) return () => 0;
  const average = (items: Facts[], k: keyof Facts["points"]) =>
    items.reduce((s, x) => s + x.points[k], 0) / items.length;
  const differences = dimensions.map((k) => ({
    k,
    delta: average(liked, k) - average(disliked, k),
    midpoint: (average(liked, k) + average(disliked, k)) / 2,
  }));
  return (x: Facts) =>
    Math.round(
      4 *
        Math.max(
          -1,
          Math.min(
            1,
            differences.reduce(
              (sum, { k, delta, midpoint }) =>
                sum + delta * (x.points[k] - midpoint),
              0,
            ) / 100,
          ),
        ),
    );
}
export function rank(
  rows: Apartment[],
  policy: SearchPolicy,
  now: number,
  ratingKey = "Rating",
  reviews?: ReadonlyMap<string, Review>,
) {
  const facts = rows.map((r) =>
    traits(r, policy, ratingKey, reviews?.get(r.id)),
  );
  const pages = new Map<string, number>();
  for (const x of facts) pages.set(x.row.id, (pages.get(x.row.id) ?? 0) + 1);
  const counts = new Map<string, number>();
  for (const x of facts) counts.set(x.id, (counts.get(x.id) ?? 0) + 1);
  const evaluated = facts.map((x) => {
    const blockers: string[] = eligibilityBlockers(
      x.row,
      now - 7 * day,
      policy,
    ).filter((k) =>
      [
        "invalid_identity",
        "inactive",
        "invalid_first_seen",
        "too_old",
        "invalid_rent",
        "garage_conflict",
        "pets_forbidden",
        "over_budget",
        "office_too_far",
        "beach_too_far",
      ].includes(k),
    );
    if (
      x.first > now ||
      !Number.isFinite(x.first) ||
      new Date(x.first).toISOString().slice(0, 10) !==
        x.row.properties["First seen"]?.date?.start.slice(0, 10)
    )
      blockers.push("date");
    if (!x.row.id || pages.get(x.row.id) !== 1 || counts.get(x.id) !== 1)
      blockers.push("duplicate");
    if (!["Pending", "Blocked", "Verified"].includes(x.check ?? ""))
      blockers.push("status");
    const url = x.row.properties.URL?.url;
    if (
      url &&
      URL.canParse(url) &&
      (new URL(url).username || new URL(url).password)
    )
      blockers.push("invalid_identity");
    if (x.beds !== null && x.beds < 2) blockers.push("beds");
    if (
      [
        "Rent",
        "Parking",
        "Fees",
        "Office car",
        "Office transit",
        "Beach car",
        "Beach transit",
        "Beds",
        "Useful",
      ].some((k) => (x.row.properties[k]?.number ?? 0) < 0)
    )
      blockers.push("invalid_number");
    return { ...x, blockers };
  });
  const adjust = learn(
    evaluated.filter((x) => x.blockers.every((b) => b === "too_old")),
  );
  return evaluated
    .map((x) => {
      const learned = adjust(x);
      const feedback = x.rating === null ? 0 : 2 * (x.rating - 3);
      const score = Math.min(100, Math.max(0, x.base + feedback + learned));
      const confidence =
        x.conflict || x.check === "Blocked" || x.gaps.length >= 3
          ? "low"
          : x.gaps.length || x.risks.length
            ? "medium"
            : "high";
      const action = x.blockers.length
        ? "exclude"
        : x.rating !== null && x.rating <= 2
          ? "pass"
          : confidence === "high" && score >= 75
            ? "contact"
            : "verify";
      return { ...x, learned, feedback, score, confidence, action };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.gaps.length - b.gaps.length ||
        b.first - a.first ||
        a.id.localeCompare(b.id, "en"),
    );
}
export type Ranked = ReturnType<typeof rank>[number];
export function shortlist(rows: Ranked[]) {
  return rows
    .filter((x) => x.action === "contact" || x.action === "verify")
    .sort(
      (a, b) =>
        Number(b.action === "contact") - Number(a.action === "contact") ||
        Number(a.conflict) - Number(b.conflict),
    );
}

type Language = SearchPolicy["language"];
function labels(language: Language): Record<string, string> {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  return {
    cost: t("monthly total", "полная цена"),
    office: t("office trip", "путь до офиса"),
    beach: t("beach trip", "путь до пляжа"),
    space: t("space", "площадь и спальни"),
    access: t("public transit", "транспорт"),
    parking: t("parking", "парковка"),
    beds: t("bedrooms", "спальни"),
    area: t("usable area", "полезная площадь"),
    verification: t("source", "источник"),
    pets: t("pet permission", "разрешение на животных"),
    sale: t("sale vs rent", "продажа или аренда"),
    company: t("companies only", "только для компаний"),
    habitability: t("habitability certificate missing", "нет cédula"),
    contract: t("lease restrictions", "условия договора"),
    duplicate: t("possible duplicate", "возможный дубль"),
    conflict: t("conflicting evidence", "противоречия"),
    availability: t("availability", "наличие"),
    office_limit: t("office may exceed limit", "офис вне лимита по оценке"),
    beach_limit: t("beach may exceed limit", "пляж вне лимита по оценке"),
  };
}
export function advantage(a: Ranked, b: Ranked, language: Language) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  if (a.action === "contact" && b.action !== "contact")
    return t("ready to contact", "можно связаться");
  if (!a.conflict && b.conflict)
    return t("fewer unresolved risks", "меньше спорных условий");
  if (a.score === b.score)
    return a.gaps.length !== b.gaps.length
      ? t("fewer unknowns", "меньше неизвестных")
      : a.first !== b.first
        ? t("newer listing", "свежее объявление")
        : t("equal fit", "одинаковая оценка");
  const delta = (key: keyof Facts["points"]) => a.points[key] - b.points[key];
  const best = dimensions.reduce((k, v) => (delta(v) > delta(k) ? v : k));
  if (a.feedback + a.learned - b.feedback - b.learned > delta(best))
    return t("owner feedback", "оценки владельца");
  return (
    t("stronger on ", "лучше по критерию «") +
    labels(language)[best] +
    t("", "»")
  );
}
export function rankingText(
  choices: Ranked[],
  view: string,
  i: number,
  language: Language,
) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const names = labels(language);
  const title = (x: Ranked) =>
    x.row.properties.Apartment.title!.map((v) => v.plain_text)
      .join("")
      .replace(/[\p{C}\s]+/gu, " ")
      .slice(0, 72);
  const cost = (x: Ranked) =>
    [
      "💶 €" + x.cost + (x.partial ? "+" : "") + t(" / month", " / мес."),
      x.beds && x.beds + t(" beds", " сп."),
      x.area && x.area + t(" m²", " м²"),
    ]
      .filter(Boolean)
      .join(" · ");
  const route = (x: Ranked, k: "office" | "beach") => {
    const range = x.estimates[k];
    return (
      (k === "office"
        ? t("🏢 Office ", "🏢 Офис ")
        : t("🏖 Beach ", "🏖 Пляж ")) +
      (range ? "≈ " + range.join("–") : (x[k] ?? "?")) +
      (x[k] === null ? "" : t(" min", " мин"))
    );
  };
  const checks = (x: Ranked) =>
    [...new Set([...x.risks, ...x.gaps])]
      .map((k) => {
        if (k === "pets" && x.risks.includes(k))
          return t("pet restriction", "ограничения на животных");
        if (k === "parking")
          return t("parking conflict", "противоречия по парковке");
        if (
          k === "cost" &&
          x.row.properties.Garage?.select?.name !== "Included" &&
          x.row.properties.Parking?.number == null
        )
          return t("total including parking", "цена с парковкой");
        return names[k];
      })
      .join(", ");
  const lead =
    choices.length > 1
      ? t("Ahead of #2: ", "Выше №2: ") +
        advantage(choices[0], choices[1], language)
      : "";
  if (view === "compare")
    return [
      t("⚖️ Top three · 7 days", "⚖️ Сравнение · 7 дней"),
      ...choices
        .slice(0, 3)
        .map((x, j) =>
          [
            "#" + (j + 1) + " · " + x.score + "/100 · " + title(x),
            cost(x),
            route(x, "office") + " · " + route(x, "beach"),
            checks(x) && "🔎 " + checks(x),
          ]
            .filter(Boolean)
            .join("\n"),
        ),
      lead,
    ]
      .filter(Boolean)
      .join("\n\n");
  const x = choices[i];
  const confidence =
    x.confidence === "high"
      ? t("🟢 High", "🟢 высокая")
      : x.confidence === "medium"
        ? t("🟡 Medium", "🟡 средняя")
        : t("🔴 Low", "🔴 низкая");
  const strengths = [
    x.points.space >= 17 && t("Roomy for this search", "Много места"),
    x.points.cost >= 14 &&
      t("Asking price below budget", "Заявленная цена ниже лимита"),
    x.points.parking === 10 &&
      t("No parking surcharge", "Парковка без доплаты"),
    x.points.access > 0 && t("Transit within limits", "Удобно на транспорте"),
    x.points.office >= 13 && t("Short office trip", "Близко к офису"),
    x.points.beach >= 7 && t("Close to the beach", "Близко к пляжу"),
  ]
    .filter(Boolean)
    .slice(0, 2);
  const next =
    x.action === "contact"
      ? t(
          "Confirm availability and arrange a visit",
          "Уточнить наличие и договориться о просмотре",
        )
      : t("Verify before contacting", "Сначала проверить") +
        " · " +
        (x.conflict
          ? names[x.risks.find((k) => k !== "availability")!]
          : x.partial
            ? names.cost
            : names[x.gaps[0] ?? "availability"]);
  return [
    (view === "recommend"
      ? t("👉 First pick", "👉 Первый выбор")
      : "🏆 " + (i + 1) + "/" + choices.length) +
      " · " +
      title(x),
    cost(x) +
      "\n" +
      t("Fit ", "Оценка ") +
      x.score +
      "/100 · " +
      confidence +
      t(" confidence", " уверенность"),
    strengths.length && "✅ " + strengths.join(" · "),
    !i && lead,
    route(x, "office") + "\n" + route(x, "beach"),
    view === "why" &&
      [
        t("Fit points", "Баллы"),
        ...dimensions.map((k) => names[k] + " · " + x.points[k]),
        t("Normalized fit ", "Базовая оценка ") + x.base,
        x.rating !== null &&
          t("Rating adjustment ", "Поправка по оценке ") + x.feedback,
        x.learned !== 0 &&
          t("Similarity to rated homes ", "Сходство с оценёнными квартирами ") +
            x.learned,
      ]
        .filter(Boolean)
        .join("\n"),
    checks(x) &&
      (x.conflict
        ? t("⚠️ Risks and checks", "⚠️ Риски и проверки")
        : t("🔎 Confirm", "🔎 Уточнить")) +
        "\n" +
        checks(x),
    "👉 " + next,
  ]
    .filter(Boolean)
    .join("\n\n");
}
