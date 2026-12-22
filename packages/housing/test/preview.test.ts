import { expect, test } from "vitest";
import { preview } from "../src/preview.ts";
import { defaultPolicy, type Apartment } from "../src/index.ts";

const now = Date.parse("2026-01-03T00:00:00Z");
const row: Apartment = {
  id: "a".repeat(32),
  url: "https://example.test",
  properties: {
    Apartment: { title: [{ plain_text: "Example" }] },
    URL: { url: "https://example.test" },
    "Listing ID": { rich_text: [{ plain_text: "demo:1" }] },
    Stage: { select: { name: "New" } },
    Check: { select: { name: "Verified" } },
    "First seen": { date: { start: "2026-01-02" } },
    Rent: { number: 1200 },
    Rating: { number: 5 },
  },
};
const pin = {
  source: "operator",
  precision: "building",
  confirmed: true,
  point: { latitude: 10, longitude: 10 },
};
const part = { points: 20, basis: "Independent inspection" };
const score = {
  source: "external",
  rubric: "external-v1",
  value: 80,
  condition: part,
  access: part,
  terms: part,
  space: part,
};
const car = {
  mode: "car",
  source: "measured",
  minutes: 50,
  window: "08:00-09:00",
  direction: "outbound",
  parking: true,
  access: true,
};
const routes = {
  "Office car": car,
  "Beach transit": { ...car, mode: "transit", waiting: true, minutes: 30 },
};
const item = {
  page: row.id,
  listing: "demo:1",
  observed: new Date(now).toISOString(),
  score,
  origins: [pin],
  routes,
};
function run(overrides: object = {}, policy = defaultPolicy, rows = [row]) {
  return preview(
    rows,
    { version: 1, records: [{ ...item, ...overrides }] },
    policy,
    now,
    undefined,
    true,
  );
}
test("a single confirmed alternative per destination and external threshold suffice", () => {
  const result = run();
  expect(result).toMatchObject({
    scoreOnly: 0,
    routesOnly: 0,
    possibleNewMatches: 1,
    partialCosts: 1,
    d1History: "unknown",
    plans: [{ remaining: [], potentialDelivery: true }],
  });
  expect(JSON.stringify(result)).not.toContain("latitude");
  expect(
    run({ score: { ...score, value: 79, terms: { ...part, points: 19 } } })
      .plans![0].remaining,
  ).toEqual(["score_too_low"]);
  for (const invalid of [
    { terms: null },
    { value: 81 },
    { rubric: "fit" },
    { source: "owner" },
  ])
    expect(
      run({ score: { ...score, ...invalid } }).plans![0].remaining,
    ).toEqual(["score_missing"]);
  expect(row.properties.Score).toBeUndefined();
});
test("conflicting pins, incomplete measurements and estimates stay provisional", () => {
  for (const origins of [
    [pin, { ...pin, point: { latitude: 11, longitude: 10 } }],
    [{ ...pin, precision: "street" }],
    [{ ...pin, source: "title" }],
  ])
    expect(run({ origins }).plans![0].remaining).toEqual([
      "office_missing",
      "beach_missing",
    ]);
  for (const patch of [
    { source: "estimate", minutes: [40, 55] },
    { parking: false },
    { access: false },
    { direction: "return" },
    { window: "25:00-26:00" },
  ]) {
    const data = { routes: { ...routes, "Office car": { ...car, ...patch } } };
    expect(run(data).plans![0].remaining).toEqual(["office_missing"]);
    expect(
      run(data, { ...defaultPolicy, officeMinutes: null }).possibleNewMatches,
    ).toBe(1);
  }
});
test("fresh reads preserve manual fields, cost and unrelated blockers", () => {
  const latest = {
    ...row,
    properties: {
      ...row.properties,
      Score: { number: 75 },
      "Office car": { number: 65 },
      Rent: { number: 2000 },
    },
  };
  expect(run({}, defaultPolicy, [latest])).toMatchObject({
    disagreements: 2,
    possibleNewMatches: 0,
    plans: [{ remaining: ["over_budget", "office_too_far", "score_too_low"] }],
  });
  for (const patch of [
    { page: "b" },
    { listing: "demo:2" },
    { observed: "2025-12-30T00:00:00.000Z" },
    { observed: "invalid" },
  ])
    expect(() => run(patch)).toThrow(/identity|observation/);
  expect(() => run({}, defaultPolicy, [row, row])).toThrow(/identity/);
  expect(() =>
    preview([row], { version: 1, records: [item] }, defaultPolicy, now, now),
  ).toThrow(/cohort/);
});

