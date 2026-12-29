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
