import { test, expect } from "vitest";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import { previewMetrics } from "../scripts/preview-metrics.ts";

const now = Date.parse("2026-03-08T12:00:00Z");
const since = Date.parse("2026-03-01T12:00:00Z");
function row(
  date: string,
  check = "Blocked",
  extra: Apartment["properties"] = {},
): Apartment {
  return {
    id: "private",
    url: "private",
    properties: {
      Stage: { select: { name: "New" } },
      Check: { select: { name: check } },
      "First seen": { date: { start: date } },
      ...extra,
    },
  };
}
test("a date-only row expires at UTC midnight before a weekly review", () => {
  const rows = [row("2026-03-02")];
  const report = previewMetrics(rows, defaultPolicy, since, now);
  expect(report.blocked.expiring).toBe(1);
  expect(
    previewMetrics(rows, defaultPolicy, since, Date.parse("2026-03-09T08:00Z"))
      .active.total,
  ).toBe(0);
});
test("sample boundaries account for invalid and future dates, setup and inactive rows", () => {
  const rows = [
    "2026-03-01T12:00Z",
    "2026-03-01T11:59Z",
    "2026-03-02T12:00Z",
    "2026-03-02T12:01Z",
    "2026-03-09",
    "invalid",
    "2026-02-30",
  ].map((date) => row(date));
  rows.push({ ...rows[0], archived: true });
  const report = previewMetrics(rows, defaultPolicy, since, now);
  expect(report.excluded).toEqual({
    invalidDate: 2,
    future: 1,
    beforeCutoff: 1,
    inactive: 1,
  });
  expect(report.active).toMatchObject({ total: 3, expiring: 2 });
  expect(
    previewMetrics(rows, defaultPolicy, Date.parse("2026-03-02T12:00Z"), now)
      .active.total,
  ).toBe(2);
  expect(JSON.stringify(report)).not.toMatch(/private|2026-/);
  expect(previewMetrics([], defaultPolicy, since, now).active.total).toBe(0);
});
test("missing evidence remains distinct from explicit zeros and parking conflicts", () => {
  const zero = { number: 0 },
    date = "2026-03-04";
  const rows = [
    row(date),
    row(date, "Pending", { Fees: zero, Parking: zero, "Office transit": zero }),
    row(date, "Verified", {
      Garage: { select: { name: "Included" } },
      Fees: zero,
      Beds: zero,
      Useful: zero,
      "Photo URL": { url: "private" },
    }),
    row(date, "Verified", {
      Garage: { select: { name: "Conflict" } },
      Parking: zero,
      Fees: zero,
      Score: zero,
    }),
  ];
  const report = previewMetrics(
    rows,
    { ...defaultPolicy, officeMinutes: null, beachMinutes: null },
    since,
    now,
  );
  expect(report.active).toMatchObject({
    total: 4,
    verified: 2,
    missingVerifiedScore: 1,
    office: {
      carMissing: 4,
      transitMissing: 3,
      bothMissing: 3,
      requiredMissing: 0,
    },
    beach: { bothMissing: 4, requiredMissing: 1 },
    bedsMissing: 3,
    areaMissing: 3,
    photoMissing: 3,
    feesZero: 3,
    feesMissing: 1,
    parkingMissing: 1,
    parkingIncluded: 1,
    parkingZero: 1,
    parkingConflict: 1,
    partialCost: 1,
  });
  expect(report.pending).toMatchObject({
    total: 1,
    missingVerifiedScore: 0,
    beach: { requiredMissing: 1 },
  });
  expect(report.blocked).toMatchObject({
    total: 1,
    office: { bothMissing: 1 },
    beach: { bothMissing: 1 },
  });
});
