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

// Only isolated attribution errors are candidates for a correction. Unresolved
// conflicts from earlier reviews still need manual reconciliation.
export function repairable(pick: Ranked) {
  return (
    (pick.review?.rejection === "source" ||
      pick.review?.rejection === "terms") &&
    !pick.review.prior?.includes("conflict") &&
    !pick.review.explicitConflict &&
    pick.review.reviewState === "Done" &&
    pick.risks.every((k) =>
      ["availability", "lease_unknown", "conflict"].includes(k),
    )
  );
}

/** Index the full inventory once, including rows excluded by Fit. A
 * duplicate page or Listing ID invalidates both sides of the collision. */
export function reviewLookup(
  rows: readonly Apartment[],
  picks: readonly Ranked[],
  since: number,
  now: number,
) {
  const pages = new Map<string, Apartment | null>();
  const listings = new Map<string, Apartment | null>();
  const chosen = new Map(picks.map((x) => [x.row, x]));
  for (const row of rows) {
    if (!active(row)) continue;
    const { page, listing } = pair(row);
    pages.set(page, pages.has(page) ? null : row);
    listings.set(listing, listings.has(listing) ? null : row);
  }
  return (target: { page: string } | { listing: string }) => {
    const row =
      "page" in target ? pages.get(target.page) : listings.get(target.listing);
    if (!row) return;
    const { page, listing } = pair(row);
    if (
      !/^[a-f0-9]{32}$/.test(page) ||
      !listing ||
      listing.length > 2000 ||
      pages.get(page) !== row ||
      listings.get(listing) !== row
    )
      return;
    const check = row.properties.Check?.select?.name;
    if (check === "Pending" || check === "Blocked") return { page, listing };
    if (check !== "Verified" || verifiedWindow(row, since, now) !== "current")
      return;
    const pick = chosen.get(row);
    if (
      !pick ||
      (pick.risks.some((k) => ["duplicate", "sale", "conflict"].includes(k)) &&
        !repairable(pick))
    )
      return;
    if (
      !pick.available ||
      !pick.residential ||
      pick.estimated ||
      pick.gaps.length ||
      pick.risks.length ||
      (pick.review && !freshReview(pick.review, now))
    )
      return { page, listing };
  };
}

/** Pending and Blocked remain individually reviewable regardless of age or ranking. */
export function singleReview(
  rows: readonly Apartment[],
  target: { page: string } | { listing: string },
  picks: readonly Ranked[],
  since: number,
  now: number,
) {
  return reviewLookup(rows, picks, since, now)(target);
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
