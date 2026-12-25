import { expect, test } from "vitest";
import { alertFor, defaultPolicy, type Apartment } from "../src/index.ts";
import { rank } from "../src/ranking.ts";
import { type GarageQuote, parkingScenario } from "../src/parking.ts";

const observed = "2026-03-07T10:00:00.000Z";
const now = Date.parse(observed);
const quote: GarageQuote = {
  source: "https://example.test/garage/14",
  observed,
  monthly: 100,
  tax: "extra",
  taxPercent: 21,
  available: true,
  access: "full",
  overnightRequired: true,
  vehicleFits: true,
  deposit: 200,
  brokerage: 75,
};
const row: Apartment = {
  id: "a".repeat(32),
  url: "https://example.test/1",
  properties: {
    Apartment: { title: [{ plain_text: "Example" }] },
    URL: { url: "https://example.test/1" },
    "Listing ID": { rich_text: [{ plain_text: "demo:1" }] },
    "First seen": { date: { start: observed } },
    Stage: { select: { name: "New" } },
    Check: { select: { name: "Verified" } },
    Beds: { number: 3 },
    Rent: { number: 1500 },
    "Office transit": { number: 20 },
    "Beach car": { number: 15 },
    Garage: { select: { name: "Unknown" } },
    Fees: { number: null },
    Parking: { number: null },
    Score: { number: 87 },
  },
};
const [x] = rank([row], defaultPolicy, now);
const apply = (patch: Partial<GarageQuote>) =>
  parkingScenario(x, 1800, now, { ...quote, ...patch });
test("rental, VAT, one-off and refundable amounts stay separate and leave ranking and alerts intact", () => {
  const before = structuredClone(x);
  const alert = alertFor(row, now - 1);
  expect(alert).toBeDefined();
  const baseline = parkingScenario(x, 1800, now);
  expect(apply({})).toMatchObject({
    currency: "EUR",
    parking: "unknown",
    known: 1500,
    lowerBound: true,
    monthly: { rent: 1500, parking: null, fees: null, remaining: 300 },
    separate: { ...quote, quotedTotal: 121 },
    scenario: {
      total: 1621,
      remaining: 179,
      conditional: false,
      lowerBound: true,
    },
  });
  expect(apply({ monthly: 100.5 })).toMatchObject({
    scenario: { total: 1621.61 },
  });
  expect(
    apply({ monthly: 300, tax: "included", taxPercent: undefined }),
  ).toMatchObject({ scenario: { total: 1800, remaining: 0 } });
  expect(apply({ monthly: 400 })).toMatchObject({
    scenario: { remaining: -184 },
  });
  expect(parkingScenario(x, 1800, now)).toEqual(baseline);
  expect(rank([row], defaultPolicy, now)[0]).toEqual(before);
  expect(x).toEqual(before);
  expect(alertFor(row, now - 1)).toEqual(alert);
});
test("do not stack parking, assume availability, or include incompatible quotes", () => {
  for (const [changes, reason] of [
    [{ available: false }, "unavailable"],
    [{ vehicleFits: false }, "vehicle"],
    [{ vehicleHeightCm: 180, maxHeightCm: 175 }, "vehicle"],
    [{ access: "daytime" }, "overnight"],
  ] as const) {
    expect(apply(changes)).toMatchObject({
      separate: { issues: [reason] },
      scenario: { total: null, remaining: null },
    });
  }
  for (const changes of [
    { access: "unknown" as const },
    { vehicleFits: null },
    { available: null },
    { maxHeightCm: 175 },
    { observed: "2026-03-01T10:00:00.000Z" },
  ])
    expect(apply(changes)).toMatchObject({ scenario: { conditional: true } });
  for (const tax of [undefined, "unknown", "extra"] as const)
    expect(apply({ tax, taxPercent: undefined })).toMatchObject({
      separate: { taxUnknown: true, issues: ["tax_unknown"] },
      scenario: { total: 1600, conditional: true },
    });
  for (const name of ["Included", "Extra"]) {
    const copy = structuredClone(row);
    copy.properties.Garage.select = { name };
    copy.properties.Parking.number = 130;
    const [home] = rank([copy], defaultPolicy, now);
    expect(parkingScenario(home, 1800, now, quote)).toMatchObject({
      known: name === "Included" ? 1500 : 1630,
      parking: name === "Included" ? "included" : "landlord",
      scenario: { total: null },
    });
  }
});
test("reject malformed prices, sources, timestamps and restrictions", () => {
  for (const patch of [
    { monthly: 0.001 },
    { deposit: -10 },
    { tax: "included" as const },
    { taxPercent: 101 },
    { source: "http://example.test/14" },
    { source: "https://example.test/14?key=private" },
    { observed: "2030-01-01T00:00:00.000Z" },
    { maxHeightCm: -1 },
    { available: undefined },
    { overnightRequired: undefined },
  ]) {
    expect(() => apply(patch)).toThrow("Invalid garage quote");
  }
});

test("an unresolved apartment charge cannot become a precise garage scenario", () => {
  const copy = structuredClone(row);
  copy.properties.Garage.select = { name: "Conflict" };
  copy.properties.Fees.number = 0;
  const [home] = rank([copy], defaultPolicy, now);
  expect(parkingScenario(home, 1800, now, quote)).toMatchObject({
    parking: "conflict",
    scenario: { total: null, remaining: null, reason: "resolve_costs" },
  });
});
