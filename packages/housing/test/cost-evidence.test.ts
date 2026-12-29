import { test, expect } from "vitest";
import { parseReview } from "../src/evidence.ts";
import {
  costEvidence,
  garageRange,
  type CostObservation,
} from "../src/cost-evidence.ts";
import type { Apartment } from "../src/index.ts";

const now = Date.parse("2026-03-03T10:00:00Z");
const observed = new Date(now).toISOString();
function home(i = 1, price?: number): Apartment {
  return {
    id: String(i).repeat(32),
    url: "https://example.test",
    properties: {
      "Listing ID": { rich_text: [{ plain_text: "demo:" + i }] },
      Rent: { number: 1250 },
      Stage: { select: { name: "New" } },
      "First seen": { date: { start: observed } },
      Garage: { select: { name: price ? "Extra" : "Unknown" } },
      Fees: { number: null },
      Parking: { number: price ?? null },
    },
  };
}
const observation: CostObservation = {
  page: home().id,
  listing: "demo:1",
  observed,
  source: "primary",
  rent: 1250,
  parking: 85.5,
  fees: 0,
};
const review = parseReview(
  'Primary detail\nRS2:{"r":[],"original":{"rent":1250,"parking":85.5,"fees":0}}',
  now,
  "Done",
);

test("primary charges retain cents and explicit zero, never overwrite stored values", () => {
  const row = home(),
    before = structuredClone(row);
  for (const result of [
    costEvidence(row, review, now),
    costEvidence(row, undefined, now, observation),
  ])
    expect(result).toMatchObject({
      state: "supported",
      patch: { Fees: 0, Parking: 85.5 },
    });
  expect(row).toEqual(before);
  row.properties.Parking.number = 85.5;
  expect(costEvidence(row, review, now).patch).toEqual({ Fees: 0 });
  row.properties.Fees.number = 5;
  expect(costEvidence(row, review, now)).toMatchObject({
    state: "conflict",
    patch: {},
  });
});
test("stale, contradictory, malformed or transferred evidence cannot complete a price", () => {
  for (const patch of [
    { page: home(2).id },
    { listing: "demo:2" },
    { rent: 1350 },
    { observed: new Date(now - 86400001).toISOString() },
    { observed: new Date(now + 1).toISOString() },
    { fees: -1 },
    { parking: Infinity },
    { fees: 0.001 },
    { currency: "USD" },
  ])
    expect(
      costEvidence(home(), undefined, now, { ...observation, ...patch }).patch,
    ).toEqual({});
  expect(costEvidence(home(), review, now + 86400001).patch).toEqual({});
  expect(
    costEvidence(home(), review, now, { ...observation, fees: 5 }).state,
  ).toBe("conflict");
  for (const r of [
    { ...review, malformed: true },
    { ...review, prior: ["parking"] },
    { ...review, risks: ["safety"] },
    { ...review, reviewState: "Blocked" },
  ])
    expect(costEvidence(home(), r, now).patch).toEqual({});
});
test("only explicit included garage or a single dated identity-bound monthly note supplies suggestions", () => {
  const row = home();
  row.properties.Garage.select = { name: "Included" };
  expect(costEvidence(row, undefined, now).patch).toEqual({ Parking: 0 });
  expect(costEvidence(row, review, now).state).toBe("conflict");
  row.properties.Garage.select = { name: "Unknown" };
  const line =
    "Monthly costs · " +
    row.id +
    " · demo:1 · " +
    observed +
    " · rent €1250 · mandatory fees €14.25 · parking included";
  for (const plain_text of [
    "Parking included?",
    "Gastos de comunidad incluidos",
    "Garage €90 per month",
    "No parking",
    line + " + VAT",
    line + "\n" + line,
    line.replace("demo:1", "demo:3"),
  ]) {
    row.properties.Notes = { rich_text: [{ plain_text }] };
    expect(costEvidence(row, undefined, now).patch).toEqual({});
  }
  row.properties.Notes = { rich_text: [{ plain_text: line }] };
  expect(costEvidence(row, undefined, now).patch).toEqual({
    Fees: 14.25,
    Parking: 0,
  });
  row.properties.Garage.select = { name: "Extra" };
  expect(costEvidence(row, undefined, now).state).toBe("conflict");
});
test("local planning range needs three independent recent active extra garage offers", () => {
  const group = [home(1, 70), home(2, 80), home(3, 110)];
  expect(garageRange([...group, home(4, 0), home(5)], now)).toMatchObject({
    low: 70,
    high: 110,
    samples: 3,
  });
  expect(garageRange([...group, group[0]], now)).toBeNull();
  expect(garageRange(group, now + 30 * 86400000 + 1)).toBeNull();
  expect(garageRange(group, now - 1)).toBeNull();
  group[0].properties.Stage.select = { name: "History" };
  expect(garageRange(group, now)).toBeNull();
});
