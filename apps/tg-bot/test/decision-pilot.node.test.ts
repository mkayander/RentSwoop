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
const reverse = { ...pair, first: "assisted" } as const;
const five = [pair, reverse, pair, reverse, pair];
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
    manualEntryHalved: true,
    dominant: "entry",
    assistedMinutes: { entry: { n: 5, median: 9 } },
    byOrder: { normal: { n: 3 }, assisted: { n: 2 } },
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

test("one-sided and incomplete comparisons cannot establish a saving", () => {
  for (const attempts of [
    [pair, pair, pair, pair, pair],
    [pair, pair, pair, pair, reverse],
  ]) {
    expect(decisionPilot({ incident: false, attempts })[1]).toMatchObject({
      decision: "check_order",
      manualEntryHalved: null,
    });
  }
  for (const assisted of [null, { ...pair.assisted, decisions: 0 }]) {
    expect(
      decisionPilot({
        incident: false,
        attempts: [...five.slice(0, 4), { ...pair, assisted }],
      })[1],
    ).toMatchObject({ decision: "incomplete", manualEntryHalved: null });
  }
});

test("unknown entry savings, tied costs and cohort boundaries stay explicit", () => {
  const attempts = five.map((p) => ({
    ...p,
    normal: { ...p.normal, entry: 0 },
    assisted: { ...p.assisted, enrichment: 9 },
  }));
  expect(decisionPilot({ incident: false, attempts })[1]).toMatchObject({
    entry: { n: 0, median: null },
    dominant: null,
    manualEntryHalved: null,
  });
  expect(
    decisionPilot({
      incident: false,
      attempts: five.map((p) => ({ ...p, cohort: "feed" })),
    })[0].manualEntryHalved,
  ).toBeNull();
  const slow = five.map((p) => ({
    ...p,
    assisted: { ...p.assisted, entry: 10, enrichment: 14 },
  }));
  expect(decisionPilot({ incident: false, attempts: slow })[1]).toMatchObject({
    decision: "investigate_time",
    manualEntryHalved: false,
    dominant: "enrichment",
  });
});
