import { freshReview } from "@rentswoop/housing/evidence";
import {
  eligibilityBlockers,
  type SearchPolicy,
  type Apartment,
} from "@rentswoop/housing";
import type { Ranked } from "@rentswoop/housing/ranking";
import { verifiedWindow } from "@rentswoop/housing/verified";
import type { loadEvidence } from "../src/evidence.ts";

type Snapshot = Awaited<ReturnType<typeof loadEvidence>>;
export function preparation(
  picks: Ranked[],
  policy: SearchPolicy,
  now: number,
  since: number,
  limit: number,
  details: boolean,
) {
  const records = [];
  for (const x of picks) {
    if (
      x.check !== "Verified" ||
      x.conflict ||
      verifiedWindow(x.row, since, now) !== "current"
    )
      continue;
    const missing = eligibilityBlockers(x.row, since, policy);
    if (
      !missing.length ||
      !missing.every((k) =>
        ["score_missing", "office_missing", "beach_missing"].includes(k),
      )
    )
      continue;
    // The snapshot clock never changes the age of a review. Route modes,
    // direction and time windows cannot be inferred from a review range.
    records.push({
      page: x.row.id,
      listing: x.id,
      observed: new Date(now).toISOString(),
      origins: [],
      routes: {},
      score: null,
      context: {
        missing,
        reviewedAt: x.review ? new Date(x.review.at).toISOString() : null,
        estimatedMinutes: x.review?.estimates ?? {},
        risks: x.risks,
      },
    });
    if (records.length === limit) break;
  }
  return details
    ? { version: 1, records }
    : {
        selected: records.length,
        withEstimates: records.filter(
          (r) => Object.keys(r.context.estimatedMinutes).length,
        ).length,
      };
}

export function shadowReport(
  candidates: Apartment[],
  snapshot: Snapshot,
  setupKnown: boolean,
  now: number,
) {
  const ok = snapshot.status === "ok";
  const latest = [...snapshot.reviews.values()].filter(
    (r) => r.format === "rs2",
  );
  const fresh = latest.filter((r) => freshReview(r, now));
  const reasons = { safety: 0, withdrawal: 0, both: 0 };
  if (ok)
    for (const row of candidates) {
      const hold = snapshot.reason(row);
      if (hold) reasons[hold]++;
    }
  const held = ok ? reasons.safety + reasons.withdrawal + reasons.both : null;
  return {
    setupKnown,
    matches: candidates.length,
    held,
    holdReasons: ok ? reasons : null,
    deferred: ok ? 0 : candidates.length,
    activeRS2: ok ? latest.length : null,
    freshRS2: ok ? fresh.length : null,
    activeWithdrawals: ok ? snapshot.withdrawals.size : null,
    assessment: !ok
      ? "queue_unavailable"
      : snapshot.invalid
        ? "inspect_invalid"
        : !latest.length
          ? "await_rs2"
          : !fresh.length
            ? "await_fresh_rs2"
            : !setupKnown
              ? "verify_cutoff"
              : !held
                ? "await_matched_withdrawal"
                : "inspect_hold",
  };
}
