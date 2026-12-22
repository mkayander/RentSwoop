import { test, expect } from "vitest";
import { observationPlan, observations } from "../scripts/observations.ts";
import { plan, report } from "../scripts/pilot.ts";
const setup = () =>
  observationPlan({
    zone: "Europe/Madrid",
    start: "2026-03-29",
    days: 1,
    daily: [
      { time: "02:30", kind: "discovery" },
      { time: "12:00", kind: "combined" },
      { time: "14:00", kind: "discovery" },
      ...["05", "06", "07", "08"].map((h) => ({
        time: h + ":00",
        kind: "queue" as const,
      })),
    ],
    weekly: { time: "20:00", weekday: 0 },
  });
const now = Date.parse("2026-04-04");
test("DST gap, late retry, later mail, distinct units and queue-only checks", () => {
  const ledger = setup();
  ledger.baselineComplete = true;
  const [first, second, third] = Object.values(ledger.runs);
  expect(first.scheduled).toBe("2026-03-29T01:30:00.000Z");
  Object.assign(first, { status: "unavailable", reason: "allowance" });
  expect(observations(ledger, now)).toMatchObject({
    scheduled: 3,
    complete: 0,
    incremental: null,
  });
  for (const r of Object.values(ledger.runs)) {
    const started = new Date(Date.parse(r.scheduled) + 60000).toISOString();
    Object.assign(r, {
      started,
      finished: new Date(Date.parse(started) + 120000).toISOString(),
      before: 1,
      after: 0,
      status: "complete",
      minutes: 1,
      reason: "",
    });
  }
  first.hits = [{ alias: "flat1", at: first.started! }];
  second.hits = [
    { alias: "flat1", at: second.started! },
    { alias: "flat2", at: second.started! },
    { alias: "flat3", at: second.started!, uncertain: true },
  ];
  ledger.mail.push({ alias: "flat1", at: "2026-03-30T00:00:00.000Z" });
  expect(observations(ledger, now)).toMatchObject({
    scheduled: 3,
    complete: 3,
    unique: 2,
    laterEmail: 1,
    incremental: 1,
    minutes: 3,
    unresolved: 1,
  });
  expect(observations(ledger, Date.parse("2026-03-31"))).toMatchObject({
    decision: "pending",
    incremental: null,
  });
  Object.assign(third, { status: "partial", reason: "blocked" });
  expect(observations(ledger, now)).toMatchObject({
    blockedShare: 1 / 3,
    decision: "adjust",
  });
  ledger.displacedVerification = true;
  expect(observations(ledger, now).decision).toBe("stop");
});
test("reject extra occurrence and maintain v1 replay", () => {
  const data = setup();
  data.runs.retry = Object.values(data.runs)[0];
  expect(() => observations(data, now)).toThrow("Invalid observation ledger");
  const old = plan("2026-01-07T18:00:00+03:00", 3);
  expect(report(old, now)).toEqual({
    decision: "adjust",
    closeAt: "2026-01-22T15:00:00.000Z",
    scheduled: 12,
    completed: 0,
    weekly: 0,
    missed: 0,
    pending: 14,
    minutes: 0,
    incremental: 0,
    perHour: null,
    backlogGrowth: false,
  });
});
test("an expanded weekly run replaces the daily search and a repeated hour runs once", () => {
  const data = observationPlan({
    zone: "Europe/Madrid",
    start: "2026-10-25",
    days: 2,
    daily: [
      { time: "02:30", kind: "combined" },
      { time: "18:00", kind: "discovery" },
    ],
    weekly: { time: "18:00", weekday: 0 },
  });
  expect(Object.values(data.runs)[0].scheduled).toBe(
    "2026-10-25T00:30:00.000Z",
  );
  expect(observations(data, now)).toMatchObject({ scheduled: 3, weeklyDue: 1 });
});
