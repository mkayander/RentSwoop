// Fixed synthetic observations only. No account, telemetry or delivery path.
import {
  defaultPolicy,
  evaluateListing,
  type Apartment,
} from "@rentswoop/housing";
import { parseReview } from "@rentswoop/housing/evidence";
import { rank, shortlist } from "@rentswoop/housing/ranking";
import { parseBatch } from "./email.ts";
import { evidenceReport, type Worksheet } from "./decision-pilot-report.ts";

const now = Date.parse("2026-01-04T12:00Z");
const reference = ["synthetic:1", "synthetic:2", "synthetic:3", "synthetic:4"];
// The independent reference and simulated decisions are fixed before ranking.
// A card alone cannot supply either of them.
const decisions = new Map([
  ["synthetic:1", "pursue"],
  ["synthetic:2", "pass"],
  ["synthetic:3", "pass"],
  ["synthetic:4", "pursue"],
]);
type Scenario = "complete" | "estimates" | "conflict";

function batch(scenario: Scenario) {
  const line = (i: number, rent: number) =>
    [
      i,
      "https://rentals.example/listing/" + i,
      "Example",
      "2026-01-03",
      rent,
      2,
    ].join("\t");
  return [
    ...Array.from({ length: 9 }, (_, i) => line(i + 1, i < 4 ? 1400 : 2200)),
    line(1, scenario === "conflict" ? 1500 : 1400),
  ].join("\n");
}

function coverage(rows: Apartment[], field: string) {
  return rows.filter((x) => x.properties[field]?.number != null).length;
}

export function rehearse(scenario: Scenario) {
  const { rows, duplicates, conflictingIds } = parseBatch(batch(scenario));
  const measured = scenario !== "estimates";
  const reviews = new Map(
    rows.map((row) => [
      row.id,
      parseReview(
        'Primary detail\nRS2:{"o":[15,25],"b":[10,20],"r":["availability"]}',
        now,
        "Done",
      ),
    ]),
  );
  for (const { properties: p } of rows) {
    p.Check = { select: { name: "Verified" } };
    // Simulated independent inputs, kept separate from AI ranges and Fit.
    if (measured)
      Object.assign(p, {
        "Office car": { number: 25 },
        "Beach car": { number: 20 },
        Score: { number: 88 },
      });
  }
  const cards = rows.filter(
    (row) => evaluateListing(row, now - 7 * 86400000).status === "matched",
  );
  const picks = shortlist(rank(rows, defaultPolicy, now, "Rating", reviews));
  const reviewed = reference.filter((id) => picks.some((x) => x.id === id));
  const attempts: Worksheet["attempts"] = [];
  for (const cohort of ["feed", "manual"] as const) {
    const manual = cohort === "manual";
    for (let i = 0; i < 5; i++) {
      attempts.push({
        cohort,
        first: i % 2 ? "assisted" : "normal",
        forecast: 4,
        distinct: 9,
        reference: reference.length,
        setup: 12,
        success: true,
        assistedSetup: false,
        sameBatch: true,
        normal: {
          attempted: 9,
          entry: manual ? 18 : 3,
          correction: manual ? 3 : 1,
          enrichment: 6,
          review: manual ? 6 : 15,
          decisions: 4,
          missed: 0,
          surfaced: 9,
          office: 9,
          beach: 9,
          score: 9,
        },
        assisted: {
          attempted: 9,
          entry: manual ? 9 : 2,
          correction: 1,
          enrichment: measured ? 4 : 12,
          review: 5,
          decisions: reviewed.filter((id) => decisions.has(id)).length,
          missed: reference.length - reviewed.length,
          surfaced: picks.length,
          office: coverage(rows, "Office car"),
          beach: coverage(rows, "Beach car"),
          score: coverage(rows, "Score"),
        },
      });
    }
  }
  return {
    scenario,
    perBatch: {
      mentions: 10,
      duplicates,
      conflictingIds,
      regularMatches: cards.length,
      picks: picks.length,
      estimatedPicks: picks.filter((x) => x.estimated).length,
      priceFloors: picks.filter((x) => x.partial).length,
      contactRecommendations: picks.filter((x) => x.action === "contact")
        .length,
    },
    ...evidenceReport({
      version: 2,
      evidence: "synthetic",
      representative: false,
      incident: false,
      inventedCosts: false,
      falseVerification: false,
      attempts,
    }),
  };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(
      (["complete", "estimates", "conflict"] as const).map(rehearse),
      null,
      2,
    ),
  );
}
