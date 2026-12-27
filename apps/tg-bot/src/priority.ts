import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import { verificationPlan, reviewerBrief } from "@rentswoop/housing/planner";
import {
  collect,
  rankedInventory,
  reviewRecords,
  type loadEvidence,
} from "./evidence.ts";
import { apartments, scanCutoff } from "./scan-query.ts";
import type { Env } from "./transport.ts";

export function planningInputs(
  evidence: Awaited<ReturnType<typeof loadEvidence>> | undefined,
  since: number,
  now: number,
) {
  if (evidence?.status !== "ok")
    return { since, now, complete: evidence === undefined };
  const { busy, busyListings, providerStops, validation } = evidence;
  return {
    now,
    since,
    busy,
    busyListings,
    providerStops,
    complete:
      validation.rejected ===
      validation.reasons.source + validation.reasons.terms,
  };
}

export async function prioritySnapshot(
  e: Env,
  active: Apartment[],
  now: number,
  submitting = false,
) {
  const policy = e.SEARCH_POLICY ?? defaultPolicy;
  const records = await reviewRecords(e).catch((error: unknown) => {
    if (submitting) throw error;
    return undefined;
  });
  const evidence = records && collect(active, records, now);
  const inputs = planningInputs(evidence, scanCutoff(e.START, now), now);
  const reservations = submitting
    ? []
    : (
        await e.DB.prepare(
          "SELECT batch,page,listing FROM verification_requests WHERE terminal IS NULL ORDER BY page",
        ).all<{ batch: string; page: string; listing: string }>()
      ).results;
  for (const entry of reservations) {
    inputs.busy?.add(entry.page);
    inputs.busyListings?.add(entry.listing);
  }
  const ranked = evidence
    ? await rankedInventory(e, active, policy, now, evidence)
    : [];
  const plan = verificationPlan(ranked, policy, {
    ...inputs,
    complete: !!records && inputs.complete,
  });
  return {
    plan,
    // Use request keys, states and timestamps even for open rows outside
    // this shortlist. Ranking attributes protect against a stale term edit.
    revision: [
      plan.priorities,
      plan.priorities.map((p) => {
        const { row, ...facts } = ranked.find((x) => x.id === p.listing)!;
        // Refreshed media URLs must not invalidate an unchanged decision.
        return [
          facts,
          row.properties.URL?.url,
          row.properties.Stage?.select?.name,
        ];
      }),
      reservations,
      records?.map((r) => [
        r.created_time,
        r.properties.Request,
        r.properties.State,
        r.properties.Apartment,
        r.properties["Listing ID"],
        r.properties.Result,
      ]),
    ],
  };
}

// A plan never becomes permanent authority to revisit a source. Re-evaluate
// once per submission group. No changes to D1, queue properties or Result.
export async function priorityNotes(e: Env) {
  const active = await apartments(e, false, true, "optional");
  const { plan } = await prioritySnapshot(e, active, Date.now(), true);
  return (page: string, listing: string) =>
    reviewerBrief(
      plan.items.find((x) => x.page === page && x.listing === listing),
    );
}
