import type { Apartment, SearchPolicy } from "./index.ts";
import type { Review } from "./evidence.ts";
import {
  cardLabels,
  questions,
  rank,
  shortlist,
  type Ranked,
} from "./ranking.ts";

const limits = ["budget", "officeMinutes", "beachMinutes"] as const;
type Limit = (typeof limits)[number];
const tier = (x: Ranked): "visit" | "pursue" | "verify" | "skip" =>
  x.action === "contact"
    ? "visit"
    : x.pursue
      ? "pursue"
      : x.action === "verify"
        ? "verify"
        : "skip";
const identity = (x: Ranked) =>
  JSON.stringify([x.row.id.replaceAll("-", "").toLowerCase(), x.id]);

// A binding ceiling can be computed without assuming anything about missing
// fees. An incomplete price only establishes the minimum for the known part.
function constraints(x: Ranked, policy: SearchPolicy) {
  return limits.flatMap((key) => {
    const limit = policy[key];
    const required =
      key === "budget" ? x.cost : key === "officeMinutes" ? x.office : x.beach;
    if (limit === null || required === null || required <= limit) return [];
    const minimum = key === "budget" ? required : Math.ceil(required);
    return [
      {
        key,
        minimum,
        delta: Math.round((minimum - limit) * 100) / 100,
        lowerBound: key === "budget" && x.partial,
        estimated:
          key !== "budget" &&
          !!x.estimates[key === "officeMinutes" ? "office" : "beach"],
      },
    ];
  });
}

function formatLimit(key: Limit, value: number, ru: boolean) {
  if (key === "budget") return (ru ? "Бюджет" : "Budget") + " €" + value;
  return (
    (key === "officeMinutes"
      ? ru
        ? "Офис"
        : "Office"
      : ru
        ? "Пляж"
        : "Beach") +
    " " +
    value +
    (ru ? " мин" : " min")
  );
}

export function scenarioOptions(policy: SearchPolicy) {
  return limits.flatMap((key) => {
    const current = policy[key];
    if (current === null) return [];
    const value =
      key === "budget"
        ? Math.round((current + 200) * 100) / 100
        : Math.ceil(current + 10);
    if (value > (key === "budget" ? 100000 : 360)) return [];
    return [
      {
        key,
        value,
        label: formatLimit(key, value, policy.language === "ru"),
        policy: { ...policy, [key]: value },
      },
    ];
  });
}

export function compareScenario(
  rows: Apartment[],
  baseline: SearchPolicy,
  proposed: SearchPolicy,
  now: number,
  rating = "Rating",
  reviews?: ReadonlyMap<string, Review>,
  filter: (xs: Ranked[]) => Ranked[] = (xs) => xs,
) {
  const snapshot = rank(rows, baseline, now, rating, reviews);
  // A hypothetical change can add rated homes to eligibility. Freeze the
  // learned adjustments from the real cohort throughout the comparison.
  const feedback = new Map(snapshot.map((x) => [x.row, x.learned]));
  const ranked = rank(rows, proposed, now, rating, reviews, feedback);
  const old = filter(snapshot),
    current = filter(ranked);
  const before = shortlist(old),
    after = shortlist(current);
  const positions = (list: Ranked[]) =>
    new Map(list.map((x, i) => [identity(x), i + 1]));
  const initial = positions(before),
    final = positions(after);
  const baselineById = new Map(old.map((x) => [identity(x), x]));
  const changed = limits.filter((k) => baseline[k] !== proposed[k]);
  const cards = cardLabels(proposed.language);
  const changes = current.flatMap((x) => {
    const id = identity(x),
      prev = baselineById.get(id);
    if (
      !prev ||
      x.blockers.includes("duplicate") ||
      prev.blockers.includes("duplicate")
    )
      return [];
    const from = tier(prev),
      to = tier(x);
    if (
      from === "skip" &&
      to === "skip" &&
      (x.action === "pass" ||
        x.blockers.some(
          (k) =>
            !["over_budget", "office_too_far", "beach_too_far"].includes(k),
        ))
    )
      return [];
    const beforeRank = initial.get(id) ?? null,
      rankNow = final.get(id) ?? null;
    const required = constraints(prev, baseline),
      remaining = constraints(x, proposed);
    if (
      from === "skip" &&
      to === "skip" &&
      !required.some((r) => changed.includes(r.key))
    )
      return [];
    const gained = !prev.pursue && x.pursue,
      lost = prev.pursue && !x.pursue;
    const visitGained = from !== "visit" && to === "visit",
      visitLost = from === "visit" && to !== "visit";
    const direction =
      gained || visitGained ? "gain" : lost || visitLost ? "loss" : "unchanged";
    if (
      from === to &&
      prev.score === x.score &&
      beforeRank === rankNow &&
      !required.some((r) => changed.includes(r.key)) &&
      !remaining.some((r) => changed.includes(r.key))
    )
      return [];
    // With feedback fixed, Fit and eligibility are monotonic as a single
    // ceiling is raised. Find the first attainable visit tier, including
    // cases where the hard constraint alone is insufficient to reach Fit 75.
    let visitMinimum;
    if (
      visitGained &&
      changed.length === 1 &&
      !!proposed.workspaceException === !!baseline.workspaceException
    ) {
      const key = changed[0],
        start = baseline[key],
        end = proposed[key],
        scale = key === "budget" ? 100 : 1;
      if (
        start !== null &&
        end !== null &&
        end > start &&
        Number.isSafeInteger(Math.round(end * scale))
      ) {
        let low = Math.round(start * scale),
          high = Math.round(end * scale);
        while (low < high) {
          const mid = low + Math.floor((high - low) / 2);
          const [probe] = rank(
            [x.row],
            { ...baseline, [key]: mid / scale },
            now,
            rating,
            reviews,
            feedback,
          );
          if (probe.action === "contact") high = mid;
          else low = mid + 1;
        }
        if (high / scale <= end) visitMinimum = { key, minimum: high / scale };
      }
    }
    return [
      {
        id: x.id,
        title: cards.title(x),
        from,
        to,
        gained,
        lost,
        visitGained,
        visitLost,
        direction,
        beforeRank,
        rank: rankNow,
        previousFit: prev.score,
        fit: x.score,
        required,
        remaining,
        visitMinimum,
        multipleLimits: required.length > 1,
        blockers: [
          ...new Set([
            ...x.blockers,
            ...x.gaps,
            ...questions(x),
            ...(x.review?.malformed ? ["malformed_review"] : []),
          ]),
        ],
        cost: x.cost,
        lowerBound: x.partial,
        next: cards.next(x),
      },
    ];
  });
  const gained = changes.filter((x) => x.gained).length,
    lost = changes.filter((x) => x.lost).length;
  const visitGained = changes.filter((x) => x.visitGained).length,
    visitLost = changes.filter((x) => x.visitLost).length;
  return {
    ranked,
    baselineEligible: before.length,
    summary: {
      gained,
      lost,
      visitGained,
      visitLost,
      benefit: !!(gained || visitGained),
      fitOnly: changes.filter((x) => x.from === x.to && x.fit !== x.previousFit)
        .length,
      reordered: changes.filter(
        (x) =>
          x.beforeRank !== null && x.rank !== null && x.beforeRank !== x.rank,
      ).length,
    },
    details: {
      entered: after.filter((x) => !initial.has(identity(x))).map((x) => x.id),
      left: before.filter((x) => !final.has(identity(x))).map((x) => x.id),
      previousTop: before.slice(0, 3).map((x) => x.id),
      changes,
    },
  };
}

