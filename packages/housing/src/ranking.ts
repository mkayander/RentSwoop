import { rental } from "./enrichment.ts";
import { housingFacts } from "./layout.ts";
import { reviewTerms, type Review } from "./evidence.ts";
import {
  eligibilityBlockers,
  monthlyCost,
  type Apartment,
  type SearchPolicy,
} from "./index.ts";

export const modelVersion = 5;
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
  now: number,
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
  const rent = number("Rent");
  const storedFees = number("Fees");
  const garage = p.Garage?.select?.name;
  const storedParking = garage === "Included" ? 0 : number("Parking");
  const { fresh, risks, matching } = reviewTerms(review, rent, now);
  const offeredParking =
    matching?.parking ?? (fresh && review?.includedParking ? 0 : undefined);
  if (
    offeredParking !== undefined &&
    ((storedParking !== null && storedParking !== offeredParking) ||
      (garage === "Extra" && offeredParking === 0))
  )
    risks.push("parking");
  if (
    matching?.fees !== undefined &&
    storedFees !== null &&
    matching.fees !== storedFees
  )
    risks.push("fee_conflict");
  const contested = risks.some((k) =>
    ["duplicate", "sale", "conflict"].includes(k),
  );
  const fees = storedFees ?? (contested ? null : (matching?.fees ?? null));
  const parking =
    storedParking ??
    (contested || risks.includes("parking") ? null : (offeredParking ?? null));
  const cost = rent === null ? null : monthlyCost(rent, fees, parking);
  const partial =
    fees === null ||
    parking === null ||
    rent === null ||
    risks.some((k) => ["parking", "fee_conflict", "price_changed"].includes(k));
  const monthly = {
    rent,
    fees,
    parking,
    remaining:
      cost === null ? null : Math.round((policy.budget - cost) * 100) / 100,
    fromReview: [
      ...(fees !== null && storedFees === null ? ["fees"] : []),
      ...(parking !== null && storedParking === null ? ["parking"] : []),
    ],
  };
  const available =
    matching?.available === true &&
    !risks.some((k) =>
      ["availability", "unavailable", "sale", "duplicate", "conflict"].includes(
        k,
      ),
    );
  const residential =
    matching?.residential === true &&
    !risks.some((k) => ["contract", "company", "sale", "conflict"].includes(k));
  const beds = number("Beds"),
    area = number("Useful"),
    knownOffice = route("Office"),
    knownBeach = route("Beach");
  const estimates: Review["estimates"] = {};
  // A commute can outlast the daily availability check. Keep it bounded
  // to the same seven-day horizon as the recommendation.
  const usable =
    review &&
    (!review.malformed ||
      review.rejection === "source" ||
      review.rejection === "terms") &&
    review.at <= now &&
    review.at >= now - 7 * day;
  if (usable && knownOffice === null && review.estimates.office)
    estimates.office = review.estimates.office;
  if (usable && knownBeach === null && review.estimates.beach)
    estimates.beach = review.estimates.beach;
  const modelAt: Partial<Record<"office" | "beach", number>> = {};
  const data = rental(row, now);
  if (data)
    for (const key of ["office", "beach"] as const) {
      const ride = data.rides[key];
      if (
        ride &&
        !estimates[key] &&
        (key === "office" ? knownOffice : knownBeach) === null
      ) {
        estimates[key] = [ride.low, ride.high];
        modelAt[key] = data.at;
      }
    }
  const office = knownOffice ?? estimates.office?.[1] ?? null;
  const beach = knownBeach ?? estimates.beach?.[1] ?? null;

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
  const conflict = risks.some(
    (k) => !["availability", "lease_unknown", "stale_terms"].includes(k),
  );

  const rating = number(ratingKey);
  const pets = p.Pets?.select?.name;
  const check = p.Check?.select?.name;
  const first = Date.parse(p["First seen"]?.date?.start ?? "");
  const gaps: string[] = [];
  const layout =
    beds === 1 && policy.workspaceException
      ? housingFacts(row, now).layout
      : undefined;
  if (layout === "unknown") gaps.push("layout");
  if (partial) gaps.push("cost");
  if (policy.requirePets && pets !== "Allowed") gaps.push("pets");
  if (beds === null) gaps.push("beds");
  if (!area) gaps.push("area");
  if (office === null && policy.officeMinutes !== null) gaps.push("office");
  if (beach === null && policy.beachMinutes !== null) gaps.push("beach");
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
    modelAt,
    beachName: modelAt.beach ? data?.beach?.name : undefined,
    gym: data?.gym
      ? {
          name: data.gym.name,
          km: data.gym.km,
          minutes: data.rides.gym
            ? [data.rides.gym.low, data.rides.gym.high]
            : undefined,
          approximate: data.place.radius > 0,
        }
      : undefined,
    risks: [...new Set(risks)],
    layout,
    monthly,
    available,
    residential,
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
  frozenFeedback?: ReadonlyMap<Apartment, number>,
) {
  const facts = rows.map((r) =>
    traits(r, policy, ratingKey, now, reviews?.get(r.id)),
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
        "invalid_number",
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
    if (
      x.cost !== null &&
      x.cost > policy.budget &&
      !blockers.includes("over_budget")
    )
      blockers.push("over_budget");
    if (x.risks.includes("safety")) blockers.unshift("safety");
    if (x.risks.includes("unavailable")) blockers.push("unavailable");
    if (
      x.beds !== null &&
      x.beds < 2 &&
      (!x.layout || x.layout === "unsuitable")
    )
      blockers.push("beds");
    return { ...x, blockers };
  });
  const adjust = frozenFeedback
    ? (x: Facts) => frozenFeedback.get(x.row) ?? 0
    : learn(evaluated.filter((x) => x.blockers.every((b) => b === "too_old")));
  return evaluated
    .map((x) => {
      const learned = adjust(x);
      const feedback = x.rating === null ? 0 : 2 * (x.rating - 3);
      const score = Math.min(100, Math.max(0, x.base + feedback + learned));
      const estimated = !!(
        (policy.officeMinutes !== null && x.estimates.office) ||
        (policy.beachMinutes !== null && x.estimates.beach)
      );
      const confidence =
        x.conflict || x.check === "Blocked" || x.gaps.length >= 3
          ? "low"
          : estimated ||
              !x.available ||
              !x.residential ||
              x.gaps.length ||
              x.risks.length
            ? "medium"
            : "high";
      const ready =
        !x.review?.malformed &&
        !x.gaps.length &&
        !x.risks.length &&
        x.available &&
        x.residential;
      const action = x.blockers.length
        ? "exclude"
        : x.rating !== null && x.rating <= 2
          ? "pass"
          : ready && score >= 75
            ? "contact"
            : "verify";
      // Prioritize checking terms independently of the automatic alert contract.
      const pursue =
        (action === "contact" || action === "verify") &&
        x.check !== "Blocked" &&
        !x.conflict &&
        !x.review?.malformed &&
        !x.gaps.some((k) => ["office", "beach", "layout", "beds"].includes(k));
      return {
        ...x,
        learned,
        feedback,
        score,
        confidence,
        action,
        pursue,
        estimated,
      };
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
        Number(b.pursue) - Number(a.pursue) ||
        Number(a.conflict) - Number(b.conflict) ||
        Number(a.check === "Blocked") - Number(b.check === "Blocked"),
    );
}

