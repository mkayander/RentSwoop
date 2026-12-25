import { rank } from "../src/ranking.ts";
import { expect, test } from "vitest";
import {
  defaultPolicy,
  evaluateListing,
  eligibilityBlockers,
  type SkipReason,
  alertFor,
  type Apartment,
  type Property,
} from "../src/index.ts";

const firstSeen = Date.parse("2026-01-02T00:00:00Z");
function listing(changes: Record<string, Property> = {}): Apartment {
  return {
    id: "test",
    url: "https://example.com/notion",
    properties: {
      Apartment: { title: [{ plain_text: "Flat" }] },
      URL: { url: "https://example.com/flat" },
      "Listing ID": { rich_text: [{ plain_text: "test:1" }] },
      "First seen": { date: { start: "2026-01-02" } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 1500 },
      Score: { number: 80 },
      Beds: { number: 2 },
      "Office car": { number: 50 },
      "Beach transit": { number: 15 },
      ...changes,
    },
  };
}

test.each([
  ["Stage", "History"],
  ["Stage", "Closed"],
  ["Check", "Conflict"],
  ["Check", "Removed"],
])("excludes %s = %s", (name, value) => {
  expect(
    alertFor(listing({ [name]: { select: { name: value } } }), firstSeen),
  ).toBeUndefined();
});

test.each([
  ["Score", 79],
  ["Score", 101],
  ["Rent", null],
  ["Parking", 301],
  ["Office car", 51],
  ["Beach transit", 31],
] as const)("rejects %s at %s", (name, value) => {
  expect(
    alertFor(listing({ [name]: { number: value } }), firstSeen),
  ).toBeUndefined();
});
test("distinguishes a lower bound from an exact price at the budget limit", () => {
  expect(alertFor(listing(), firstSeen)?.text).toContain("From €1500");
  const card = alertFor(
    listing({ Fees: { number: 100 }, Parking: { number: 200 } }),
    firstSeen,
  );
  expect(card?.text).toContain("€1800/month");
  expect(card?.text).not.toContain("From €");
});
test("rejects stale rows and unsafe links", () => {
  expect(alertFor(listing(), firstSeen + 1)).toBeUndefined();
  expect(
    alertFor(listing({ URL: { url: "javascript:void(0)" } }), firstSeen),
  ).toBeUndefined();
});
test("an early signal requires route evidence even when the rent is low", () => {
  const pending = {
    Check: { select: { name: "Pending" } },
    Score: { number: null },
  };
  expect(alertFor(listing(pending), firstSeen)?.text).toContain("unverified");
  expect(
    alertFor(
      listing({ ...pending, "Office car": { number: null } }),
      firstSeen,
    ),
  ).toBeUndefined();
});

test("pet and route requirements are configurable", () => {
  const row = listing({ Pets: { select: { name: "No" } } });
  expect(alertFor(row, firstSeen)).toBeDefined();
  expect(
    alertFor(row, firstSeen, { ...defaultPolicy, requirePets: true }),
  ).toBeUndefined();
  expect(
    alertFor(
      listing({
        "Office car": { number: null },
        "Beach transit": { number: null },
      }),
      firstSeen,
      { ...defaultPolicy, officeMinutes: null, beachMinutes: null },
    ),
  ).toBeDefined();
  expect(
    alertFor(row, firstSeen, { ...defaultPolicy, budget: 1499 }),
  ).toBeUndefined();
});
test("Russian cards preserve verified and early alert labels", () => {
  const policy = { ...defaultPolicy, language: "ru" as const };
  expect(alertFor(listing(), firstSeen, policy)?.text).toContain("от €1500");
  expect(
    alertFor(
      listing({ Check: { select: { name: "Pending" } } }),
      firstSeen,
      policy,
    )?.text,
  ).toContain("не проверено");
  expect(
    alertFor(
      listing({
        Fees: { number: 0 },
        Parking: { number: 0 },
        Pets: { select: { name: "Allowed" } },
        Score: { number: 95 },
      }),
      firstSeen,
      policy,
    )?.text,
  ).toContain("95/100");
});

