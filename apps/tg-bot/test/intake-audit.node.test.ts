import { URL } from "node:url";
import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";
import { auditIntake, type IntakeAuditInput } from "../scripts/intake-audit.ts";

const at = (minutes: number) => new Date(minutes * 60000).toISOString();
function fixture(): IntakeAuditInput {
  const receipt = {
    key: "opaque1",
    provider: "idealista",
    received: at(0),
    expectedCards: 2,
    labeled: true,
  };
  return {
    now: at(30),
    observed: [receipt],
    ledger: {
      version: 1,
      mailComplete: true,
      inventoryComplete: true,
      inventory: ["idealista:42"],
      events: [
        {
          ...receipt,
          processed: at(5),
          cards: [
            { position: 0, id: "42", outcome: "imported", reason: "read_back" },
            { position: 1, outcome: "rejected", reason: "policy" },
          ],
        },
      ],
    },
  };
}

test("independent mailbox count exposes trailing omissions and unprocessed labeled or unlabeled messages", () => {
  const data = fixture();
  const mail = data.observed[0];
  const result = auditIntake({
    ...data,
    observed: [
      { ...mail, expectedCards: 3 },
      { ...mail, key: "missing" },
      { ...mail, key: "missing", labeled: false },
      { ...mail, key: "never_seen", labeled: false },
      { ...mail, key: "fresh", received: at(1) },
    ],
  });
  expect(result.summary).toEqual({
    status: "complete",
    observed: 4,
    inFlight: 1,
    completed: 0,
    unresolved: 3,
    newAlerts: 3,
    byReason: { missing_event: 2, incomplete_cards: 1 },
  });
  expect(JSON.stringify(result.summary)).not.toMatch(
    /opaque1|never_seen|idealista/,
  );
  expect(auditIntake({ ...data, observed: [] }).summary).toMatchObject({
    observed: 0,
    unresolved: 0,
    status: "complete",
  });
});

test("partial digest, retries and newly unresolved decisions with stable positions", () => {
  const data = fixture();
  const event = data.ledger.events[0];
  event.cards.pop();
  const result = auditIntake(data);
  expect(result.state).toEqual([
    { key: "opaque1", reason: "incomplete_cards" },
  ]);
  expect(
    auditIntake({ ...data, previous: result.state }).summary.newAlerts,
  ).toBe(0);
  data.ledger.events.unshift({
    ...event,
    processed: at(9),
    cards: [{ position: 1, outcome: "deferred", reason: "review" }],
  });
  const retry = auditIntake({ ...data, previous: result.state });
  expect(retry.summary).toMatchObject({
    newAlerts: 1,
    byReason: { unresolved_card: 1 },
  });
  data.ledger.events.unshift({
    ...event,
    processed: at(10),
    cards: [{ position: 1, outcome: "duplicate", reason: "repeat", id: "42" }],
  });
  const resolved = auditIntake({ ...data, previous: retry.state });
  expect(resolved.summary).toMatchObject({
    completed: 1,
    unresolved: 0,
    newAlerts: 0,
  });
  expect(resolved.state).toEqual([]);
  data.ledger.events.shift();
  expect(
    auditIntake({ ...data, previous: resolved.state }).summary.newAlerts,
  ).toBe(1);
});

test("unknown counts, identity drift and inventory conflicts cannot be masked by labels", () => {
  const data = fixture();
  const m = data.observed[0];
  for (const inventory of [[], ["idealista:42", "idealista:42"]])
    expect(
      auditIntake({ ...data, ledger: { ...data.ledger, inventory } }).summary
        .byReason,
    ).toEqual({ inventory_mismatch: 1 });
  for (const expectedCards of [0, undefined])
    expect(
      auditIntake({ ...data, observed: [{ ...m, expectedCards }] }).summary
        .byReason,
    ).toEqual({ unknown_count: 1 });
  for (const patch of [{ provider: "fotocasa" }, { received: at(-1) }])
    expect(
      auditIntake({ ...data, observed: [{ ...m, ...patch }] }).summary.byReason,
    ).toEqual({ identity_mismatch: 1 });
});

test("incomplete coverage holds prior alerts through outages and reports a single scan failure", () => {
  const data = fixture();
  data.ledger.events = [];
  const old = auditIntake(data);
  for (const flag of ["mailComplete", "inventoryComplete"] as const) {
    const ledger = { ...data.ledger, [flag]: false };
    const stopped = auditIntake({
      ...data,
      ledger,
      previous: old.state,
      observed: [],
    });
    expect(stopped.summary).toMatchObject({
      status: "incomplete",
      unresolved: null,
      completed: null,
      newAlerts: 1,
      byReason: { incomplete_scan: 1 },
    });
    const repeated = auditIntake({ ...data, ledger, previous: stopped.state });
    expect(repeated.summary.newAlerts).toBe(0);
    const restored = auditIntake({ ...data, previous: repeated.state });
    expect(restored.state).toEqual(old.state);
    expect(restored.summary.newAlerts).toBe(0);
  }
});

test("validates the audit window, conflicting bindings, prior alerts and future processing", () => {
  const data = fixture();
  const m = data.observed[0];
  for (const patch of [
    { graceMinutes: -1 },
    { graceMinutes: 1.5 },
    { now: at(2) },
    { observed: [m, { ...m, expectedCards: 3 }] },
    { observed: [{ ...m, received: at(35) }] },
    { observed: [{ ...m, key: "a@example.org" }] },
    { previous: [{ key: "!scan", reason: "missing_event" }] },
  ] as const)
    expect(() => auditIntake({ ...data, ...patch })).toThrow(
      "Invalid intake audit",
    );
});

test("CLI returns redacted aggregate counts by default and state only on explicit request", () => {
  const data = fixture();
  data.ledger.events = [];
  const run = (input: string, ...args: string[]) =>
    spawnSync(process.execPath, ["scripts/intake-audit.ts", ...args], {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      input,
      env: { PATH: process.env.PATH },
    });
  const pub = run(JSON.stringify(data));
  expect(pub.error).toBeUndefined();
  expect(pub.status).toBe(0);
  expect(JSON.parse(pub.stdout)).toEqual(auditIntake(data).summary);
  expect(pub.stdout).not.toContain("opaque1");
  const detailed = run(JSON.stringify(data), "--private");
  expect(JSON.parse(detailed.stdout)).toEqual(auditIntake(data));
  for (const err of [
    run("private malformed data"),
    run(JSON.stringify(data), "--bad"),
  ]) {
    expect(err.status).toBe(1);
    expect(err.stdout).toBe("");
    expect(err.stderr).not.toMatch(/opaque1|private malformed/);
  }
});