type Language = SearchPolicy["language"];
export function labels(language: Language): Record<string, string> {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  return {
    cost: t("monthly total", "полная цена"),
    office: t("office trip", "путь до офиса"),
    beach: t("beach trip", "путь до пляжа"),
    space: t("space", "площадь и спальни"),
    access: t("public transit", "транспорт"),
    parking: t("parking", "парковка"),
    layout: t(
      "Can a desk fit in both the living room and separate bedroom?",
      "Поместится ли стол и в гостиной, и в отдельной спальне?",
    ),
    beds: t("bedrooms", "спальни"),
    area: t("usable area", "полезная площадь"),
    verification: t("source", "источник"),
    pets: t("pet permission", "разрешение на животных"),
    sale: t("sale vs rent", "продажа или аренда"),
    company: t("companies only", "только для компаний"),
    habitability: t("habitability certificate missing", "нет cédula"),
    contract: t("lease restrictions", "условия договора"),
    duplicate: t("possible duplicate", "возможный дубль"),
    safety: t("safety warning · do not contact", "опасность · не связываться"),
    conflict: t("conflicting evidence", "противоречия"),
    lease_unknown: t("residential lease", "договор для проживания"),
    stale_terms: t("refresh terms", "обновить условия"),
    price_changed: t("rent mismatch", "изменилась аренда"),
    fee_conflict: t("fees disagree", "разные доплаты"),
    unavailable: t("unavailable", "недоступно"),
    fees: t("mandatory fees", "обязательные доплаты"),
    availability: t("availability", "наличие"),
    office_limit: t("office may exceed limit", "офис вне лимита по оценке"),
    beach_limit: t("beach may exceed limit", "пляж вне лимита по оценке"),
  };
}
export function advantage(a: Ranked, b: Ranked, language: Language) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  if (a.action === "contact" && b.action !== "contact")
    return t("ready to contact", "можно связаться");
  if (
    a.pursue &&
    !b.pursue &&
    (b.gaps.includes("office") || b.gaps.includes("beach")) &&
    !b.conflict
  )
    return t(
      "commutes fit the limits while the alternative lacks travel times",
      "время в пути в пределах лимитов, у другого варианта не хватает данных",
    );
  if (!a.conflict && b.conflict)
    return t("fewer unresolved risks", "меньше спорных условий");
  if (a.check !== "Blocked" && b.check === "Blocked")
    return t("the other source is blocked", "другой источник недоступен");
  if (a.pursue && !b.pursue)
    return t(
      "clearer evidence on layout and travel",
      "больше данных о планировке и дороге",
    );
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

