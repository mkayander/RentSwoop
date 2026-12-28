import type { SearchPolicy } from "./index.ts";
import { listingOrigin } from "./location.ts";
import type { housingFacts } from "./layout.ts";
import { labels, questions, shortlist, type Ranked } from "./ranking.ts";
import { repairable, reviewLookup, verifiedWindow } from "./verified.ts";

const day = 86_400_000;
const trips = ["office", "beach"] as const;
type Trip = (typeof trips)[number];
type Precision = ReturnType<typeof housingFacts>["precision"];
type EstimateRequest = {
  precision: Precision;
  destinations: Trip[];
  abstain: Trip[];
};

function origin(row: Ranked["row"], now: number) {
  const o = listingOrigin(row, now);
  const precision: Precision =
    o.reason === "conflict"
      ? "conflicting"
      : o.precision === "neighborhood" || o.precision === "district"
        ? "area"
        : o.precision;
  return { precision, area: o.precision !== "unknown" };
}
// Neither addresses, raw evidence nor policy limits belong in the plan.
export function estimateRequest(
  x: Ranked,
  policy: SearchPolicy,
  now: number,
  missingDestinations: readonly string[] = [],
): EstimateRequest {
  const { precision, area } = origin(x.row, now);
  const missing = trips.filter(
    (k) =>
      policy[k === "office" ? "officeMinutes" : "beachMinutes"] !== null &&
      x[k] === null,
  );
  return {
    precision,
    destinations: area
      ? missing.filter((k) => !missingDestinations.includes(k))
      : [],
    abstain: area
      ? missing.filter((k) => missingDestinations.includes(k))
      : missing,
  };
}

/** Count explicit trips and range coverage separately, without treating
 * the high end of a range as a measurement. */
export function tripCoverage(
  ranked: Ranked[],
  policy: SearchPolicy,
  now: number,
) {
  function count(trip: Trip) {
    const status = {
      stored: 0,
      estimated: 0,
      overLimit: 0,
      missing: 0,
      conflictingOrigin: 0,
      unknownOrigin: 0,
    };
    const limit = policy[trip === "office" ? "officeMinutes" : "beachMinutes"];
    if (limit === null) return null;
    for (const x of ranked) {
      const minutes = x[trip];
      if (minutes === null) {
        const { precision } = origin(x.row, now);
        if (precision === "conflicting") status.conflictingOrigin++;
        else if (precision === "unknown") status.unknownOrigin++;
        else status.missing++;
      } else if (minutes > limit) status.overLimit++;
      else if (x.estimates[trip]) status.estimated++;
      else status.stored++;
    }
    return status;
  }
  return { office: count("office"), beach: count("beach") };
}

export type ReviewHold = "manual" | "restricted" | "unsafe" | "delayed";
type Inputs = {
  missingDestinations?: readonly string[];
  now: number;
  since: number;
  complete: boolean;
  busy?: ReadonlySet<string>;
  busyListings?: ReadonlySet<string>;
  providerStops?: ReadonlySet<string>;
  holds?: ReadonlyMap<string, ReviewHold>;
};
type Priority = {
  page: string;
  listing: string;
  missing: string[];
  change: "pursuit" | "terms" | "repair";
  deadline: number;
  due: "terms" | "shortlist";
  score: number;
  estimates: EstimateRequest;
};

function exclusion(x: Ranked, page: string, inputs: Inputs) {
  const { now, since, busy, busyListings, providerStops, holds } = inputs;
  const hold = holds?.get(page + "/" + x.id);
  if (hold) return hold;
  if (busy?.has(page) || busyListings?.has(x.id)) return "open";
  if (verifiedWindow(x.row, since, now) !== "current") return "outsideWindow";
  if (x.risks.some((k) => ["safety", "unavailable"].includes(k)))
    return "unsafe";
  if (
    x.check === "Blocked" ||
    providerStops?.has(page) ||
    x.review?.reviewState === "Blocked" ||
    /access (?:denied|restricted)|captcha|\b(?:401|403|429)\b|acceso denegado|доступ (?:закрыт|ограничен|запрещ[её]н)/i.test(
      x.review?.body ?? "",
    )
  )
    return "restricted";
  if (
    x.check === "Conflict" ||
    x.review?.reviewState === "Manual" ||
    x.blockers.includes("duplicate") ||
    (x.conflict && !repairable(x))
  )
    return "manual";
  if (x.action === "exclude" || x.action === "pass") return "failed";
  if (x.action === "contact") return "complete";
}

