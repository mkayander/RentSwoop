import {
  defaultPolicy,
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
  type SkipReason,
} from "./index.ts";

/** Highest priority first. Ties within a group yield the same action. */
export const recoveryActions = [
  "evidence_conflict",
  "source_review",
  "policy_miss",
  "missing_input",
  "route_limit",
  "routes_needed",
  "eligible",
] as const;
export type RecoveryAction = (typeof recoveryActions)[number];

const actionFor: Record<SkipReason, Exclude<RecoveryAction, "eligible">> = {
  invalid_identity: "evidence_conflict",
  invalid_number: "evidence_conflict",
  garage_conflict: "evidence_conflict",
  score_invalid: "evidence_conflict",
  ineligible_check: "source_review",
  pets_forbidden: "policy_miss",
  over_budget: "policy_miss",
  early_over_budget: "policy_miss",
  too_few_beds: "policy_miss",
  score_too_low: "policy_miss",
  invalid_rent: "missing_input",
  score_missing: "missing_input",
  beds_missing: "missing_input",
  office_too_far: "route_limit",
  beach_too_far: "route_limit",
  early_beach_too_far: "route_limit",
  office_missing: "routes_needed",
  beach_missing: "routes_needed",
  early_beach_missing: "routes_needed",
  // Defensive fallback for callers that omitted the active cohort filter.
  inactive: "source_review",
  invalid_first_seen: "source_review",
  too_old: "source_review",
};

/**
 * Classify an already active row. This is a review priority, never an update
 * to the listing or a new eligibility rule. Keep eligibilityBlockers for the
 * complete ordered explanation and evaluateListing for the primary reason.
 *
 * Blocked plus missing routes or excess rent needs source review first,
 * unless an unsafe identity or conflicting evidence needs correction.
 * A known policy miss outranks incomplete non-route evidence. Missing beds
 * on Pending or a missing Verified score precede route work. A known long
 * commute outranks missing modes elsewhere. Only missing routes (including
 * overlapping Pending beach checks) yield routes_needed. Unknown optional
 * costs and photos stay separate caveats, including on eligible cards.
 */
export function nextAction(
  row: Apartment,
  since: number,
  policy: SearchPolicy = defaultPolicy,
): RecoveryAction {
  const blockers = eligibilityBlockers(row, since, policy);
  // The matcher groups Blocked and Conflict under ineligible_check.
  if (row.properties.Check?.select?.name === "Conflict")
    return "evidence_conflict";
  return (
    recoveryActions.find((action) =>
      blockers.some((reason) => actionFor[reason] === action),
    ) ?? "eligible"
  );
}
