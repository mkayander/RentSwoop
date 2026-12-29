import { expect, test } from "vitest";
import { auditActors } from "../scripts/actor-audit.ts";
import type { Entry } from "../lib/journal.ts";
const Observed = "2026-03-01T10:01:00.000Z",
  time = Date.parse(Observed);
const home: Entry = {
  Kind: "Home",
  Event: "H/demo:1/" + Observed,
  Subject: "demo:1",
  Detail: '{"rent":1200}',
  Basis: "Live",
  Observed,
};
const mail: Entry = {
  Kind: "Mail",
  Event: "M/demo_" + time + "/0/" + Observed,
  Subject: "demo_" + time,
  Detail: JSON.stringify({
    provider: "demo",
    received: Observed,
    id: "1",
    position: 0,
    expectedCards: 1,
    outcome: "imported",
    reason: "read_back",
  }),
  Basis: "Live",
  Observed,
};
type Evidence = Parameters<typeof auditActors>[0];
const expected = {
  target: "d".repeat(64),
  mail: "a".repeat(64),
  review: "b".repeat(64),
};
function evidence(): Evidence {
  const status = {
    revision: 2,
    events: 60,
    mode: "merge",
    digest: "c".repeat(64),
  };
  return {
    version: 1,
    expected,
    captures: [mail, home].map((row, i) => {
      const role = i === 0 ? "mail" : "review";
      return {
        role,
        task: expected[role],
        target: expected.target,
        run: String(i).repeat(64),
        time: time + i,
        trigger: i === 0 ? "gmail" : "clock",
        original: true,
        status: { ...status },
        reference: { ...row },
        request: { revision: 2, rows: [{ ...row }] },
        before: [{ ...status, next: null, rows: [{ ...row }] }],
        replay: { ...status, added: 0 },
        after: [{ ...status, next: null, rows: [{ ...row }] }],
      };
    }),
  };
}
test("exact replay before and after each original trigger emits only aggregates", () => {
  const data = evidence();
  const c = data.captures[1];
  const previous = Array.from({ length: 50 }, (_, i) => {
    const observed = new Date(time - (50 - i) * 1000).toISOString();
    return { ...home, Observed: observed, Event: "H/demo:1/" + observed };
  });
  c.before.unshift({ ...c.status, next: 50, rows: previous });
  c.after = structuredClone(c.before);
  const result = auditActors(data, time + 1);
  expect(result.consistent).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/demo|rent|aaaa|cccc/);
});
test("manual runs, changed receipts, partial pages and wrong owners cannot supply the pair", () => {
  const impossible = evidence();
  for (const c of impossible.captures)
    for (const r of [c.status, ...c.before, c.replay, ...c.after]) r.events = 1;
  expect(() => auditActors(impossible, time + 1)).toThrow(/Invalid/);
  const cases: ((e: Evidence) => void)[] = [
    (e) => {
      e.captures[0].target = "f".repeat(64);
    },
    (e) => {
      e.captures[0].original = false;
    },
    (e) => {
      e.captures[0].run = e.captures[1].run;
    },
    (e) => {
      e.captures[0].task = e.expected.review;
    },
    (e) => {
      e.captures[1].trigger = "gmail";
    },
    (e) => {
      e.captures[1].before[0].next = 50;
    },
    (e) => {
      e.captures[1].replay.added = 1;
    },
    (e) => {
      e.captures[1].after[0].error = 401;
    },
    (e) => {
      e.captures[1].after[0].digest = "d".repeat(64);
    },
    (e) => {
      e.captures[1].request.rows[0].Detail = '{"rent":1300}';
    },
    (e) => {
      e.captures[1].after[0].rows[0].Detail = '{"rent":1300}';
    },
    (e) => {
      e.captures[1].status.mode = "probe";
    },
    (e) => {
      e.captures[1].time = time + 20;
    },
    (e) => {
      e.captures.pop();
    },
  ];
  for (const change of cases) {
    const input = evidence();
    change(input);
    expect(() => auditActors(input, time + 1)).toThrow(/Invalid/);
  }
});
