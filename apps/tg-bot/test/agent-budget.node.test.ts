import { DatabaseSync } from "node:sqlite";
import { expect, test, vi, afterEach } from "vitest";
import { assistant, type AgentCandidate } from "../scripts/assistant.ts";
import { budget, settle } from "../scripts/agent-budget.ts";
const now = Date.UTC(2026, 1, 1),
  minute = 60000,
  hour = 60 * minute;
const limits = { minutes: 60, batch: 2, daily: 3, available: true };
const a = {
  page: "a",
  listing: "demo:1",
  basis: { rent: 1000 },
  deadline: now + 12 * hour,
  brief: "terms",
};
const b = { ...a, page: "b", listing: "demo:2" };
const c = { ...a, page: "c", listing: "demo:3" };
afterEach(() => vi.unstubAllGlobals());
test("no endpoint needed for a ranked preview or local deduplication", async () => {
  const fetch = vi.fn<() => never>(() => {
    throw Error("offline");
  });
  vi.stubGlobal("fetch", fetch);
  let rows: AgentCandidate[] = [];
  const report = await assistant(["verify", "--limit", "1"], now, (r) => {
    rows = r;
  });
  expect(report.verificationPlan?.complete).toBe(true);
  expect(rows.length).toBeGreaterThan(1);
  const db = new DatabaseSync(":memory:");
  const result = budget(db, [...rows, ...rows], limits, now);
  expect(result).toMatchObject({
    eligible: rows.length,
    runsPerDay: 24,
    maxReviewsPerDay: 3,
    tokens: null,
    providerCost: null,
  });
  expect(result.jobs[0].listing).toBe(
    report.verificationPlan?.details?.[0].listing,
  );
  expect(fetch).not.toHaveBeenCalled();
  db.close();
});
test("atomic daily reservations, lost reply, known failure, unchanged and relisted homes", () => {
  const db = new DatabaseSync(":memory:");
  const rows = [a, a, b, c];
  expect(() => budget(db, [a, { ...a, basis: 2 }], limits, now, true)).toThrow(
    /Invalid/,
  );
  const first = budget(db, rows, limits, now, true);
  expect(first).toMatchObject({
    eligible: 3,
    pending: 1,
    usedBefore: 0,
    nextEligibleAt: now + hour,
  });
  expect(first.jobs.map((j) => j.listing)).toEqual([a.listing, b.listing]);
  expect(budget(db, rows, limits, now, true)).toMatchObject({
    reason: "cadence",
    jobs: [],
    waiting: 2,
  });
  for (let i = 0; i < 2; i++) settle(db, first.jobs[0].ticket!, "done");
  expect(() => settle(db, first.jobs[0].ticket!, "retry")).toThrow(/Invalid/);
  expect(budget(db, rows, limits, now + hour)).toMatchObject({
    cached: 1,
    waiting: 1,
    jobs: [{ listing: c.listing }],
  });
  settle(db, first.jobs[1].ticket!, "retry");
  const changed = { ...a, basis: { rent: 1200 } };
  const next = budget(db, [changed, b, c], limits, now + hour, true);
  expect(next).toMatchObject({
    cached: 0,
    jobs: [{ listing: a.listing }],
    pending: 2,
  });
  expect(budget(db, rows, limits, now + 2 * hour, true)).toMatchObject({
    reason: "quota",
    jobs: [],
    pending: 3,
  });
  expect(
    budget(
      db,
      [{ ...a, page: "new", deadline: now + 48 * hour }],
      limits,
      now + 24 * hour,
      true,
    ).jobs,
  ).toHaveLength(1);
  db.close();
});
test("holds on unknown intake, outage, invalid budget and stale work", () => {
  const db = new DatabaseSync(":memory:");
  expect(budget(db, undefined, limits, now, true)).toMatchObject({
    reason: "incomplete",
    eligible: null,
    jobs: [],
  });
  expect(
    budget(db, [a], { ...limits, available: false }, now, true),
  ).toMatchObject({ reason: "offline", pending: 1, jobs: [] });
  expect(budget(db, [a], { ...limits, daily: 0 }, now, true).reason).toBe(
    "quota",
  );
  expect(() => budget(db, [a], { ...limits, batch: NaN }, now)).toThrow(
    /Invalid/,
  );
  expect(budget(db, [a], limits, a.deadline, true).jobs).toHaveLength(0);
  db.close();
});
test("an explicit household requires preview and cannot inherit another ledger", () => {
  const db = new DatabaseSync(":memory:");
  expect(() => budget(db, [a], limits, now, true, "one")).toThrow(/Invalid/);
  budget(db, [a], limits, now, false, "one");
  expect(() => budget(db, [a], limits, now, true, "two")).toThrow(/Invalid/);
  expect(budget(db, [a], limits, now, true, "one").jobs).toHaveLength(1);
  db.close();
});