export function renderScenario(
  result: ReturnType<typeof compareScenario>,
  language: SearchPolicy["language"],
) {
  const ru = language === "ru",
    t = (en: string, ruText: string) => (ru ? ruText : en);
  const {
    summary: s,
    details: { changes },
  } = result;
  const display = changes
    .filter(
      (x) =>
        x.direction !== "unchanged" || x.from !== x.to || x.required.length > 0,
    )
    .sort(
      (a, b) =>
        Number(b.direction === "gain") - Number(a.direction === "gain") ||
        Number(b.direction === "loss") - Number(a.direction === "loss"),
    );
  const tiers = {
    visit: t("visit", "просмотр"),
    pursue: t("pursue", "рассмотреть"),
    verify: t("check", "проверить"),
    skip: t("skip", "пропустить"),
  };
  return [
    !s.benefit &&
      t(
        "No new homes worth pursuing or visiting.",
        "Новых вариантов для рассмотрения или просмотра нет.",
      ),
    t("Worth pursuing", "Стоит рассмотреть") +
      " +" +
      s.gained +
      " / −" +
      s.lost +
      " · " +
      t("Visits", "Просмотры") +
      " +" +
      s.visitGained +
      " / −" +
      s.visitLost,
    s.fitOnly > 0 &&
      t(
        "Fit changed without a tier change · ",
        "Баллы изменились без смены решения · ",
      ) + s.fitOnly,
    ...display.slice(0, 3).map((x) => {
      const binding = x.direction === "loss" ? x.remaining : x.required;
      return [
        "\n" + x.title + " · " + tiers[x.from] + " → " + tiers[x.to],
        "€" +
          x.cost +
          (x.lowerBound ? t("+ · total unknown", "+ · итог неизвестен") : ""),
        binding.length > 0 &&
          t("Needs at least ", "Нужно не менее ") +
            binding
              .map(
                (r) =>
                  formatLimit(r.key, r.minimum, ru) +
                  (r.lowerBound
                    ? "+"
                    : r.estimated
                      ? t(" est.", " оценка")
                      : ""),
              )
              .join(" + "),
        x.visitMinimum &&
          t("Visit threshold · ", "Порог просмотра · ") +
            formatLimit(x.visitMinimum.key, x.visitMinimum.minimum, ru),
        "👉 " + x.next,
      ]
        .filter(Boolean)
        .join("\n");
    }),
  ]
    .filter(Boolean)
    .join("\n");
}
