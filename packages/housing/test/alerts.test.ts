import { expect, test } from "vitest";
import { alertFor, type Apartment, type Property } from "../src/index.ts";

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
  ["Pets", "No"],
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
  expect(alertFor(listing(), firstSeen)?.text).toContain("от €1500");
  const card = alertFor(
    listing({ Fees: { number: 100 }, Parking: { number: 200 } }),
    firstSeen,
  );
  expect(card?.text).toContain("€1800/мес.");
  expect(card?.text).not.toContain("от €");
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
  expect(alertFor(listing(pending), firstSeen)?.text).toContain("не проверено");
  expect(
    alertFor(
      listing({ ...pending, "Office car": { number: null } }),
      firstSeen,
    ),
  ).toBeUndefined();
});