const pending = { Check: { select: { name: "Pending" } } };
const skips: [SkipReason, Record<string, Property>][] = [
  ["invalid_identity", { URL: { url: "http://example.org" }, Stage: {} }],
  ["inactive", { Stage: {}, Rent: {} }],
  ["invalid_first_seen", { "First seen": {} }],
  ["too_old", { "First seen": { date: { start: "2026-01-01" } } }],
  ["invalid_rent", { Rent: { number: 0 } }],
  ["garage_conflict", { Garage: { select: { name: "Conflict" } } }],
  ["pets_forbidden", { Pets: { select: { name: "No" } } }],
  ["over_budget", { Fees: { number: 301 }, "Office car": {} }],
  ["office_missing", { "Office car": {}, "Beach transit": {} }],
  ["office_too_far", { "Office car": { number: 51 } }],
  ["beach_missing", { "Beach transit": {} }],
  ["beach_too_far", { "Beach transit": { number: 31 } }],
  ["ineligible_check", { Check: {}, Score: {} }],
  ["score_missing", { Score: {} }],
  ["score_too_low", { Score: { number: 79 } }],
  ["score_invalid", { Score: { number: 101 } }],
  ["early_over_budget", { ...pending, Rent: { number: 1651 }, Beds: {} }],
  ["beds_missing", { ...pending, Beds: {} }],
  ["too_few_beds", { ...pending, Beds: { number: 1 } }],
  ["early_beach_too_far", { ...pending, "Beach transit": { number: 16 } }],
];
test.each(skips)("returns only the first reason %s", (reason, changes) => {
  const row = listing(changes);
  const policy = { ...defaultPolicy, requirePets: true };
  expect(eligibilityBlockers(row, firstSeen, policy)[0]).toBe(reason);
  expect(evaluateListing(row, firstSeen, policy)).toEqual({
    status: "skipped",
    reason,
  });
  expect(alertFor(row, firstSeen, policy)).toBeUndefined();
});

test.each([80, 100])(
  "verified score %i allows mixed modes at the limits",
  (score) => {
    const row = listing({
      Score: { number: score },
      "Office transit": { number: 80 },
      "Beach car": { number: 50 },
      "Beach transit": { number: 30 },
      Parking: { number: 0 },
    });
    expect(evaluateListing(row, firstSeen)).toEqual({
      status: "matched",
      kind: "verified",
      cost: "partial",
      card: alertFor(row, firstSeen),
    });
  },
);

test.each([
  [-1, "matched"],
  [0, "matched"],
  [1, "skipped"],
] as const)("cutoff offset %i ms gives %s", (offset, status) => {
  expect(evaluateListing(listing(), firstSeen + offset).status).toBe(status);
});

test("pending independently enforces the early limit with regular routes disabled", () => {
  const row = listing({
    ...pending,
    Score: {},
    Rent: { number: 1650 },
    "Office car": {},
    "Beach transit": {},
    Garage: { select: { name: "Included" } },
    Fees: { number: 0 },
  });
  const policy = { ...defaultPolicy, officeMinutes: null, beachMinutes: null };
  expect(evaluateListing(row, firstSeen, policy)).toEqual({
    status: "skipped",
    reason: "early_beach_missing",
  });
  expect(
    evaluateListing(row, firstSeen, { ...policy, earlyBeachMinutes: null }),
  ).toMatchObject({ status: "matched", kind: "early", cost: "complete" });
});