export function verificationPlan(
  ranked: Ranked[],
  policy: SearchPolicy,
  inputs: Inputs,
) {
  const { now, since } = inputs;
  const reasons = {
    open: 0,
    delayed: 0,
    unsafe: 0,
    restricted: 0,
    outsideWindow: 0,
    manual: 0,
    failed: 0,
    complete: 0,
  };
  const items: Priority[] = [];
  if (inputs.complete && Number.isFinite(since)) {
    const rows = ranked.map((x) => x.row);
    const lookup = reviewLookup(rows, shortlist(ranked), since, now);
    for (const x of ranked) {
      const page = x.row.id.replaceAll("-", "").toLowerCase();
      const reason = exclusion(x, page, inputs);
      if (reason) {
        reasons[reason]++;
        continue;
      }
      const pair = lookup({ page });
      if (!pair) {
        reasons.manual++;
        continue;
      }
      const repair = repairable(x);
      const missing = [
        ...new Set([
          ...(repair ? ["attribution"] : []),
          ...x.gaps.filter((k) => !["cost", "verification"].includes(k)),
          ...questions(x).filter((k) => k !== "conflict"),
        ]),
      ];
      if (!missing.length) {
        reasons.complete++;
        continue;
      }
      const expiry = x.first + 7 * day;
      const terms =
        x.review?.original && x.review.at + day > now
          ? x.review.at + day
          : Infinity;
      items.push({
        ...pair,
        missing,
        score: x.score,
        change: repair ? "repair" : x.pursue ? "terms" : "pursuit",
        deadline: Math.min(expiry, terms),
        due: terms < expiry ? "terms" : "shortlist",
        estimates: estimateRequest(x, policy, now, inputs.missingDestinations),
      });
    }
  }
  // An expiring opportunity comes first, then the smallest actionable
  // bundle. Score always comes from the current, unchanged ranking.
  items.sort(
    (a, b) =>
      Number(b.deadline <= now + day) - Number(a.deadline <= now + day) ||
      Number(!!a.estimates.abstain.length) -
        Number(!!b.estimates.abstain.length) ||
      a.missing.length - b.missing.length ||
      b.score - a.score ||
      a.deadline - b.deadline ||
      a.page.localeCompare(b.page, "en"),
  );
  return {
    complete: inputs.complete && Number.isFinite(since),
    reasons,
    items,
    priorities: items.slice(0, 3),
  };
}

export function priorityText(
  plan: ReturnType<typeof verificationPlan>,
  language: SearchPolicy["language"],
) {
  const t = (en: string, ru: string) => (language === "ru" ? ru : en);
  if (!plan.complete)
    return t(
      "Incomplete inventory or review queue. Refresh before requesting checks.",
      "Неполные данные об объектах или очереди. Обновите перед запросом.",
    );
  const names: Record<string, string> = {
    ...labels(language),
    attribution: t("primary source", "первоисточник"),
  };
  const changes = {
    pursuit: t("Could be worth pursuing", "Возможно, стоит рассмотреть"),
    terms: t("Confirm before a visit", "Уточнить до просмотра"),
    repair: t("Resolve disputed evidence", "Устранить противоречия"),
  };
  return [
    t("🔎 Priority checks", "🔎 Приоритетные проверки"),
    ...plan.priorities.map(
      ({ listing, score, change, missing, deadline, due, estimates }, i) =>
        [
          "#" +
            (i + 1) +
            " · " +
            listing.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 100) +
            " · " +
            score +
            "/100",
          changes[change] + " · " + missing.map((k) => names[k]).join(", "),
          estimates.abstain.length
            ? t(
                "Confirm the neighborhood before estimating trips.",
                "Для оценки пути нужен подтверждённый район.",
              )
            : "",
          (due === "terms"
            ? t("Refresh terms by ", "Перепроверить условия до ")
            : t("Shortlist until ", "В подборке до ")) +
            new Date(deadline).toISOString().slice(0, 16).replace("T", " ") +
            " UTC",
        ]
          .filter(Boolean)
          .join("\n"),
    ),
    plan.priorities.length
      ? ""
      : t("No actionable checks.", "Сейчас нет подходящих проверок."),
    t("Manual / restricted / open", "Вручную / нет доступа / в очереди") +
      " · " +
      [plan.reasons.manual, plan.reasons.restricted, plan.reasons.open].join(
        " / ",
      ),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// The private reviewer uses its own brief. Never interpolate user-supplied
// locations, URLs or review prose into this guidance.
export function reviewerBrief(item: Priority | undefined) {
  if (!item)
    return "Manual check only. Eligibility or evidence changed. Do not retry access.";
  const { estimates, missing } = item;
  return [
    "Priority checks · " +
      missing.join(", ") +
      ". Revalidate the exact identity and current facts.",
    item.change === "repair"
      ? "Reconcile primary source and rent. Omit unsupported original terms and retain unresolved warnings."
      : "",
    estimates.destinations.length
      ? "Estimate only missing " +
        estimates.destinations.join(" and ") +
        " trips from the supported " +
        estimates.precision +
        " origin. Use the private brief for destination, mode and time window. Give separate approximate RS2 ranges if defensible."
      : "",
    estimates.abstain.length &&
    !["unknown", "conflicting"].includes(estimates.precision)
      ? "Missing destination. Abstain until the private brief is complete."
      : estimates.abstain.length
        ? "First confirm the neighborhood for " +
          estimates.abstain.join(" and ") +
          ". A city alone or conflicting origins cannot support an estimate. With confirmed origin, use the private brief for destination, mode and time window."
        : "",
    "Omit uncertain trips and unknown destinations. Never copy another unit's times, disclose private locations, or reopen a denied source.",
  ]
    .filter(Boolean)
    .join(" ");
}
export { decisionGaps } from "./decision-gaps.ts";
