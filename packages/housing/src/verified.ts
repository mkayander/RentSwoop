import { freshReview } from "./evidence.ts";
import {
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
  type SkipReason,
} from "./index.ts";
import type { Ranked } from "./ranking.ts";
import { nextAction } from "./recovery.ts";

const day = 86_400_000;

export function verifiedWindow(row: Apartment, since: number, now: number) {
  const date = row.properties["First seen"]?.date?.start;
  if (!date) return "missing";
  const first = Date.parse(date);
  const calendar = date.slice(0, 10);
  if (
    !Number.isFinite(first) ||
    !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(date) ||
    !Number.isFinite(Date.parse(calendar)) ||
    new Date(calendar).toISOString().slice(0, 10) !== calendar
  )
    return "invalid";
  if (first > now) return "future";
  if (first < now - 7 * day) return "expired";
  if (first < since) return "beforeSetup";
  return "current";
}

function active(row: Apartment) {
  return (
    !row.archived &&
    !row.in_trash &&
    ["New", "Review", "Shortlist"].includes(
      row.properties.Stage?.select?.name ?? "",
    )
  );
}
function pair(row: Apartment) {
  return {
    page: row.id.replaceAll("-", "").toLowerCase(),
    listing:
      row.properties["Listing ID"]?.rich_text
        ?.map((t) => t.plain_text)
        .join("")
        .trim() ?? "",
  };
}

/** Resolve from the full, freshly read inventory. Pending and Blocked remain
 * individually reviewable regardless of age or ranking. */
export function singleReview(
  rows: readonly Apartment[],
  target: { page: string } | { listing: string },
  picks: readonly Ranked[],
  since: number,
  now: number,
) {
  const candidates = rows.filter(active).map((row) => ({ row, ...pair(row) }));
  const result = candidates.find((x) =>
    "page" in target ? x.page === target.page : x.listing === target.listing,
  );
  if (!result) return;
  const { row, page, listing } = result;
  if (
    !/^[a-f0-9]{32}$/.test(page) ||
    !listing ||
    listing.length > 2000 ||
    candidates.some(
      (x) => x !== result && (x.page === page || x.listing === listing),
    )
  )
    return;
  const check = row.properties.Check?.select?.name;
  if (check === "Pending" || check === "Blocked") return { page, listing };
  if (check !== "Verified" || verifiedWindow(row, since, now) !== "current")
    return;
  const pick = picks.find((x) => x.row === row);
  if (
    !pick ||
    pick.risks.some((k) => ["duplicate", "sale", "conflict"].includes(k))
  )
    return;
  if (
    pick.estimated ||
    pick.gaps.length ||
    pick.risks.length ||
    (pick.review && !freshReview(pick.review, now))
  )
    return { page, listing };
}

function primary(row: Apartment, blockers: SkipReason[]) {
  if (!blockers.length) return "match";
  return blockers.every(
    (k) =>
      k === "score_missing" ||
      k === "office_missing" ||
      k === "beach_missing" ||
      (k === "invalid_rent" && row.properties.Rent?.number == null),
  )
    ? "missing"
    : "failed";
}

/** Pick membership only annotates the matcher result. Neither provisional
 * evidence nor delivery history participates in regular eligibility. */
export function verifiedReport(
  rows: readonly Apartment[],
  picks: readonly Ranked[],
  policy: SearchPolicy,
  now: number,
  cutoff?: number,
) {
  const since = cutoff ?? now - 7 * day;
  if (!Number.isFinite(since)) throw Error("Invalid alert window");
  const excluded = {
    missing: 0,
    invalid: 0,
    future: 0,
    expired: 0,
    beforeSetup: 0,
  };
  const outcomes = { match: 0, missing: 0, failed: 0 };
  const reasons: Partial<Record<SkipReason, number>> = {};
  const picked = new Map(picks.map((x) => [x.row, x]));
  const details = [];
  let picksWithoutMatch = 0;
  for (const row of rows) {
    if (!active(row) || row.properties.Check?.select?.name !== "Verified")
      continue;
    const window = verifiedWindow(row, since, now);
    if (window !== "current") {
      excluded[window]++;
      continue;
    }
    const blockers = eligibilityBlockers(row, since, policy);
    const outcome = primary(row, blockers);
    outcomes[outcome]++;
    for (const reason of blockers) reasons[reason] = (reasons[reason] ?? 0) + 1;
    const pick = picked.has(row);
    if (pick && blockers.length) picksWithoutMatch++;
    details.push({
      ...pair(row),
      outcome,
      blockers,
      pick,
      pursueWithEstimates: !!(
        picked.get(row)?.pursue && picked.get(row)?.estimated
      ),
      next: nextAction(row, since, policy),
    } as const);
  }
  return {
    summary: {
      observedAt: new Date(now).toISOString(),
      since: new Date(since).toISOString(),
      setupKnown: cutoff !== undefined,
      current: details.length,
      outcomes,
      reasons,
      excluded,
      picksWithoutMatch,
      deliveryChecked: false,
    },
    details,
  };
}

export type VerifiedReport = ReturnType<typeof verifiedReport>;
export {
  availabilityCard,
  validOpening,
  type Opening,
} from "./availability.ts";
