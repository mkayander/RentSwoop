import type { SearchPolicy } from "@rentswoop/housing";
import type { Ranked } from "@rentswoop/housing/ranking";
import { assessHome, type CheckSample } from "@rentswoop/housing/top";
import { classifyObservation } from "@rentswoop/housing/observation";
import { verifiedWindow } from "@rentswoop/housing/verified";
import { listingMedia } from "../src/listing-media.ts";
import { validateObservation } from "./recheck.ts";

type Run = { version: 1; startedAt: string; observations: CheckSample[] };
export function readRun(input: unknown, now: number) {
  const run = input as Run;
  const start = Date.parse(run?.startedAt);
  if (
    run?.version !== 1 ||
    !Number.isFinite(start) ||
    new Date(start).toISOString() !== run.startedAt ||
    start > now ||
    start < now - 86400000 ||
    !Array.isArray(run.observations) ||
    run.observations.length > 50
  )
    throw Error("Invalid observation run");
  const pages = new Set<string>(),
    ids = new Set<string>();
  for (const s of run.observations) {
    if (
      validateObservation(s, now) < start ||
      (s.moveInDate !== undefined &&
        (typeof s.moveInDate !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(s.moveInDate) ||
          !Number.isFinite(Date.parse(s.moveInDate)) ||
          new Date(s.moveInDate).toISOString().slice(0, 10) !==
            s.moveInDate)) ||
      s.status < 0 ||
      s.status > 599 ||
      Object.keys(s).some(
        (k) =>
          ![
            "page",
            "providerId",
            "observed",
            "observedId",
            "status",
            "destination",
            "rent",
            "moveInDate",
            "rental",
            "areaMatches",
            "layoutMatches",
            "notice",
            "attempt",
            "retryAfterSeconds",
            "fees",
            "parking",
            "restriction",
            "terms",
            "garage",
            "estimates",
          ].includes(k),
      )
    )
      throw Error("Invalid current observation");
    for (const ref of [
      s,
      ...(s.terms?.aliases ?? []).filter((a) => a.confirmed),
    ]) {
      if (pages.has(ref.page) || ids.has(ref.providerId))
        throw Error("Overlapping homes");
      pages.add(ref.page);
      ids.add(ref.providerId);
    }
  }
  return run;
}

type Context = {
  now: number;
  since: number;
  policy: SearchPolicy;
  limit: number;
  details: boolean;
  source: "fixture" | "notion";
  mode: string;
  complete: boolean;
  busy: Set<string>;
};
export function checkedReport(rows: Ranked[], run: Run, ctx: Context) {
  const { now, since, policy, limit, details, complete } = ctx;
  const samples = new Map(run.observations.map((s) => [s.page, s]));
  const byPage = new Map<string, Ranked>();
  const byListing = new Map<string, Ranked>();
  const duplicates = new Set<string>();
  for (const x of rows) {
    const page = x.row.id.replaceAll("-", "").toLowerCase();
    if (byPage.has(page)) duplicates.add(page);
    byPage.set(page, x);
    byListing.set(x.id, x);
  }
  const results = [];
  // Iterate the refreshed ranking, never zip it with a previous plan.
  for (const x of rows) {
    const page = x.row.id.replaceAll("-", "").toLowerCase();
    const s = samples.get(page);
    if (!s || s.providerId !== x.id) continue;
    if (duplicates.has(page) || x.blockers.includes("duplicate"))
      throw Error("Ambiguous home");
    const holds: string[] = [];
    // A withdrawn copy does not withdraw the primary. Confirmed copies
    // can still carry household restrictions or an outstanding safety hold.
    const aliasHolds = (s.terms?.aliases ?? []).flatMap(
      ({ page, providerId, confirmed }) => {
        if (!confirmed) return [];
        const other = byPage.get(page);
        const reasons: string[] = [];
        if (
          duplicates.has(page) ||
          other !== byListing.get(providerId) ||
          other?.blockers.includes("duplicate")
        ) {
          reasons.push("alias_identity");
        } else if (other) {
          if (ctx.busy.has(page)) reasons.push("review_in_progress");
          if (other.blockers.includes("pets_forbidden"))
            reasons.push("pets_forbidden");
          for (const risk of other.risks)
            if (
              [
                "safety",
                "contract",
                "company",
                "habitability",
                "conflict",
              ].includes(risk) ||
              (policy.requirePets && risk === "pets")
            )
              reasons.push(risk);
        }
        holds.push(...reasons);
        return reasons.length ? [{ page, providerId, reasons }] : [];
      },
    );
    const url = listingMedia(x.row, page, x.id).listing;
    if (!url) holds.push("invalid_link");
    if (verifiedWindow(x.row, since, now) !== "current")
      holds.push("outside_window");
    if (ctx.busy.has(page)) holds.push("review_in_progress");
    if (!complete) holds.push("incomplete_coverage");
    const result = assessHome(x, s, policy, now, holds);
    results.push({ ...result, url, aliasHolds });
    samples.delete(page);
  }
  if (complete && samples.size) throw Error("Refresh exact observation keys");
  const qualifying = results.filter((x) => x.group === "qualified");
  const ranked = qualifying.slice(0, limit);
  const borderline = results.filter((x) => x.group === "borderline");
  const unverified = results.filter((x) => x.group === "unverified");
  const unmatchedWarnings = [...samples.values()]
    .filter((s) => classifyObservation(s).outcome === "suspicious")
    .map(({ page, providerId }) => ({ page, providerId }));
  const reasons: Record<string, number> = {};
  if (unmatchedWarnings.length)
    reasons.do_not_contact = unmatchedWarnings.length;
  for (const result of results)
    for (const reason of result.reasons)
      reasons[reason] = (reasons[reason] ?? 0) + 1;
  return {
    mode: ctx.mode,
    source: ctx.source,
    complete,
    startedAt: run.startedAt,
    requested: limit,
    inventory: complete ? rows.length : null,
    observations: run.observations.length,
    unchecked: complete ? rows.length - results.length : null,
    unmatched: samples.size,
    qualified: qualifying.length,
    returned: ranked.length,
    shortfall: complete ? limit - ranked.length : null,
    borderlineCount: borderline.length,
    unverifiedCount: unverified.length,
    reasons,
    ...(details ? { ranked, borderline, unverified, unmatchedWarnings } : {}),
  };
}
