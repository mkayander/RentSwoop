import { expect, test } from "vitest";
import { capacity } from "../scripts/hosted-capacity.ts";
test("synthetic headroom calculation fails closed on unknown, stale and peak evidence", () => {
  const now = Date.now(),
    phase = {
      reads: 400000,
      writes: 10000,
      queries: 20,
      requests: 500,
      accountBytes: 20000000,
      databaseBytes: 10000000,
      external: 30,
      cpuP95Ms: 3,
      cpuP99Ms: 5,
      cpuMaxMs: 7,
      samples: 200,
    };
  const report = {
    hosted: true,
    measuredAt: now,
    storageDays: 120,
    payloadDays: 60,
    steady: phase,
    peak: phase,
    recovery: phase,
  };
  expect(capacity(report, now)).toMatchObject({
    headroom: true,
    peak: { external: 0.6 },
  });
  for (const item of [
    undefined,
    null,
    {},
    { ...report, hosted: false },
    { ...report, storageDays: null },
    { ...report, payloadDays: 30 },
    { ...report, steady: null },
    { ...report, measuredAt: now - 86400001 },
    ...[
      { queries: 800 },
      { reads: 4000000 },
      { cpuP99Ms: 9 },
      { samples: 90 },
      { accountBytes: null },
      { accountBytes: 123 },
      { writes: -1 },
    ].map((delta) => ({ ...report, peak: { ...phase, ...delta } })),
  ])
    expect(capacity(item, now).headroom).toBe(false);
});

test("raw hosted samples preserve external account totals and retain CPU outliers", () => {
  const now = Date.now();
  const phase = (first: number) => ({
    reads: 10000,
    writes: 200,
    requests: 700,
    accountBytes: 2e7,
    databaseBytes: 1e7,
    invocations: Array.from({ length: 100 }, (_, i) => ({
      sequence: first + i,
      at: now - i,
      cpuMs: (100 - i) / 20,
      queries: (i % 9) + 1,
      external: i % 3,
      reads: 7,
      writes: 1,
    })),
  });
  const report = {
    hosted: true,
    measuredAt: now,
    storageDays: 90,
    payloadDays: 40,
    steady: phase(0),
    peak: phase(100),
    recovery: phase(200),
  };
  expect(capacity(report, now)).toMatchObject({
    headroom: true,
    steady: { reads: 0.002, queries: 0.009 },
    observations: {
      peak: {
        samples: 100,
        cpuP95Ms: 4.75,
        cpuP99Ms: 4.95,
        cpuMaxMs: 5,
        external: 2,
        queries: 9,
        sampledReads: 700,
        sampledWrites: 100,
      },
    },
  });
  const peak = report.peak;
  for (const patch of [
    { reads: 699 },
    { writes: 99 },
    { requests: 99 },
    { samples: 100 },
    { invocations: peak.invocations.slice(1) },
    { invocations: null },
    { cpuP99Ms: 0.1 },
  ]) {
    expect(
      capacity({ ...report, peak: { ...peak, ...patch } }, now).headroom,
    ).toBe(false);
  }
  for (const patch of [
    { sequence: 1 },
    { at: now + 1 },
    { at: now - 86400001 },
    { queries: 0 },
    { queries: 800 },
    { external: 40 },
    { writes: -1 },
    { reads: 1.5 },
    { cpuMs: 8 },
    { cpuMs: NaN },
  ]) {
    const changed = structuredClone(report);
    Object.assign(changed.peak.invocations[0], patch);
    expect(capacity(changed, now).headroom).toBe(false);
  }
  expect(capacity(report, NaN).headroom).toBe(false);
  expect(capacity({ ...report, hosted: false }, now).headroom).toBe(false);
  expect(JSON.stringify(capacity(report, now))).not.toContain("sequence");
});