const noRoutes = { "Office car": {}, "Beach transit": {} };
const diagnostics: [string, Apartment, SkipReason[]][] = [
  [
    "verified match",
    listing({ Beds: {}, "Beach transit": { number: 30 } }),
    [],
  ],
  [
    "blocked",
    listing({ ...noRoutes, Check: { select: { name: "Blocked" } }, Score: {} }),
    ["office_missing", "beach_missing", "ineligible_check"],
  ],
  [
    "incomplete verified",
    listing({ ...noRoutes, Score: {} }),
    ["office_missing", "beach_missing", "score_missing"],
  ],
  [
    "stale",
    listing({
      "First seen": { date: { start: "2026-01-01" } },
      Rent: {},
      Score: { number: 55 },
    }),
    ["too_old", "invalid_rent", "score_too_low"],
  ],
  [
    "archived",
    {
      ...listing({ Stage: {}, URL: {}, Rent: { number: 1900 } }),
      archived: true,
    },
    ["invalid_identity", "inactive", "over_budget"],
  ],
  [
    "exact pending limits",
    listing({ ...pending, Rent: { number: 1650 }, Score: {} }),
    [],
  ],
  [
    "pending missing routes",
    listing({ ...pending, ...noRoutes, Beds: {}, Score: {} }),
    ["office_missing", "beach_missing", "beds_missing", "early_beach_missing"],
  ],
  [
    "pending excessive routes",
    listing({
      ...pending,
      "Office car": { number: 51 },
      "Beach transit": { number: 31 },
      Rent: { number: 1850 },
      Beds: { number: 1 },
    }),
    [
      "over_budget",
      "office_too_far",
      "beach_too_far",
      "early_over_budget",
      "too_few_beds",
      "early_beach_too_far",
    ],
  ],
];

for (const language of ["en", "ru"] as const) {
  test.each(diagnostics)(language + " blockers for %s", (_, row, reasons) => {
    const policy = { ...defaultPolicy, language };
    expect(eligibilityBlockers(row, firstSeen, policy)).toEqual(reasons);
    const result = evaluateListing(row, firstSeen, policy);
    expect(result).toMatchObject(
      reasons.length
        ? { status: "skipped", reason: reasons[0] }
        : { status: "matched" },
    );
  });
}

test("disabled limits do not contribute blockers", () => {
  const policy = { ...defaultPolicy, officeMinutes: null, beachMinutes: null };
  const row = listing({ ...noRoutes, ...pending });
  expect(eligibilityBlockers(row, firstSeen, policy)).toEqual([
    "early_beach_missing",
  ]);
  expect(
    eligibilityBlockers(row, firstSeen, { ...policy, earlyBeachMinutes: null }),
  ).toEqual([]);
});

test("advisory text cannot override recorded minutes or supply missing routes", () => {
  const Notes = {
    rich_text: [
      { plain_text: "AI estimate: office 75–90 min, beach 5–10 min" },
    ],
  };
  expect(evaluateListing(listing({ Notes }), firstSeen)).toEqual(
    evaluateListing(listing(), firstSeen),
  );
  const pending = listing({
    Notes,
    Check: { select: { name: "Pending" } },
    "Beach transit": { number: null },
  });
  expect(eligibilityBlockers(pending, firstSeen)).toEqual([
    "beach_missing",
    "early_beach_missing",
  ]);
  expect(alertFor(pending, firstSeen)).toBeUndefined();
});

test("cent-accurate monthly totals agree for alerts and ranking at both budget limits", () => {
  const changes = {
    Rent: { number: 1500.13 },
    Fees: { number: 0.13 },
    Parking: { number: 299.74 },
  };
  const row = listing(changes);
  expect(alertFor(row, firstSeen)?.text).toContain("€1800/month");
  expect(rank([row], defaultPolicy, firstSeen)[0]).toMatchObject({
    cost: 1800,
    blockers: [],
  });
  expect(
    alertFor(listing({ ...changes, Parking: { number: 299.75 } }), firstSeen),
  ).toBeUndefined();
  const early = listing({
    ...changes,
    Parking: { number: 149.74 },
    Check: { select: { name: "Pending" } },
  });
  expect(alertFor(early, firstSeen)?.text).toContain("€1650/month");
});

test("negative charges and travel times cannot create eligibility or lower the monthly floor", () => {
  for (const field of [
    "Fees",
    "Parking",
    "Office car",
    "Beach transit",
    "Useful",
    "Beds",
  ]) {
    const row = listing({ [field]: { number: -1 } });
    expect(evaluateListing(row, firstSeen)).toEqual({
      status: "skipped",
      reason: "invalid_number",
    });
    expect(rank([row], defaultPolicy, firstSeen)[0].blockers).toContain(
      "invalid_number",
    );
  }
  expect(
    evaluateListing(
      listing({ URL: { url: "https://user:pass@example.test/rental" } }),
      firstSeen,
    ),
  ).toEqual({ status: "skipped", reason: "invalid_identity" });
});
