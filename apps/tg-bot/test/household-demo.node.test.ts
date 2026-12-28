import { expect, test } from "vitest";
import { rehearse } from "../scripts/household-demo.ts";

test("the same ten alerts exercise the real parser, regular matcher and provisional shortlist", () => {
  const complete = rehearse("complete");
  expect(complete.perBatch).toEqual({
    mentions: 10,
    duplicates: 1,
    conflictingIds: 0,
    regularMatches: 4,
    picks: 4,
    priceFloors: 4,
    estimatedPicks: 0,
    contactRecommendations: 0,
  });
  const [feed, manual] = complete.cohorts;
  expect(feed).toMatchObject({
    quick: 5,
    attempts: 5,
    forecast: { median: (100 * (24 - 14)) / 24 },
  });
  expect(manual).toMatchObject({
    quick: 5,
    attempts: 5,
    forecast: { median: 30 },
    single: { median: 0 },
    entry: { median: 50 },
    assisted: { reviewYield: 1, missed: 0 },
  });
  const estimates = rehearse("estimates");
  expect(estimates.perBatch).toMatchObject({
    regularMatches: 0,
    estimatedPicks: 4,
    picks: 4,
    contactRecommendations: 0,
  });
  expect(estimates.cohorts[1]).toMatchObject({
    dominant: "enrichment",
    assisted: {
      score: { confirmed: 0 },
      office: { confirmed: 0 },
      beach: { confirmed: 0 },
    },
  });
  const conflict = rehearse("conflict");
  expect(conflict.perBatch).toMatchObject({ conflictingIds: 1, picks: 3 });
  for (const cohort of conflict.cohorts)
    expect(cohort).toMatchObject({ decision: "review_misses", moreMisses: 5 });
  for (const result of [complete, estimates, conflict]) {
    expect(result).toMatchObject({
      evidence: "synthetic",
      next: "hold",
      writer: "hold",
    });
    expect(JSON.stringify(result)).not.toMatch(
      /rentals\.example|synthetic:|2026-|Example/,
    );
  }
});
