import { freshReview } from "./evidence.ts";
import { eligibilityBlockers, type SearchPolicy } from "./index.ts";
import { housingFacts } from "./layout.ts";
import type { Ranked } from "./ranking.ts";

export type Options = { floor: number; cap: number };
export function trial(floor = 75, cap = 3): Options {
  if (
    !Number.isInteger(floor) ||
    floor < 1 ||
    floor > 100 ||
    !Number.isInteger(cap) ||
    cap < 1 ||
    cap > 10
  )
    throw Error("Invalid trial settings");
  return { floor, cap };
}
export function promising(
  ranked: Ranked[],
  policy: SearchPolicy,
  now: number,
  since: number,
  options: Options,
  complete: boolean,
) {
  const pages = new Set<string>(),
    duplicates = new Set<string>();
  const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
  for (const x of ranked) {
    const page = compact(x.row.id);
    if (pages.has(page)) duplicates.add(page);
    pages.add(page);
  }
  return ranked
    .map((x) => {
      const blockers = eligibilityBlockers(x.row, since, policy);
      const regular = !blockers.length;
      const reasons = [...x.blockers];
      const facts = housingFacts(x.row, now);
      const page = compact(x.row.id);
      const url = URL.parse(x.row.properties.URL?.url ?? "");
      if (
        !/^[a-f0-9]{32}$/.test(page) ||
        duplicates.has(page) ||
        !url ||
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        url.search ||
        url.hash ||
        url.href.length > 1024 ||
        !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(
          x.row.properties.URL?.url ?? "",
        ) ||
        !/^[-\w.]+:[\w.-]+$/.test(x.id)
      )
        reasons.push("identity");
      if (
        x.id.startsWith("idealista:") &&
        (!/^(www\.)?idealista\.com$/.test(url?.hostname ?? "") ||
          /\/inmueble\/(\d+)\/?$/.exec(url?.pathname ?? "")?.[1] !==
            x.id.slice(10))
      )
        reasons.push("identity");
      if (
        x.id.startsWith("fotocasa:") &&
        (!/^(www\.)?fotocasa\.es$/.test(url?.hostname ?? "") ||
          /\/(\d+)\/d\/?$/.exec(url?.pathname ?? "")?.[1] !== x.id.slice(9))
      )
        reasons.push("identity");
      if (!facts.area) reasons.push("location");
      if (!x.beds || !Number.isInteger(x.beds) || x.layout === "unknown")
        reasons.push("layout");
      if (x.first < since) reasons.push("cutoff");
      if (x.score < options.floor) reasons.push("fit");
      if (x.action === "pass") reasons.push("dislike");
      if (x.conflict)
        reasons.push(
          ...x.risks.filter(
            (r) =>
              !["availability", "lease_unknown", "stale_terms"].includes(r),
          ),
        );
      if (x.check === "Verified")
        reasons.push(
          ...blockers.filter(
            (k) =>
              !["score_missing", "office_missing", "beach_missing"].includes(k),
          ),
        );
      const stale = x.review && !freshReview(x.review, now);
      const uncertainty = [
        ...new Set([
          ...x.gaps,
          ...(!x.available ? ["availability"] : []),
          ...(!x.residential ? ["lease"] : []),
          ...(!x.review ? ["unreviewed"] : stale ? ["stale_review"] : []),
          ...blockers.filter((k) => k.endsWith("_missing")),
        ]),
      ];
      const deferred = !complete || !!x.review?.malformed || !!stale;
      if (!complete) reasons.push("incomplete_snapshot");
      if (x.review?.malformed) reasons.push("invalid_review");
      if (stale) reasons.push("stale_review");
      const status = regular
        ? "regular"
        : deferred
          ? "deferred"
          : reasons.length
            ? "rejected"
            : "eligible";
      return {
        x,
        status,
        regular,
        reasons: [...new Set(reasons)],
        uncertainty,
        next: stale || !x.review ? "review" : (uncertainty[0] ?? "recheck"),
        deadline: x.first + 7 * 86400000,
      };
    })
    .sort(
      (a, b) =>
        b.x.score - a.x.score ||
        (Number.isFinite(a.deadline) ? a.deadline : Infinity) -
          (Number.isFinite(b.deadline) ? b.deadline : Infinity) ||
        a.x.id.localeCompare(b.x.id, "en"),
    );
}
export type Decision = ReturnType<typeof promising>[number];
export function provisionalCard(
  { x, uncertainty }: Decision,
  policy: SearchPolicy,
) {
  const t = (en: string, ru: string) => (policy.language === "ru" ? ru : en);
  const route = (k: "office" | "beach") =>
    x.estimates[k] ? "≈" + x.estimates[k]!.join("–") : (x[k] ?? "?");
  const title = x.row.properties.Apartment.title
    ?.map((v) => v.plain_text)
    .join("")
    .replace(/[\p{C}\s]+/gu, " ")
    .slice(0, 80);
  return [
    t(
      "🔎 Promising · provisional fit ",
      "🔎 Перспективно · предварительная оценка ",
    ) +
      x.score +
      "/100",
    title,
    "€" +
      x.cost +
      (x.partial ? "+" : "") +
      t(" / month · ", " / мес · ") +
      x.beds +
      t(" bedrooms", " сп.") +
      (x.area ? " · " + x.area + " m²" : ""),
    x.layout === "suitable" &&
      t("Two desk spaces confirmed", "Два рабочих места подтверждены"),
    t("🏢 Office ", "🏢 Офис ") +
      route("office") +
      t(" · 🏖 Beach ", " · 🏖 Пляж ") +
      route("beach") +
      t(" min", " мин"),
    x.points.access
      ? t("✓ Transit within limits", "✓ Транспорт в пределах лимита")
      : t("✓ Listed cost within budget", "✓ Заявленная цена в бюджете"),
    uncertainty.includes("lease") &&
      t("Residential terms unknown", "Условия договора не подтверждены"),
    uncertainty.includes("score_missing") &&
      t("External Score missing", "Нет внешней оценки"),
    x.partial && t("Total uncertain", "Итоговая цена неизвестна"),
    uncertainty.includes("availability") &&
      t("Availability unknown", "Наличие не подтверждено"),
    t(
      "👉 Verify terms, availability and travel before contacting.",
      "👉 До контакта проверьте условия, наличие и время в пути.",
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
