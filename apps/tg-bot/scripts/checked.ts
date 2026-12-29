import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { SearchPolicy } from "@rentswoop/housing";
import type { Ranked } from "@rentswoop/housing/ranking";
import { assessHome, type CheckSample } from "@rentswoop/housing/top";
import { classifyObservation } from "@rentswoop/housing/observation";
import { verifiedWindow } from "@rentswoop/housing/verified";
import { listingMedia } from "../src/listing-media.ts";
import { validateObservation, type recheck } from "./recheck.ts";
import {
  accessHold,
  HistoryError,
  key,
  readHistory,
  validIdentity,
} from "./recheck-history.ts";
import { alternatives, blockedHome, recoverySummary } from "./blocked.ts";

type Run = {
  version: 1;
  startedAt: string;
  observations: CheckSample[];
  previous?: unknown;
  alternatives?: unknown;
};
export class CheckedInputError extends Error {}

function privateInput(path: string) {
  if (!isAbsolute(path)) throw Error();
  const file = statSync(path);
  if (!file.isFile() || file.size > 262144) throw Error();
  const json = readFileSync(path);
  if (json.length > 262144) throw Error();
  return JSON.parse(json.toString("utf8"));
}

// Use the actual recheck report, never a plan, summary or checked ranking.
// Only the history validator can turn its findings into holds.
export function latestHistory(path: string) {
  try {
    const report = privateInput(path) as ReturnType<typeof recheck>;
    if (
      report?.historyVersion !== 1 ||
      typeof report.complete !== "boolean" ||
      !Array.isArray(report.findings) ||
      !Array.isArray(report.references) ||
      !Array.isArray(report.plan) ||
      !report.references.every(validIdentity) ||
      !report.plan.every(validIdentity) ||
      report.references.length !== report.homes ||
      report.findings.filter((f) => f.priority === 0).length !==
        report.do_not_contact ||
      Object.keys(report).some(
        (key) =>
          ![
            "complete",
            "limit",
            "homes",
            "requests",
            "premature",
            "do_not_contact",
            "blockedCount",
            "recoveredInformationCount",
            "recovery",
            "reviewed",
            "unknown",
            "skipped",
            "expired",
            "missing",
            "stale",
            "avoided",
            "backlog",
            "truncated",
            "changes",
            "rechecksPerChange",
            "historyVersion",
            "plan",
            "findings",
            "references",
          ].includes(key),
      )
    )
      throw Error();
    return report;
  } catch {
    throw new HistoryError();
  }
}

export function separateRun(
  options: {
    observations?: string;
    "started-at"?: string;
    history?: string;
    "first-run"?: boolean;
  },
  now: number,
) {
  const {
    observations,
    history,
    "first-run": first,
    "started-at": startedAt,
  } = options;
  if (!observations || !startedAt || (history !== undefined) === !!first)
    throw new CheckedInputError(
      "Supply --observations and --started-at with either --history or --first-run.",
    );
  const previous = history === undefined ? undefined : latestHistory(history);
  try {
    const file = privateInput(observations);
    if (
      Object.keys(file).some(
        (k) => k !== "observations" && k !== "alternatives",
      ) ||
      !Array.isArray(file.observations) ||
      file.observations.length > 50
    )
      throw Error();
    const current = file.observations.map(
      (sample: CheckSample & { once?: number }) => {
        // Check one-off euro amounts, then omit them from recurring costs.
        validateObservation(sample, now);
        const { once: _once, ...observation } = sample;
        return observation;
      },
    );
    const run = readRun(
      {
        version: 1,
        startedAt,
        observations: current,
        alternatives: file.alternatives,
        previous,
      },
      now,
    );
    // Never let a reassigned page or recycled listing silently evade a hold.
    const historyRefs = [
      ...run.prior.values(),
      ...(previous?.references ?? []),
    ];
    for (const sample of run.observations) {
      if (
        historyRefs.some(
          (old) =>
            (old.page === sample.page) !==
            (old.providerId === sample.providerId),
        )
      )
        throw new CheckedInputError(
          "Refresh exact observation keys and recheck history after an identity change.",
        );
    }
    return run;
  } catch (error) {
    if (error instanceof HistoryError || error instanceof CheckedInputError)
      throw error;
    throw new CheckedInputError(
      "Check the absolute observations path, 256 KiB limit, UTC run start and up to 50 unique current observations.",
    );
  }
}