import {
  journeyEvidence,
  joinAssessments,
  type Journey,
} from "../src/evidence-import.ts";
import type { LocationEvidence } from "../src/location.ts";
test("verified UTC instants cross DST without wall-clock duration errors", () => {
  const origins: LocationEvidence[] = [
    { ...pin, source: "operator", precision: "building" },
  ];
  const profile = {
    approved: true,
    destination: "Office" as const,
    limit: 50,
    timeZone: "Europe/Madrid",
    anchor: "arrival" as const,
    window: "03:00-03:30",
  };
  const time = Date.parse("2026-03-29T01:15:00Z");
  const observed = new Date(time).toISOString();
  const trip: Journey = {
    observed,
    departure: "2026-03-29T00:45:00.000Z",
    arrival: observed,
    reference: "fixture",
    destination: "Office",
    mode: "car",
    source: "measured",
    minutes: 30,
    direction: "outbound",
    independent: true,
    firstMile: true,
    lastMile: true,
    parking: true,
  };
  const office = journeyEvidence(origins, profile, trip, time);
  expect(office.field).toBe("Office car");
  const beach = journeyEvidence(
    origins,
    { ...profile, destination: "Beach" },
    { ...trip, destination: "Beach", mode: "transit", waiting: true },
    time,
  );
  expect(beach.field).toBe("Beach transit");
  const data = {
    ...item,
    observed,
    routes: { "Office car": office.value, "Beach transit": beach.value },
  };
  const fresh = {
    ...row,
    properties: {
      ...row.properties,
      "First seen": { date: { start: observed } },
    },
  };
  expect(
    preview([fresh], { version: 1, records: [data] }, defaultPolicy, time)
      .possibleNewMatches,
  ).toBe(1);
  expect(journeyEvidence([], profile, trip, time).value).toBeUndefined();
  expect(
    journeyEvidence(origins, { ...profile, window: "02:00-03:00" }, trip, time)
      .reason,
  ).toBe("outside_window");
  for (const failure of ["quota", "timeout"] as const)
    expect(journeyEvidence(origins, profile, { failure }, time).reason).toBe(
      failure,
    );
  for (const patch of [
    { mode: "transit" as const },
    { observed: item.observed },
    { parking: false },
    { lastMile: false },
    { source: "estimate" as const },
    { direction: "return" as const },
  ])
    expect(
      journeyEvidence(origins, profile, { ...trip, ...patch }, time).value,
    ).toBeUndefined();
});
test("synthetic assessment exports retain provenance, reject ambiguity and preserve supported facts", () => {
  const prepared = { ...item, score: null };
  const snapshot = { version: 1 as const, records: [prepared] };
  const entry = {
    listing: item.listing,
    page: item.page,
    score: { ...score, observed: item.observed, reference: "fixture" },
  };
  const join = (...records: unknown[]) =>
    joinAssessments(snapshot, { version: 1, records }, now);
  expect(() => join({})).toThrow("Invalid assessment identity");
  const result = join(entry);
  expect(result.accepted).toBe(1);
  expect(
    preview([row], result.snapshot, defaultPolicy, now).possibleNewMatches,
  ).toBe(1);
  expect(
    joinAssessments(result.snapshot, { version: 1, records: [entry] }, now)
      .reasons,
  ).toEqual({ existing_assessment: 1 });
  expect(join(entry, entry).reasons).toEqual({ ambiguous: 1 });
  expect(join({ ...entry, page: "b" }).reasons).toEqual({
    changed_identity: 1,
  });
  expect(join().reasons).toEqual({ missing: 1 });
  for (const patch of [
    { condition: { points: 23 } },
    { reference: "" },
    { observed: "2025-11-30T00:00:00.000Z" },
    { value: 100 },
    { source: "fit" },
  ])
    expect(
      join({ ...entry, score: { ...entry.score, ...patch } }).deferred,
    ).toBe(1);
  expect(prepared.score).toBeNull();
});