export function decisionAction(x: Ranked | undefined) {
  if (!x) return "expand_search";
  if (x.blockers.length) return "resolve_blockers";
  if (x.action === "pass") return "pass";
  if (x.conflict) return "resolve_review_risks";
  if (x.check === "Blocked") return "check_alternative";
  if (x.action === "contact") return "arrange_visit";
  const missing = x.gaps.find((k) =>
    ["office", "beach", "beds", "layout"].includes(k),
  );
  if (missing) return "verify_" + missing;
  if (!x.available)
    return x.partial ? "confirm_availability_and_cost" : "confirm_availability";
  if (!x.residential) return "confirm_lease";
  if (x.partial) return "confirm_total_cost";
  return x.gaps.length ? "verify_" + x.gaps[0] : "compare_tradeoffs";
}

export function cardLabels(language: Language) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const names = labels(language);
  const title = (x: Ranked) =>
    (x.row.properties.Apartment?.title ?? [])
      .map((v) => v.plain_text)
      .join("")
      .replace(/[\p{C}\s]+/gu, " ")
      .slice(0, 72) || t("Untitled home", "Без названия");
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
        : x.beachName
          ? "🏖 " + x.beachName + " "
          : t("🏖 Beach ", "🏖 Пляж ")) +
      (range ? "≈ " + range.join("–") : (x[k] ?? "?")) +
      (x[k] === null ? "" : t(" min", " мин")) +
      (x.modelAt[k] ? t(" · car model", " · авто, модель") : "")
    );
  };
  const checks = (x: Ranked) =>
    [
      ...new Set([
        ...x.risks,
        ...x.gaps,
        ...(!x.available ? ["availability"] : []),
        ...(!x.residential && !x.risks.includes("contract")
          ? ["lease_unknown"]
          : []),
      ]),
    ]
      .map((k) => {
        if (k === "pets" && x.risks.includes(k))
          return t("pet restriction", "ограничения на животных");
        if (k === "parking")
          return t("parking conflict", "противоречия по парковке");
        if (k === "cost" && x.monthly.parking === null)
          return t("total including parking", "цена с парковкой");
        return names[k];
      })
      .join(", ");
  const priority = (x: Ranked) =>
    x.action === "contact"
      ? t("Ready for a visit", "Можно на просмотр")
      : x.pursue
        ? t("Worth pursuing", "Стоит рассмотреть")
        : x.conflict
          ? t("Resolve risks first", "Сначала снять риски")
          : x.check === "Blocked"
            ? t("Source blocked", "Источник недоступен")
            : t("Needs more evidence", "Нужны данные");
  const confidence = (x: Ranked) =>
    x.confidence === "high"
      ? t("🟢 High", "🟢 высокая")
      : x.confidence === "medium"
        ? t("🟡 Medium", "🟡 средняя")
        : t("🔴 Low", "🔴 низкая");

  const next = (x: Ranked) => {
    const key = decisionAction(x);
    switch (key) {
      case "arrange_visit":
        return t("Arrange a visit", "Договориться о просмотре");
      case "confirm_availability_and_cost":
        return t(
          "Check availability and total monthly cost",
          "Уточнить наличие и полную цену в месяц",
        );
      case "confirm_availability":
        return t("Check availability", "Уточнить наличие");
      case "confirm_lease":
        return t(
          "Confirm a residential lease",
          "Уточнить договор для проживания",
        );
      case "confirm_total_cost":
        return t(
          "Check the total monthly cost",
          "Уточнить полную цену в месяц",
        );
      case "pass":
        return t("Skip", "Пропустить");
      case "resolve_blockers":
        return t("Do not contact", "Не связываться");
      case "resolve_review_risks":
        return (
          t("Resolve first · ", "Сначала уточнить · ") + names[questions(x)[0]]
        );
      case "check_alternative":
        return t("Check an independent source", "Проверить другой источник");
      case "compare_tradeoffs":
        return t(
          "Compare fit with the next option",
          "Сравнить с другими вариантами",
        );
      default:
        return (
          t("Verify before contacting", "Сначала проверить") +
          " · " +
          names[key.slice("verify_".length)]
        );
    }
  };
  return { title, cost, route, priority, checks, confidence, next };
}
export function rankingText(
  choices: Ranked[],
  view: string,
  i: number,
  language: Language,
) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const names = labels(language);
  const { title, cost, route, priority, checks, confidence, next } =
    cardLabels(language);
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
            priority(x),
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
  if (view === "check" || view === "follow")
    return checkText(x, title(x), language, view === "check");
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
  return [
    (view === "recommend"
      ? t("👉 First pick", "👉 Первый выбор")
      : "🏆 " + (i + 1) + "/" + choices.length) +
      " · " +
      title(x),
    priority(x) +
      " · " +
      cost(x) +
      "\n" +
      t("Fit ", "Оценка ") +
      x.score +
      "/100 · " +
      confidence(x) +
      t(" confidence", " уверенность"),
    x.layout === "suitable" &&
      t(
        "Two separate desk spaces confirmed",
        "Подтверждены два отдельных рабочих места",
      ),
    strengths.length && "✅ " + strengths.join(" · "),
    !i && view !== "deck" && lead,
    route(x, "office") + "\n" + route(x, "beach"),
    view === "why" &&
      x.gym &&
      "🏋 " +
        x.gym.name +
        " · " +
        x.gym.km +
        t(" km straight line", " км по прямой") +
        (x.gym.approximate ? t(" from area center", " от центра района") : "") +
        (x.gym.minutes
          ? " · ≈ " + x.gym.minutes.join("–") + t(" min by car", " мин на авто")
          : ""),
    x.estimated &&
      t(
        "≈ Estimate · upper end used for fit",
        "≈ Оценка · учтена верхняя граница",
      ),
    (view === "why" || x.monthly.fromReview.length > 0) &&
      monthlyText(x, language),
    view === "why" &&
      [
        t("Fit points", "Баллы"),
        t(
          "Fit ranks homes for this search. Score is an external assessment. Rating is your 1–5 feedback. Regular alerts use confirmed fields and your limits. Verified homes also need Score 80–100. Verified does not guarantee availability.",
          "Fit — соответствие поиску. Score — внешняя оценка. Rating — ваша оценка от 1 до 5. Обычные уведомления зависят от подтверждённых полей и лимитов. Для Verified нужен Score 80–100. Verified не гарантирует, что квартира свободна.",
        ),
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
    "👉 " + next(x),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function feedbackProgress(rows: Ranked[]) {
  const examples = rows.filter((x) => x.blockers.every((b) => b === "too_old"));
  const liked = examples.filter(
    (x) => x.rating !== null && x.rating >= 4,
  ).length;
  const disliked = examples.filter(
    (x) => x.rating !== null && x.rating <= 2,
  ).length;
  return { liked, disliked, ready: liked >= 2 && disliked >= 2 };
}

export function followUps(rows: Ranked[]) {
  return shortlist(rows).filter((x) => questions(x).length > 0);
}

export function followUpList(
  rows: Ranked[],
  offset: number,
  language: Language,
) {
  const names = labels(language);
  return [
    language === "ru" ? "🔎 Что уточнить" : "🔎 Follow-ups",
    ...rows.slice(offset, offset + 5).map((x, i) => {
      const title = x.row.properties.Apartment.title!.map((v) => v.plain_text)
        .join("")
        .replace(/[\p{C}\s]+/gu, " ")
        .slice(0, 55);
      return (
        "#" +
        (offset + i + 1) +
        " · " +
        title +
        "\n" +
        x.score +
        "/100 · " +
        questions(x)
          .slice(0, 3)
          .map((k) => names[k])
          .join(" · ")
      );
    }),
  ].join("\n\n");
}

export function questions(x: Ranked) {
  return [
    ...new Set([
      ...x.risks.filter(
        (k) => !["availability", "lease_unknown", "stale_terms"].includes(k),
      ),
      ...(!x.available ? ["availability"] : []),
      ...(!x.residential && !x.risks.includes("contract")
        ? ["lease_unknown"]
        : []),
      ...(x.monthly.fees === null ? ["fees"] : []),
      ...(x.monthly.parking === null ? ["parking"] : []),
      ...(x.layout === "unknown" ? ["layout"] : []),
      ...(x.gaps.includes("pets") ? ["pets"] : []),
    ]),
  ];
}

export function draftQuestions(x: Ranked) {
  if (x.blockers.includes("safety") || x.blockers.includes("unavailable"))
    return [];
  const prompts: Record<string, string> = {
    availability: "¿Sigue disponible para alquilar?",
    lease_unknown:
      "¿Se admite un contrato de vivienda habitual para particulares?",
    fees: "¿Qué gastos mensuales obligatorios hay además de la renta, incluida la comunidad?",
    parking: "¿La plaza está incluida o cuánto cuesta al mes?",
    pets: "¿Se admiten mascotas?",
    layout:
      "¿Hay espacio para un escritorio tanto en el salón como en un dormitorio separado?",
    sale: "¿Se ofrece en alquiler o solo en venta?",
    company: "¿Puede firmar una persona física?",
    habitability: "¿Tiene cédula de habitabilidad vigente?",
    contract: "¿Qué duración y restricciones tiene el contrato?",
    duplicate: "¿Cuál es el anuncio vigente de esta vivienda?",
    conflict: "¿Podrían confirmar las condiciones vigentes por escrito?",
    price_changed: "¿Cuál es la renta actual?",
    fee_conflict: "¿Podrían desglosar todos los gastos mensuales?",
  };
  return questions(x)
    .map((k) => prompts[k])
    .filter(Boolean);
}

function monthlyText(x: Ranked, language: Language) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const money = (n: number | null) => (n === null ? "?" : "€" + n);
  const m = x.monthly;
  return [
    t("Rent ", "Аренда ") +
      money(m.rent) +
      " · " +
      t("Fees ", "Доплаты ") +
      money(m.fees) +
      " · " +
      t("Parking ", "Парковка ") +
      money(m.parking),
    m.fromReview.length &&
      t("From review · ", "Из проверки · ") +
        m.fromReview.map((k) => labels(language)[k]).join(", "),
    x.partial &&
      m.remaining !== null &&
      !x.risks.some((k) =>
        ["parking", "fee_conflict", "price_changed"].includes(k),
      ) &&
      t(
        "Max. extra monthly charges within budget ",
        "До лимита на все доплаты ",
      ) + money(m.remaining),
  ]
    .filter(Boolean)
    .join("\n");
}
function checkText(
  x: Ranked,
  title: string,
  language: Language,
  includeDraft: boolean,
) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const names = labels(language);
  const draft = includeDraft ? draftQuestions(x) : [];
  return [
    "🔎 " + title + " · " + x.score + "/100",
    "💶 €" +
      x.cost +
      (x.partial ? "+" : "") +
      t(" / month", " / мес.") +
      "\n" +
      monthlyText(x, language),
    x.review &&
      t("Reviewed ", "Проверка ") +
        new Date(x.review.at).toISOString().slice(0, 10),
    x.available &&
      t(
        "✓ Availability confirmed at review",
        "✓ Наличие подтверждено на момент проверки",
      ),
    x.residential &&
      t(
        "✓ Residential lease confirmed",
        "✓ Договор для проживания подтверждён",
      ),
    (x.conflict ? "⚠️ " : t("Confirm · ", "Уточнить · ")) +
      questions(x)
        .map((k) => names[k])
        .join(" · "),
    draft.length &&
      [
        t("Spanish draft · unsent", "Черновик на испанском · не отправлен"),
        ...draft,
      ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
