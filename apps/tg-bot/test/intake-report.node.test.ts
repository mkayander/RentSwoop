import { test, expect } from "vitest";
import { intakeReport } from "../scripts/intake-report.ts";
type Ledger = Parameters<typeof intakeReport>[0];
const date = (minute: number) => new Date(minute * 60000).toISOString();
function fixture(): Ledger {
  return {
    version: 1,
    mailComplete: true,
    inventoryComplete: true,
    inventory: ["sample:1", "sample:2"],
    events: [
      {
        key: "directA",
        provider: "sample",
        received: date(2),
        processed: date(3),
        labeled: true,
        cards: [
          {
            position: 0,
            id: "1",
            unit: "uniqueA",
            outcome: "imported",
            reason: "read_back",
          },
        ],
      },
      {
        key: "directB",
        provider: "sample",
        received: date(4),
        processed: date(6),
        labeled: true,
        cards: [
          { position: 0, id: "2", outcome: "imported", reason: "read_back" },
        ],
      },
      {
        key: "digest",
        provider: "sample",
        received: date(3),
        processed: date(7),
        labeled: false,
        cards: [
          { position: 0, id: "1", outcome: "duplicate", reason: "repeat" },
          { position: 1, id: "2", outcome: "duplicate", reason: "repeat" },
          { position: 2, outcome: "unmatched", reason: "parse" },
          { position: 3, id: "3", outcome: "rejected", reason: "seasonal" },
          { position: 4, id: "4", outcome: "rejected", reason: "suspect" },
          {
            position: 5,
            id: "5",
            outcome: "ambiguous",
            reason: "lost_response",
          },
          { position: 6, id: "6", outcome: "deferred", reason: "incomplete" },
        ],
      },
      {
        key: "other",
        provider: "another",
        received: date(6),
        processed: date(8),
        labeled: false,
        cards: [
          {
            position: 0,
            id: "A",
            unit: "uniqueA",
            outcome: "duplicate",
            reason: "cross_post",
          },
        ],
      },
    ],
  };
}
test("intake reports mentions, digest retries, unique units and historical lag", () => {
  const data = fixture();
  data.events.push(structuredClone(data.events[2]));
  const result = intakeReport(data);
  expect(result).toMatchObject({
    messages: 4,
    labeled: 2,
    unlabeled: 2,
    mentions: 10,
    unique: 6,
    retries: 7,
    late: 1,
    outcomes: {
      duplicate: 3,
      unmatched: 1,
      rejected: 2,
      ambiguous: 1,
      deferred: 1,
    },
    unresolved: { sample: 3 },
    lagMs: { sample: 2, median: 120000, p95: 180000 },
  });
  expect(JSON.stringify(result)).not.toMatch(/directA|uniqueA/);
});
test("incomplete coverage never proves absence or an import", () => {
  const data = fixture();
  data.inventoryComplete = false;
  data.inventory = [];
  data.events = data.events.slice(2);
  expect(intakeReport(data)).toMatchObject({
    inventoryComplete: false,
    unknown: 7,
    missing: 0,
    lagMs: { sample: 0, p95: null },
  });
  data.events[0].cards[0].id = "https://private.example";
  expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
});

test("counts distinct portals, late enrichment, ties and gaps without leaking aliases", () => {
  const ledger = fixture();
  ledger.comparison = {
    end: date(15 * 1440),
    coverage: { habitaclia: "complete", yaencontre: "partial" },
    undated: { idealista: ["lost", "lost"] },
  };
  const first = {
    ...ledger.events[0],
    provider: "habitaclia",
    received: date(1500),
    processed: date(1800),
    cards: [
      {
        ...ledger.events[0].cards[0],
        pets: "yes" as const,
        lease: "residential" as const,
      },
      { ...ledger.events[0].cards[0], position: 1, id: "2", unit: "uniqueB" },
    ],
  };
  const second = {
    ...first,
    key: "other",
    provider: "yaencontre",
    processed: date(1550),
    cards: [first.cards[1]],
  };
  const late = {
    ...second,
    key: "late",
    received: date(1600),
    processed: date(1650),
    cards: [
      {
        ...first.cards[0],
        pets: "no" as const,
        lease: "seasonal" as const,
        eligible: true,
      },
      { ...first.cards[1], unit: undefined, id: "3" },
    ],
  };
  ledger.events = [late, second, first, first];
  const result = intakeReport(ledger).comparison!;
  expect(result).toMatchObject({ days: 14, complete: false, homes: 2 });
  expect(result.portals[0]).toMatchObject({ coverage: "unknown", undated: 1 });
  expect(result.portals[2]).toMatchObject({
    first: 1,
    ties: 1,
    shared: 2,
    messages: 1,
    mentions: 2,
  });
  expect(result.portals[3]).toMatchObject({
    ties: 1,
    enriched: 1,
    eligible: 1,
    leaseConflicts: 1,
    petConflicts: 1,
    uncertain: 1,
  });
  expect(JSON.stringify(result)).not.toContain("unique");
  ledger.comparison.days = 1;
  expect(intakeReport(ledger).comparison!.homes).toBe(0);
  ledger.comparison.days = -1;
  expect(() => intakeReport(ledger)).toThrow("Invalid window");
});