test("warns before quota and cadence block eligibility, keeps unresolved work after expiry", () => {
  const db = new DatabaseSync(":memory:");
  const caps = { ...limits, daily: 1 };
  const preview = budget(db, [a, b], caps, now);
  expect(preview).toMatchObject({
    remainingToday: 1,
    nextEligibleAt: now,
    afterSelection: now + 24 * hour,
    expiringBeforeNext: 1,
    earliestDeferredDeadline: b.deadline,
  });
  expect(preview.recovery).toContain("compare_current_evidence_manually");
  const reserved = budget(db, [a, b], caps, now, true);
  expect(reserved).toMatchObject({
    remainingToday: 0,
    nextEligibleAt: now + 24 * hour,
    usedBefore: 0,
  });
  const past = budget(db, [a, a, b], caps, a.deadline);
  expect(past).toMatchObject({
    eligible: 0,
    pending: 0,
    expired: 2,
    unresolvedBefore: 1,
  });
  expect(past.recovery).toContain("reconcile_unconfirmed_tickets");
  expect(past.recovery).toContain("refresh_expired_evidence");
  const disabled = budget(db, [a], { ...limits, daily: 0 }, now);
  expect(disabled.nextEligibleAt).toBeNull();
  expect(disabled.recovery).toContain("manual_only_until_budget_enabled");
  const offline = budget(db, [b], { ...limits, available: false }, now);
  expect(offline.afterSelection).toBeNull();
  expect(offline.recovery).toContain("restore_original_agent_access");
  expect(budget(db, undefined, limits, now).recovery).toContain(
    "refresh_complete_inventory_and_holds",
  );
  db.close();
});
test("synthetic comparison isolates quota and cache effects with outbound requests denied", async () => {
  const denied = vi.fn<() => never>(() => {
    throw Error("offline");
  });
  vi.stubGlobal("fetch", denied);
  const { compare } = await import("../scripts/agent-budget-comparison.ts");
  const config = { minutes: 360, batch: 3, daily: 6 };
  const report = compare(config);
  expect(report).toMatchObject({
    modelCalls: 0,
    hostingRequests: 0,
    providerCost: null,
    tokens: null,
  });
  const s = report.scenarios;
  for (const name of ["duplicate", "unchanged"]) {
    expect(s[name].perInput.simulatedReviews).toBe(4);
    expect(s[name].budgeted).toMatchObject({
      simulatedReviews: 2,
      manualReadbacks: 0,
      missedByDeadline: 0,
    });
  }
  for (const name of ["changed", "relisted"])
    expect(s[name].budgeted).toMatchObject({
      simulatedReviews: 2,
      missedByDeadline: 0,
    });
  expect(s.outage.budgeted.missedByDeadline).toBe(1);
  expect(s.uncertain.budgeted).toMatchObject({
    manualReadbacks: 1,
    simulatedReviews: 1,
    missedByDeadline: 0,
  });
  expect(s.expiry.budgeted.missedByDeadline).toBe(1);
  expect(s.expiry.perInput.missedByDeadline).toBe(0);
  expect(s.reset.budgeted.missedByDeadline).toBe(0);
  expect(
    compare({ ...config, batch: 4 }).scenarios.expiry.budgeted.missedByDeadline,
  ).toBe(0);
  expect(
    compare({ ...config, daily: 0 }).scenarios.expiry.budgeted.missedByDeadline,
  ).toBe(4);
  expect(denied).not.toHaveBeenCalled();
});
test("reservations bind the last complete preview's caps and offline state, including a ledger upgrade", () => {
  const db = new DatabaseSync(":memory:");
  budget(db, [a], limits, now, false, "owner");
  for (const change of [{ minutes: 5 }, { batch: 3 }, { daily: 6 }])
    expect(() =>
      budget(db, [a], { ...limits, ...change }, now, true, "owner"),
    ).toThrow(/Invalid/);
  expect(() => budget(db, [a], limits, now, true)).toThrow(/Invalid/);
  const offline = { ...limits, available: false };
  budget(db, [a], offline, now, false, "owner");
  expect(budget(db, [a], offline, now, true, "owner").jobs).toEqual([]);
  budget(db, undefined, limits, now, false, "owner");
  expect(() => budget(db, [a], limits, now, true, "owner")).toThrow(/Invalid/);
  expect(budget(db, [a], limits, now, false, "owner").usedBefore).toBe(0);
  expect(budget(db, [a], limits, now, true, "owner").jobs).toHaveLength(1);
  db.exec("DROP TABLE preview");
  expect(() => budget(db, [b], limits, now + hour, true, "owner")).toThrow(
    /Invalid/,
  );
  expect(budget(db, [b], limits, now + hour, false, "owner").usedBefore).toBe(
    1,
  );
  db.close();
});
