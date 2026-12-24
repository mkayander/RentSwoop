import { expect, test } from "vitest";
import { parseBatch, summarize } from "../scripts/email.ts";
import { decisionPilot } from "../scripts/decision-pilot.ts";

const reference = ["synthetic:1", "synthetic:2", "synthetic:3", "synthetic:4"];
const now = Date.parse("2026-01-04");
function digest(rent = "1400", beds = "2") {
  const line = (id: number, price: string, link: string) =>
    [
      id,
      `https://rentals.example/listing/${id}${link}`,
      "Example",
      "2026-01-03",
      price,
      beds,
    ].join("\t");
  return [
    ...Array.from({ length: 9 }, (_, i) =>
      line(i + 1, i < 4 ? "1400" : "2200", ""),
    ),
    line(1, rent, "?utm_source=repeat"),
  ].join("\n");
}

// Fictional operators explicitly review each retained reference home. Their
// timed correction cost is one minute per blank Beds field. No alert implies a decision.
function attempt(input: string, index: number) {
  const { rows } = parseBatch(input);
  const reviewed = reference.filter((id) => rows.some((row) => row.id === id));
  const corrections = rows.filter(
    (row) => row.properties.Beds === undefined,
  ).length;
  return {
    cohort: "manual" as const,
    first: index % 2 ? ("assisted" as const) : ("normal" as const),
    setup: 12,
    success: true,
    assistedSetup: false,
    forecast: 4,
    reference: reference.length,
    normal: {
      attempted: 9,
      entry: 18,
      enrichment: 5,
      review: 7,
      decisions: 4,
      missed: 0,
    },
    assisted: {
      attempted: 9,
      entry: 9 + corrections,
      enrichment: 4,
      review: 5,
      decisions: reviewed.length,
      missed: reference.length - reviewed.length,
    },
  };
}
function simulate(inputs: string[]) {
  return decisionPilot({ incident: false, attempts: inputs.map(attempt) })[1];
}
const baseline = Array.from({ length: 5 }, () => digest());
test("paired review of deduplicated alerts can justify a repeat while intake stays offline", () => {
  const report = summarize(baseline[0], now);
  expect(report).toMatchObject({
    duplicates: 1,
    candidates: 9,
    matched: 0,
    correctionMinutes: null,
  });
  expect(report.recommendation).toMatch(/^Hold/);
  const pilot = simulate(baseline);
  expect(pilot).toMatchObject({
    forecast: { n: 5, median: 30 },
    single: { median: 0 },
    manualEntryHalved: true,
    decision: "repeat_on_fresh_batch",
  });
  expect(JSON.stringify(pilot)).not.toMatch(
    /synthetic:|rentals\.example|Example/,
  );
});
test("even one quarantined reference home outweighs a positive cohort median", () => {
  const conflict = digest("1500");
  expect(summarize(conflict, now)).toMatchObject({
    candidates: 8,
    conflictingIds: 1,
  });
  expect(simulate([conflict, ...baseline.slice(1)])).toMatchObject({
    forecast: { median: 30 },
    moreMisses: 1,
    manualEntryHalved: null,
    decision: "review_misses",
  });
});
test("missing bedrooms require correction on distinct homes and erase the entry savings", () => {
  const incomplete = digest("1400", "");
  expect(summarize(incomplete, now)).toMatchObject({
    missing: { Beds: 9 },
    matched: 0,
  });
  expect(simulate(baseline.map(() => incomplete))).toMatchObject({
    entry: { median: 0 },
    dominant: "entry",
    manualEntryHalved: false,
    decision: "investigate_time",
  });
});
