import { type SearchPolicy } from "./index.ts";
import {
  advantage,
  cardLabels,
  decisionAction,
  labels,
  shortlist,
  type Ranked,
} from "./ranking.ts";

const day = 86_400_000;

/** A private projection of one ranking snapshot. Secondary events decorate
 * matching priorities instead of duplicating cards. Never schedule a send. */
export function daily(
  matches: Ranked[],
  policy: SearchPolicy,
  now: number,
  queue: "ok" | "unavailable" | "partial" = "ok",
  passed: ReadonlySet<Ranked> = new Set(),
) {
  const { language } = policy;
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  const picks = shortlist(matches).filter((x) => !passed.has(x));
  const top = picks.slice(0, 3);
  const recent = picks
    .filter((x) => x.pursue && x.first >= now - day)
    .slice(0, 3);
  const urgent = picks
    .filter((x) => x.first <= now - 6 * day)
    .sort((a, b) => a.first - b.first)
    .slice(0, 3);
  const warnings = matches
    .filter(
      (x) =>
        x.conflict &&
        x.review &&
        x.review.at >= now - day &&
        x.review.at <= now &&
        !x.blockers.some((k) =>
          ["duplicate", "invalid_identity", "inactive"].includes(k),
        ),
    )
    .sort((a, b) => b.review!.at - a.review!.at)
    .slice(0, 3);
  const names = labels(language);
  const card = cardLabels(language);
  const events = (x: Ranked) =>
    [
      warnings.includes(x) &&
        "⚠️ " +
          x.risks
            .filter(
              (k) =>
                !["availability", "lease_unknown", "stale_terms"].includes(k),
            )
            .slice(0, 3)
            .map((k) => names[k])
            .join(", "),
      x.risks.includes("stale_terms") &&
        t("Terms stale · refresh", "Условия устарели · перепроверьте"),
      urgent.includes(x) &&
        t(
          "Leaves 7-day shortlist within 24h",
          "Выйдет из подборки за 7 дней в течение суток",
        ),
      recent.includes(x) && t("New today", "Новое за сутки"),
    ]
      .filter(Boolean)
      .join(" · ");
  const priorities = top.map((x, i) => ({
    id: x.id,
    tier: x.action === "contact" ? "visit" : x.pursue ? "pursue" : "check",
    next: decisionAction(x),
    ahead: top[i + 1] && advantage(x, top[i + 1], language),
    confidence: x.confidence,
    score: x.score,
  }));
  const text = [
    [
      t("📌 Today", "📌 Сегодня"),
      top.length && "👉 #1 · " + card.next(top[0]),
      queue === "unavailable" &&
        t(
          "Reviews unavailable. Listing fields only. Check sources first.",
          "Проверки недоступны. Учтены только поля объявлений. Сначала сверьте источники.",
        ),
      queue === "partial" &&
        t("Some reviews need correction.", "Есть проверки с ошибками."),
      !top.length && passed.size
        ? t(
            "All picks passed. Review decisions or compare limits.",
            "Все варианты пропущены. Проверьте решения или сравните лимиты.",
          )
        : !top.length
          ? t(
              "No eligible homes in the last seven days. Wait for new listings or compare limits.",
              "За семь дней подходящих вариантов нет. Дождитесь новых или сравните лимиты.",
            )
          : !top[0].pursue
            ? t(
                "None worth pursuing yet. Check these leads first.",
                "Пока нет вариантов для дальнейшего отбора. Сначала проверьте эти объявления.",
              )
            : top[0].action !== "contact" &&
              t(
                "No visits ready yet.",
                "Для просмотра пока не хватает данных.",
              ),
    ]
      .filter(Boolean)
      .join("\n"),
    ...top.map((x, i) =>
      [
        "#" + (i + 1) + " · " + card.title(x),
        (x.action === "contact"
          ? t("Ready for a visit", "Можно на просмотр")
          : x.pursue
            ? card.priority(x)
            : t("Check first", "Сначала проверить")) +
          " · " +
          x.score +
          "/100 · " +
          card.confidence(x),
        card.cost(x),
        [
          policy.officeMinutes !== null && card.route(x, "office"),
          policy.beachMinutes !== null && card.route(x, "beach"),
        ]
          .filter(Boolean)
          .join(" · "),
        i > 0 && "👉 " + card.next(x),
        events(x),
        i === 0 &&
          priorities[i].ahead &&
          t("Above #", "Выше №") + (i + 2) + " · " + priorities[i].ahead,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
    ...[...new Set([...warnings, ...urgent, ...recent])]
      .filter((x) => !top.includes(x))
      .map((x) => card.title(x) + " · " + events(x)),
    top.some((x) => x.partial) &&
      t(
        "+ Price floor · confirm missing charges.",
        "+ Минимальная цена · уточните доплаты.",
      ),
    top.some((x) => x.estimated) &&
      t(
        "≈ Upper estimate used for fit. Regular alerts still need stored routes.",
        "≈ Для оценки взята верхняя граница. Для обычных уведомлений нужны сохранённые маршруты.",
      ),
  ]
    .filter(Boolean)
    .join("\n\n");
  const ids = (xs: Ranked[]) => xs.map((x) => x.id);
  return {
    strongest: ids(top),
    pursue: ids(top.filter((x) => x.pursue)),
    recent: ids(recent),
    urgent: ids(urgent),
    newRisks: warnings.map((x) => ({ id: x.id, risks: x.risks })),
    next: decisionAction(top[0]),
    priorities,
    text,
  };
}
