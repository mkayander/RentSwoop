import { expect, test } from "vitest";
import {
  defaultPolicy,
  eligibilityBlockers,
  evaluateListing,
  type Apartment,
  type Property,
  type SkipReason,
} from "../src/index.ts";
import { nextAction, type RecoveryAction } from "../src/recovery.ts";

const since = Date.parse("2026-01-02");
function listing(changes: Record<string, Property>): Apartment {
  return {
    id: "test",
    url: "https://example.com/page",
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.com/flat" },
      "Listing ID": { rich_text: [{ plain_text: "example:42" }] },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Pending" } },
      "First seen": { date: { start: "2026-01-02" } },
      Rent: { number: 1500 },
      Beds: { number: 2 },
      ...changes,
    },
  };
}
const blocked = { Check: { select: { name: "Blocked" } } };
const verified = { Check: { select: { name: "Verified" } } };
const routes = {
  "Office car": { number: 50 },
  "Beach transit": { number: 15 },
};
const cases: [RecoveryAction, Record<string, Property>, SkipReason[]][] = [
  [
    "evidence_conflict",
    { Check: { select: { name: "Conflict" } } },
    ["office_missing", "beach_missing", "ineligible_check"],
  ],
  [
    "source_review",
    blocked,
    ["office_missing", "beach_missing", "ineligible_check"],
  ],
  [
    "source_review",
    { ...blocked, Rent: { number: 1801 } },
    ["over_budget", "office_missing", "beach_missing", "ineligible_check"],
  ],
  [
    "evidence_conflict",
    { ...blocked, URL: { url: "http://example.com" } },
    ["invalid_identity", "office_missing", "beach_missing", "ineligible_check"],
  ],
  [
    "evidence_conflict",
    { ...blocked, ...routes, Garage: { select: { name: "Conflict" } } },
    ["garage_conflict", "ineligible_check"],
  ],
  [
    "evidence_conflict",
    { ...verified, Score: { number: 101 }, ...routes },
    ["score_invalid"],
  ],
  [
    "policy_miss",
    { Rent: { number: 1651 }, Beds: {} },
    [
      "office_missing",
      "beach_missing",
      "early_over_budget",
      "beds_missing",
      "early_beach_missing",
    ],
  ],
  [
    "policy_miss",
    { ...verified, Score: { number: 79 } },
    ["office_missing", "beach_missing", "score_too_low"],
  ],
  ["policy_miss", { Beds: { number: 1 }, ...routes }, ["too_few_beds"]],
  [
    "missing_input",
    { Beds: {} },
    ["office_missing", "beach_missing", "beds_missing", "early_beach_missing"],
  ],
  [
    "missing_input",
    verified,
    ["office_missing", "beach_missing", "score_missing"],
  ],
  [
    "missing_input",
    { Rent: {}, "Office car": { number: 51 } },
    ["invalid_rent", "office_too_far", "beach_missing", "early_beach_missing"],
  ],
  [
    "route_limit",
    { "Office car": { number: 51 } },
    ["office_too_far", "beach_missing", "early_beach_missing"],
  ],
  [
    "route_limit",
    { "Beach transit": { number: 16 } },
    ["office_missing", "early_beach_too_far"],
  ],
  [
    "route_limit",
    { "Beach transit": { number: 31 } },
    ["office_missing", "beach_too_far", "early_beach_too_far"],
  ],
  [
    "routes_needed",
    {},
    ["office_missing", "beach_missing", "early_beach_missing"],
  ],
  ["eligible", routes, []],
];
test.each(cases)("%s takes priority for %j", (action, changes, reasons) => {
  const row = listing(changes);
  const before = evaluateListing(row, since);
  expect(nextAction(row, since)).toBe(action);
  expect(eligibilityBlockers(row, since)).toEqual(reasons);
  expect(evaluateListing(row, since)).toEqual(before);
  expect(before).toMatchObject(
    reasons.length
      ? { status: "skipped", reason: reasons[0] }
      : { status: "matched", cost: "partial" },
  );
});
test("regular and early beach checks can be disabled independently", () => {
  const row = listing({});
  const policy = { ...defaultPolicy, officeMinutes: null, beachMinutes: null };
  expect(nextAction(row, since, policy)).toBe("routes_needed");
  expect(nextAction(row, since, { ...policy, earlyBeachMinutes: null })).toBe(
    "eligible",
  );
  expect(
    nextAction(row, since, {
      ...policy,
      beachMinutes: 30,
      earlyBeachMinutes: null,
    }),
  ).toBe("routes_needed");
});
