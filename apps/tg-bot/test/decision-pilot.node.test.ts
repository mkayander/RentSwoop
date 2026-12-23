import { test, expect } from "vitest";
import { decisionPilot } from "../scripts/decision-pilot.ts";
const pair = {
  cohort: "manual",
  first: "normal",
  forecast: 4,
  reference: 4,
  setup: 12,
  success: true,
  assistedSetup: false,
  normal: {
    attempted: 9,
    entry: 18,
    enrichment: 6,
    review: 6,
    decisions: 4,
    missed: 0,
  },
  assisted: {
    attempted: 9,
    entry: 9,
    enrichment: 4,
    review: 5,
    decisions: 4,
    missed: 0,
  },
} as const;
const five = [pair, pair, pair, pair, pair];
test("worksheet exposes one-batch cost and keeps cohorts separate", () => {
  const [feed, manual] = decisionPilot({ incident: false, attempts: five });
  expect(feed).toMatchObject({
    attempts: 0,
    forecast: { n: 0, median: null },
    decision: "insufficient",
  });
  expect(manual).toMatchObject({
    forecast: { n: 5, median: 30 },
    single: { median: 0 },
    entry: { median: 50 },
    decision: "repeat_on_fresh_batch",
  });
});
test("failures, misses and missing observations stay visible", () => {
  const last = {
    ...pair,
    first: "assisted" as const,
    assisted: { ...pair.assisted, decisions: 0, missed: 4 },
  };
  const other = { ...pair, assisted: null, success: false };
  const attempts = [pair, pair, pair, last, other];
  expect(decisionPilot({ incident: false, attempts })[1]).toMatchObject({
    decision: "review_misses",
    failed: 1,
    zeroDecisions: 1,
    missing: 1,
    moreMisses: 1,
    forecast: { n: 3 },
  });
  expect(decisionPilot({ incident: true, attempts })[1].decision).toBe("stop");
  expect(
    decisionPilot({
      incident: false,
      attempts: [pair, pair, pair, other, other],
    })[1].decision,
  ).toBe("repair_setup");
});
test("rejects identity fields, excess participants and invalid counts", () => {
  for (const attempts of [
    [...five, pair],
    [{ ...pair, person: "demo" }],
    [{ ...pair, reference: 0 }],
    [{ ...pair, forecast: 0 }],
  ])
    expect(() => decisionPilot({ incident: false, attempts })).toThrow(
      "Invalid pilot worksheet",
    );
});
