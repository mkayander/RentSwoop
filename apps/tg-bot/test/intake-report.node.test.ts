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
