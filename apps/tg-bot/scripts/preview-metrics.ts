import type { Apartment, SearchPolicy } from "@rentswoop/housing";

import {
  nextAction,
  recoveryActions,
  type RecoveryAction,
} from "@rentswoop/housing/recovery";

const day = 86_400_000;

function cohort() {
  return {
    actions: Object.fromEntries(
      recoveryActions.map((code) => [code, { total: 0, expiring: 0 }]),
    ) as Record<RecoveryAction, { total: number; expiring: number }>,
    total: 0,
    expiring: 0,
    verified: 0,
    missingVerifiedScore: 0,
    office: {
      carMissing: 0,
      transitMissing: 0,
      bothMissing: 0,
      requiredMissing: 0,
    },
    beach: {
      carMissing: 0,
      transitMissing: 0,
      bothMissing: 0,
      requiredMissing: 0,
    },
    bedsMissing: 0,
    areaMissing: 0,
    photoMissing: 0,
    feesMissing: 0,
    feesZero: 0,
    parkingMissing: 0,
    parkingZero: 0,
    parkingIncluded: 0,
    parkingConflict: 0,
    partialCost: 0,
  };
}

/** Counts overlap. Each cohort uses its own total, except score gaps use verified.
 * Active includes Pending and Blocked. Exclusions partition only the supplied sample.
 * No per-listing data is retained. */
export type PreviewMetrics = {
  sampled: number;
  excluded: {
    inactive: number;
    invalidDate: number;
    future: number;
    missingDate: number;
    stale: number;
    beforeSetup: number;
  };
  active: ReturnType<typeof cohort>;
  pending: ReturnType<typeof cohort>;
  blocked: ReturnType<typeof cohort>;
};

function record(
  c: ReturnType<typeof cohort>,
  row: Apartment,
  policy: SearchPolicy,
  expiring: boolean,
  action: RecoveryAction,
) {
  const p = row.properties;
  const check = p.Check?.select?.name;
  c.total++;
  c.actions[action].total++;
  if (expiring) {
    c.expiring++;
    c.actions[action].expiring++;
  }
  if (check === "Verified") {
    c.verified++;
    if (p.Score?.number == null) c.missingVerifiedScore++;
  }
  for (const destination of ["Office", "Beach"] as const) {
    const office = destination === "Office";
    const route = office ? c.office : c.beach;
    const car = p[destination + " car"]?.number == null;
    const transit = p[destination + " transit"]?.number == null;
    if (car) route.carMissing++;
    if (transit) route.transitMissing++;
    if (car && transit) {
      route.bothMissing++;
      const required = office
        ? policy.officeMinutes !== null
        : policy.beachMinutes !== null ||
          (check === "Pending" && policy.earlyBeachMinutes !== null);
      if (required) route.requiredMissing++;
    }
  }
  if (p.Beds?.number == null) c.bedsMissing++;
  if (p.Useful?.number == null) c.areaMissing++;
  if (!p["Photo URL"]?.url?.trim()) c.photoMissing++;
  const fees = p.Fees?.number;
  const parking = p.Parking?.number;
  const garage = p.Garage?.select?.name;
  if (fees == null) c.feesMissing++;
  else if (fees === 0) c.feesZero++;
  const unknownParking =
    garage !== "Included" && garage !== "Conflict" && parking == null;
  if (garage === "Included") c.parkingIncluded++;
  else if (garage === "Conflict") c.parkingConflict++;
  else if (unknownParking) c.parkingMissing++;
  else if (parking === 0) c.parkingZero++;
  if (fees == null || unknownParking) c.partialCost++;
}

/** since and now are UTC milliseconds. Expiry is inclusive through First seen + 7 days. */
export function previewMetrics(
  rows: readonly Apartment[],
  policy: SearchPolicy,
  since: number,
  now: number,
): PreviewMetrics {
  const excluded = {
    inactive: 0,
    invalidDate: 0,
    future: 0,
    missingDate: 0,
    stale: 0,
    beforeSetup: 0,
  };
  const active = cohort(),
    pending = cohort(),
    blocked = cohort();
  for (const row of rows) {
    const p = row.properties;
    if (
      row.archived ||
      row.in_trash ||
      !["New", "Review", "Shortlist"].includes(p.Stage?.select?.name ?? "")
    ) {
      excluded.inactive++;
      continue;
    }
    const date = p["First seen"]?.date?.start ?? "";
    if (!date) {
      excluded.missingDate++;
      continue;
    }
    const first = Date.parse(date);
    const calendar = date.slice(0, 10);
    if (
      !Number.isFinite(first) ||
      !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(date) ||
      new Date(calendar).toISOString().slice(0, 10) !== calendar
    )
      excluded.invalidDate++;
    else if (first > now) excluded.future++;
    else if (first < now - 7 * day) excluded.stale++;
    else if (first < since) excluded.beforeSetup++;
    else {
      const expiring = first + 7 * day - now <= day;
      const action = nextAction(row, since, policy);
      record(active, row, policy, expiring, action);
      const check = p.Check?.select?.name;
      if (check === "Pending") record(pending, row, policy, expiring, action);
      if (check === "Blocked") record(blocked, row, policy, expiring, action);
    }
  }
  return { sampled: rows.length, excluded, active, pending, blocked };
}
