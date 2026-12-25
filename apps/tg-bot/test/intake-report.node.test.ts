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

function digest(): Ledger {
  const data = fixture();
  const [a, b] = data.events;
  data.events = [
    {
      ...a,
      expectedCards: 3,
      cards: [a.cards[0], { ...b.cards[0], position: 2 }],
    },
  ];
  return data;
}

test("labeled interior gaps remain visible until a partial retry supplies the decision", () => {
  const data = digest();
  expect(intakeReport(data)).toMatchObject({
    mentions: 2,
    missing: 0,
    unresolved: {},
    cardCoverage: {
      status: "incomplete",
      missingDecisions: 1,
      byProvider: {
        sample: {
          labeled: { incomplete: 1, missingDecisions: 1, unresolved: 0 },
        },
      },
    },
  });
  const first = data.events[0];
  data.events.unshift({
    ...first,
    expectedCards: undefined,
    processed: date(5),
    cards: [{ position: 1, outcome: "rejected", reason: "seasonal" }],
  });
  expect(intakeReport(data)).toMatchObject({
    messages: 1,
    mentions: 3,
    unique: 2,
    outcomes: { imported: 2, rejected: 1 },
    cardCoverage: {
      status: "complete",
      complete: 1,
      missingDecisions: 0,
      unresolved: 0,
    },
  });
});

test("separates missing trailing decisions from follow-up for both label states", () => {
  const data = digest();
  const first = data.events[0];
  first.cards[1] = { position: 1, outcome: "unmatched", reason: "parse" };
  data.events.push(
    {
      ...first,
      key: "next",
      labeled: false,
      cards: [
        { position: 0, outcome: "deferred", reason: "review" },
        { position: 1, outcome: "rejected", reason: "policy" },
      ],
    },
    { ...first, key: "empty", provider: "another", labeled: false, cards: [] },
  );
  expect(intakeReport(data)).toMatchObject({
    mentions: 4,
    missing: 0,
    unresolved: { sample: 2 },
    cardCoverage: {
      status: "incomplete",
      incomplete: 3,
      missingDecisions: 5,
      unresolved: 2,
      byProvider: {
        sample: {
          labeled: {
            missingDecisions: 1,
            unresolved: 1,
            unresolvedOutcomes: { unmatched: 1 },
          },
          unlabeled: {
            missingDecisions: 1,
            unresolved: 1,
            unresolvedOutcomes: { deferred: 1 },
          },
        },
        another: { unlabeled: { missingDecisions: 3, unresolved: 0 } },
      },
    },
  });
});

test("legacy positions can prove gaps but cannot prove complete coverage", () => {
  const data = digest();
  const first = data.events[0];
  delete first.expectedCards;
  expect(intakeReport(data).cardCoverage).toMatchObject({
    status: "incomplete",
    missingDecisions: 1,
  });
  first.cards[1].position = 1;
  expect(intakeReport(data).cardCoverage).toMatchObject({
    status: "unknown",
    unknown: 1,
    missingDecisions: 0,
  });
  data.events.push({
    ...first,
    expectedCards: 2,
    processed: date(5),
    labeled: false,
    cards: [{ position: 1, id: "2", outcome: "deferred", reason: "review" }],
  });
  expect(intakeReport(data)).toMatchObject({
    mentions: 2,
    retries: 1,
    outcomes: { imported: 1, deferred: 1 },
    cardCoverage: {
      status: "complete",
      byProvider: { sample: { unlabeled: { complete: 1, unresolved: 1 } } },
    },
  });
});

test("rejects inconsistent counts and positions even when a total arrives on retry", () => {
  const data = digest();
  const first = data.events[0];
  for (const n of [-1, 0, 2, 2.5, 101]) {
    first.expectedCards = n;
    expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
  }
  first.expectedCards = 3;
  for (const position of [-1, 0, 0.5, 3]) {
    first.cards[1].position = position;
    expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
  }
  first.cards[1].position = 2;
  const retry = {
    ...first,
    processed: date(8),
    expectedCards: 4,
    cards: [first.cards[0]],
  };
  data.events.push(retry);
  expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
  delete first.expectedCards;
  retry.expectedCards = 2;
  expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
});

test("portal comparison cannot claim completeness for missing or unknown card coverage", () => {
  const data = digest();
  data.comparison = {
    end: date(1440),
    coverage: {
      idealista: "complete",
      fotocasa: "complete",
      habitaclia: "complete",
      yaencontre: "complete",
    },
  };
  const event = data.events[0];
  event.provider = "yaencontre";
  event.cards[1].unit = "uniqueB";
  data.inventory = ["yaencontre:1", "yaencontre:2"];
  expect(intakeReport(data).comparison?.complete).toBe(false);
  event.cards[1].position = 1;
  delete event.expectedCards;
  expect(intakeReport(data).comparison?.complete).toBe(false);
  event.expectedCards = 2;
  expect(intakeReport(data).comparison?.complete).toBe(true);
});

test("partial replay retains the confirmed unit and message total across attempts", () => {
  const data = fixture();
  const original = {
    ...data.events[0],
    provider: "yaencontre",
    expectedCards: 1,
    cards: [
      {
        position: 0,
        id: "12-345",
        unit: "privateUnit",
        outcome: "deferred" as const,
        reason: "review",
      },
    ],
  };
  data.inventory = ["yaencontre:12-345"];
  data.comparison = {
    end: date(1440),
    coverage: { yaencontre: "complete" },
  };
  data.events = [
    {
      ...original,
      processed: date(8),
      expectedCards: undefined,
      labeled: false,
      cards: [],
    },
    {
      ...original,
      processed: date(6),
      cards: [
        { position: 0, id: "12-345", outcome: "imported", reason: "read_back" },
      ],
    },
    original,
  ];
  const result = intakeReport(data);
  expect(result).toMatchObject({
    messages: 1,
    mentions: 1,
    unique: 1,
    outcomes: { imported: 1 },
    cardCoverage: {
      byProvider: { yaencontre: { unlabeled: { complete: 1, unresolved: 0 } } },
    },
    comparison: { homes: 1 },
  });
  expect(
    result.comparison?.portals.find((p) => p.provider === "yaencontre"),
  ).toMatchObject({
    mentions: 1,
    homes: 1,
    uncertain: 0,
  });
  expect(JSON.stringify(result)).not.toMatch(/privateUnit|12-345/);
  data.events.reverse();
  expect(intakeReport(data)).toEqual(result);
  for (const event of data.events) delete event.expectedCards;
  expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
});

test("rejects non-string outcomes that would bypass follow-up counts", () => {
  const data = digest();
  Object.assign(data.events[0].cards[0], {
    outcome: ["unmatched"],
    reason: "parse",
  });
  expect(() => intakeReport(data)).toThrow("Invalid intake ledger");
});