export function readRun(input: unknown, now: number) {
  const run = input as Run;
  const start = Date.parse(run?.startedAt);
  if (
    run?.version !== 1 ||
    Object.keys(run).some(
      (k) =>
        ![
          "version",
          "observations",
          "startedAt",
          "previous",
          "alternatives",
        ].includes(k),
    ) ||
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
  return {
    startedAt: run.startedAt,
    observations: run.observations,
    prior: readHistory(run.previous, now),
    partialHistory:
      (run.previous as { complete?: boolean } | undefined)?.complete === false,
    ...alternatives(run.alternatives, now),
  };
}

type Context = {
  now: number;
  since: number;
  policy: SearchPolicy;
  limit: number;
  details: boolean;
  source: "fixture" | "notion" | "d1";
  mode: string;
  complete: boolean;
  busy: Set<string>;
};
export function checkedReport(
  rows: Ranked[],
  run: ReturnType<typeof readRun>,
  ctx: Context,
) {
  const { now, since, policy, limit, details } = ctx;
  const complete = ctx.complete && !run.partialHistory;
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
  const recovery = [];
  const warnings = new Map(
    [...run.prior]
      .filter(([, f]) => f.priority === 0)
      .map(([id, { page, providerId }]) => [id, { page, providerId }]),
  );
  for (const s of run.observations)
    if (classifyObservation(s).outcome === "suspicious")
      warnings.set(key(s), { page: s.page, providerId: s.providerId });
  for (const [alias, id] of run.aliases) {
    if (warnings.has(alias)) {
      const { page, providerId } = run.groups.get(id)![0];
      warnings.set(id, { page, providerId });
    }
  }
  // Iterate the refreshed ranking, never zip it with a previous plan.
  for (const x of rows) {
    const page = x.row.id.replaceAll("-", "").toLowerCase();
    const s = samples.get(page);
    if (!s || s.providerId !== x.id) continue;
    if (duplicates.has(page) || x.blockers.includes("duplicate"))
      throw Error("Ambiguous home");
    const holds: string[] = [];
    const id = key(s);
    const previous = run.prior.get(id);
    const access = previous?.access;
    // Resolve a withdrawal or material terms change in recheck before ranking.
    if (previous?.kind === "withdrawn") holds.push("prior_withdrawal");
    if (previous?.kind === "terms") holds.push("review_terms");
    const stop = accessHold(access, Date.parse(s.observed));
    if (stop) holds.push(stop);
    if (run.aliases.has(id)) holds.push("confirmed_alias");
    if (warnings.delete(id)) holds.push("safety");
    // A withdrawn copy does not withdraw the primary. Confirmed copies
    // can still carry household restrictions or an outstanding safety hold.
    const aliasHolds = (s.terms?.aliases ?? []).flatMap(
      ({ page, providerId, confirmed }) => {
        if (!confirmed) return [];
        const other = byPage.get(page);
        const reasons: string[] = [];
        if (warnings.delete(key({ page, providerId }))) reasons.push("safety");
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
    if (
      result.publication === "blocked" ||
      x.check === "Blocked" ||
      stop === "blocked"
    ) {
      const status = stop === "blocked" ? access?.status : s.status;
      const reason =
        status === 401 || status === 403
          ? "http_" + status
          : s.destination === "challenge" || stop === "blocked"
            ? "challenge"
            : "stored_block";
      recovery.push(
        blockedHome(
          x,
          reason,
          result.contact === "do_not_contact",
          now,
          run.groups.get(id),
        ),
      );
    }
    results.push({ ...result, url, aliasHolds });
    samples.delete(page);
  }
  if (complete && samples.size) throw Error("Refresh exact observation keys");
  const qualifying = results.filter((x) => x.group === "qualified");
  const ranked = qualifying.slice(0, limit);
  const borderline = results.filter((x) => x.group === "borderline");
  const unverified = results.filter((x) => x.group === "unverified");
  const unmatchedWarnings = [...warnings.values()];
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
    historyFindings: run.prior.size,
    partialHistory: run.partialHistory,
    unchecked: complete ? rows.length - results.length : null,
    unmatched: samples.size,
    qualified: qualifying.length,
    returned: ranked.length,
    shortfall: complete ? limit - ranked.length : null,
    borderlineCount: borderline.length,
    unverifiedCount: unverified.length,
    reasons,
    ...recoverySummary(recovery, details),
    ...(details ? { ranked, borderline, unverified, unmatchedWarnings } : {}),
  };
}
