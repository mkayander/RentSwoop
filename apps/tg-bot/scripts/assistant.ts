import { recoveryReport } from "./preview-metrics.ts";
import { checkedReport, readRun } from "./checked.ts";
import { HistoryError } from "./recheck-history.ts";
import { recheck } from "./recheck.ts";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  alertFor,
  defaultPolicy,
  type SearchPolicy,
  type Apartment,
} from "@rentswoop/housing";
import {
  advantage,
  followUps,
  feedbackProgress,
  questions,
  draftQuestions,
  type Ranked,
  rank,
  shortlist,
  modelVersion,
} from "@rentswoop/housing/ranking";
import { promising, trial } from "@rentswoop/housing/promising";
import { loadEvidence } from "../src/evidence.ts";
import { telegramHealth, databaseHealth } from "./doctor.ts";
import { listingMedia } from "../src/listing-media.ts";
import { preparation, shadowReport } from "./preparation.ts";
import { preview } from "@rentswoop/housing/preview";
import { verifiedReport } from "@rentswoop/housing/verified";
import { renderVerified } from "@rentswoop/housing/dashboard";
import {
  apartments,
  scanCutoff,
  IncompleteInventory,
} from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { validatePolicy } from "./policy.ts";
import { isScanProperty } from "../src/notion-schema.ts";

function examples(now: number): Apartment[] {
  return [1200, 1550, 1900].map((rent, i) => ({
    id: String(i),
    url: "https://example.org/" + i,
    properties: {
      Apartment: { title: [{ plain_text: "Example " + i }] },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + i }] },
      URL: { url: "https://example.org/" + i },
      "First seen": { date: { start: new Date(now).toISOString() } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: i ? "Pending" : "Verified" } },
      Rent: { number: rent },
      Fees: { number: i ? null : 30 },
      Garage: { select: { name: "Included" } },
      Beds: { number: 3 },
      Useful: { number: 80 },
      "Beach transit": { number: 12 },
      "Office transit": { number: 20 },
    },
  }));
}
type Profile = {
  START?: string;
  NOTION_SOURCE: string;
  VERIFICATION_SOURCE?: string;
  RATING_PROPERTY?: string;
  SEARCH_POLICY?: SearchPolicy;
};
const day = 86400000;
function counts(keys: string[]) {
  return Object.fromEntries(
    [...new Set(keys)]
      .map((key) => [key, keys.filter((k) => k === key).length])
      .sort((a, b) => Number(b[1]) - Number(a[1])),
  );
}
function action(x: Ranked | undefined) {
  if (!x) return "expand_search";
  if (x.action === "pass") return "pass";
  if (x.conflict) return "resolve_review_risks";
  if (x.pursue && x.action !== "contact" && !x.available && x.partial)
    return "confirm_availability_and_cost";
  if (x.risks.includes("availability")) return "confirm_availability";
  if (x.action === "contact") return "ask_availability";
  if (x.partial) return "confirm_total_cost";
  return "verify_" + (x.gaps[0] ?? "availability");
}
export function daily(picks: Ranked[], matches: Ranked[], now: number) {
  const identities = (xs: Ranked[]) => xs.slice(0, 3).map((x) => x.id);
  return {
    strongest: identities(picks),
    pursue: identities(picks.filter((x) => x.pursue)),
    recent: identities(picks.filter((x) => x.first >= now - day)),
    urgent: identities(
      picks
        .filter((x) => x.first <= now - 6 * day)
        .sort((a, b) => a.first - b.first),
    ),
    newRisks: matches
      .filter(
        (x) =>
          x.conflict &&
          x.review &&
          x.review.at >= now - day &&
          x.review.at <= now,
      )
      .sort((a, b) => b.review!.at - a.review!.at)
      .slice(0, 3)
      .map((x) => ({ id: x.id, risks: x.risks })),
    next: action(picks[0]),
  };
}

class DiagnosticFailure extends Error {}
const fallback =
  "For a read-only check, use the connected Notion view in docs/product/assistant.md.";

function liveProfile(): Profile {
  try {
    const profile: Profile = JSON.parse(
      readFileSync("wrangler.live.json", "utf8"),
    ).vars;
    const verification =
      process.env.VERIFICATION_SOURCE || profile.VERIFICATION_SOURCE;
    const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
    if (
      typeof profile.NOTION_SOURCE !== "string" ||
      !/^[a-zA-Z0-9-]+$/.test(profile.NOTION_SOURCE) ||
      !compact(profile.NOTION_SOURCE) ||
      (verification !== undefined &&
        (typeof verification !== "string" ||
          !/^[a-zA-Z0-9-]+$/.test(verification) ||
          !compact(verification) ||
          compact(verification) === compact(profile.NOTION_SOURCE))) ||
      (profile.RATING_PROPERTY !== undefined &&
        (typeof profile.RATING_PROPERTY !== "string" ||
          !profile.RATING_PROPERTY.trim() ||
          isScanProperty(profile.RATING_PROPERTY))) ||
      (profile.SEARCH_POLICY !== undefined &&
        (!profile.SEARCH_POLICY ||
          typeof profile.SEARCH_POLICY !== "object" ||
          Array.isArray(profile.SEARCH_POLICY))) ||
      (profile.START !== undefined &&
        (typeof profile.START !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(profile.START) ||
          new Date(profile.START).toISOString().slice(0, 10) !== profile.START))
    )
      throw Error("Invalid profile");
    const policy = { ...defaultPolicy, ...profile.SEARCH_POLICY };
    validatePolicy(policy);
    if (policy.budget <= 0) throw Error("Invalid budget");
    return profile;
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException)?.code === "ENOENT";
    throw new DiagnosticFailure(
      (missing ? "Missing" : "Invalid or unreadable") +
        " live profile. Check the existing wrangler.live.json. " +
        fallback,
    );
  }
}

export async function assistant(args: string[], now = Date.now()) {
  const {
    values,
    positionals: [mode, ...ids],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      live: { type: "boolean" },
      details: { type: "boolean" },
      budget: { type: "string" },
      "budget-delta": { type: "string" },
      "office-minutes": { type: "string" },
      "beach-minutes": { type: "string" },
      limit: { type: "string" },
      "workspace-exception": { type: "boolean" },
      "fit-floor": { type: "string" },
      cap: { type: "string" },
      query: { type: "string" },
      file: { type: "string" },
      start: { type: "string" },
      "next-review": { type: "string" },
    },
  });
  const limit = Number(
    values.limit ??
      (mode === "recommend" ? 1 : ["compare", "today"].includes(mode) ? 3 : 5),
  );
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    ![
      "search",
      "score",
      "recheck",
      "verify",
      "pick",
      "top",
      "compare",
      "recommend",
      "analyze",
      "promising",
      "prepare",
      "preview",
      "status",
      "doctor",
      "follow-up",
      "ratings",
      "today",
      "what-if",
    ].includes(mode) ||
    new Set(ids).size !== ids.length ||
    ids.length > 50
  )
    throw Error("Invalid request");
  if (values.budget !== undefined && values["budget-delta"] !== undefined)
    throw Error("Invalid budget combination");
  if (
    mode === "prepare" &&
    (limit > 20 ||
      Object.keys(values).some(
        (key) => !["live", "limit", "details", "start"].includes(key),
      ))
  )
    throw Error("Invalid preparation options");
  const next = values["next-review"];
  const deadline = next === undefined ? now + day : Date.parse(next);
  if (
    next !== undefined &&
    (mode !== "status" ||
      ids.length ||
      values.query ||
      !Number.isFinite(deadline) ||
      deadline <= now ||
      new Date(deadline).toISOString() !== next)
  )
    throw Error("Use unfiltered status and a future UTC ISO timestamp");
  let stage = "configuration";
  try {
    const profile: Profile = values.live
      ? liveProfile()
      : { NOTION_SOURCE: "fixture" };
    if (
      values.start !== undefined &&
      (!["status", "promising", "prepare", "preview"].includes(mode) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(values.start) ||
        !Number.isFinite(Date.parse(values.start)) ||
        new Date(values.start).toISOString().slice(0, 10) !== values.start)
    )
      throw Error("Invalid setup date");
    const baseline = { ...defaultPolicy, ...profile.SEARCH_POLICY };
    const policy = { ...baseline };
    if (values["workspace-exception"]) policy.workspaceException = true;
    if (
      mode === "promising" &&
      (ids.length > 1 || values.query || (values.details && ids.length !== 1))
    )
      throw Error("Select a single ID for private details");
    if (mode !== "promising" && (values.cap || values["fit-floor"]))
      throw Error("Invalid trial options");
    const options = trial(
      Number(values["fit-floor"] ?? 75),
      Number(values.cap ?? 3),
    );
    for (const [flag, key] of [
      ["office-minutes", "officeMinutes"],
      ["beach-minutes", "beachMinutes"],
    ] as const) {
      const value = values[flag];
      if (value !== undefined) {
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
          throw Error("Invalid minutes");
        policy[key] = Number(value);
      }
    }
    if (values["budget-delta"] !== undefined)
      policy.budget += Number(values["budget-delta"]);
    if (values.budget !== undefined) policy.budget = Number(values.budget);
    validatePolicy(policy);
    const rating = profile.RATING_PROPERTY || "Rating";
    if (policy.budget <= 0) throw Error("Invalid budget");
    let snapshot: unknown;
    const checked =
      mode === "top" ||
      (["compare", "recommend"].includes(mode) && values.file !== undefined);
    if (checked || mode === "preview" || (mode === "recheck" && values.file)) {
      if (
        !values.file ||
        ids.length ||
        Object.keys(values).some(
          (key) =>
            ![
              "live",
              "details",
              "file",
              ...(checked
                ? [
                    "limit",
                    "budget",
                    "budget-delta",
                    "office-minutes",
                    "beach-minutes",
                    "workspace-exception",
                  ]
                : mode === "recheck"
                  ? ["limit"]
                  : ["start"]),
            ].includes(key),
        )
      )
        throw Error("Select an evidence file");
      const file = statSync(values.file);
      if (!file.isFile() || file.size > 262144)
        throw Error("Invalid evidence file");
      snapshot = JSON.parse(readFileSync(values.file, "utf8"));
    } else if (values.file !== undefined)
      throw Error("Unexpected evidence file");
    const run = checked ? readRun(snapshot, now) : undefined;
    stage = "Notion credentials";
    const source = values.live
      ? {
          NOTION_SOURCE: profile.NOTION_SOURCE,
          RATING_PROPERTY: rating,
          VERIFICATION_SOURCE:
            process.env.VERIFICATION_SOURCE || profile.VERIFICATION_SOURCE,
          NOTION:
            process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
            credentialStore().load("notion").trim(),
        }
      : undefined;
    if (source && !source.NOTION) throw Error("Missing token");
    stage = "Notion inventory";
    let incomplete = false;
    const rows = source
      ? await apartments(
          source,
          false,
          true,
          mode === "promising" || policy.workspaceException,
        ).catch((error) => {
          if (!checked && mode !== "promising" && mode !== "recheck")
            throw error;
          incomplete = true;
          return [];
        })
      : examples(now);
    if (!source && (checked || mode === "promising" || mode === "recheck"))
      for (const [i, row] of rows.entries()) {
        row.id = String(i).repeat(32);
        row.properties["Housing facts"] = {
          rich_text: [
            {
              plain_text: JSON.stringify({
                version: 1,
                listing: "demo:" + i,
                precision: "area",
                basis: "Synthetic",
                observed: new Date(now).toISOString(),
              }),
            },
          ],
        };
      }
    stage = "verification queue";
    const evidence =
      source && !incomplete && mode !== "preview"
        ? await loadEvidence(source, rows, now)
        : undefined;
    if (
      mode === "prepare" &&
      evidence &&
      (evidence.status !== "ok" || evidence.invalid)
    )
      throw new DiagnosticFailure(
        "Resolve queue gaps before preparing evidence.",
      );
    stage = "ranking";
    const ranked = rank(rows, policy, now, rating, evidence?.reviews);
    if (
      !incomplete &&
      ids.some((id) => ranked.filter((x) => x.id === id).length !== 1)
    )
      throw Error("Missing or ambiguous selection");
    const filter = (items: Ranked[]) =>
      items.filter(
        (x) =>
          (!ids.length || ids.includes(x.id)) &&
          (!values.query ||
            x.row.properties.Apartment?.title
              ?.map((t) => t.plain_text)
              .join("")
              .toLowerCase()
              .includes(values.query.toLowerCase())),
      );
    const matches = filter(ranked);
    const picks = checked ? [] : shortlist(matches);
    const start = values.start ?? profile.START;
    const cutoff = start ? scanCutoff(start, now) : undefined;
    const since = cutoff ?? now - 7 * day;
    const complete =
      !incomplete &&
      (!source || (evidence?.status === "ok" && !evidence.invalid));
    const decisions =
      mode === "promising"
        ? promising(ranked, policy, now, since, options, complete)
        : [];
    const additional = decisions.filter((d) => d.status === "eligible");
    const selectedTrial = additional.slice(0, options.cap);
    const detail = values.details
      ? decisions.find((d) => d.x.id === ids[0])
      : undefined;
    const candidates =
      mode === "status" && evidence
        ? rows.filter((row) => alertFor(row, since, policy))
        : undefined;
    const verified =
      mode === "status"
        ? verifiedReport(
            ids.length || values.query ? matches.map((x) => x.row) : rows,
            picks,
            policy,
            now,
            cutoff,
          )
        : undefined;
    const before =
      mode === "what-if"
        ? shortlist(
            filter(rank(rows, baseline, now, rating, evidence?.reviews)),
          )
        : undefined;
    const difference = (left: Ranked[], right: Ranked[]) =>
      left.filter((x) => !right.some((y) => x.id === y.id)).map((x) => x.id);
    const pending = matches.filter(
      (x) =>
        x.check === "Pending" || x.check === "Blocked" || x.action === "verify",
    );
    const priority = (x: Ranked) =>
      x.action === "verify"
        ? x.conflict
          ? 2
          : x.review && !x.review.malformed
            ? 1
            : 0
        : 3;
    const stats = {
      reviewed: matches.filter((x) => x.review).length,
      malformed: matches.filter((x) => x.review?.malformed).length,
      estimated: matches.filter((x) => x.estimates.office || x.estimates.beach)
        .length,
      feedback: feedbackProgress(ranked),
      openQuestions: counts(picks.flatMap(questions)),
      recoveredCosts: picks.filter((x) => x.monthly.fromReview.length > 0)
        .length,
      rated: matches.filter((x) => x.rating !== null).length,
      incompleteCosts: matches.filter((x) => x.partial).length,
      gaps: counts(picks.flatMap((x) => x.gaps)),
      risks: counts(matches.flatMap((x) => x.risks)),
      blockers: counts(matches.flatMap((x) => x.blockers)),
      next: action(picks[0]),
    };
    const diagnostics =
      mode === "doctor" && source
        ? {
            configuration: "ok",
            notion: "ok",
            telegram: await telegramHealth(),
            d1: databaseHealth(),
          }
        : undefined;
    const selected = ["status", "doctor"].includes(mode)
      ? []
      : mode === "follow-up"
        ? followUps(matches)
        : mode === "ratings"
          ? picks.filter((x) => x.rating === null)
          : mode === "verify"
            ? pending.sort((a, b) => priority(a) - priority(b))
            : ["analyze", "score"].includes(mode)
              ? matches
              : ids.length && mode === "compare"
                ? [...picks, ...matches.filter((x) => !picks.includes(x))]
                : picks;
    const visible = selected.slice(
      0,
      ids.length ? Math.max(ids.length, limit) : limit,
    );
    return {
      mode,
      source: values.live ? "notion" : "fixture",
      modelVersion,
      diagnostics,
      checked: run
        ? checkedReport(ranked, run, {
            now,
            since,
            policy,
            limit,
            mode,
            details: !!values.details,
            source: source ? "notion" : "fixture",
            complete,
            busy: evidence?.status === "ok" ? evidence.busy : new Set(),
          })
        : undefined,
      recheck:
        mode === "recheck"
          ? recheck(
              ranked,
              since,
              now,
              evidence?.status === "ok" ? evidence.busy : new Set(),
              complete,
              limit,
              !!values.details,
              snapshot,
            )
          : undefined,
      preview:
        mode === "preview"
          ? preview(rows, snapshot, policy, now, cutoff, values.details)
          : undefined,
      promising:
        mode === "promising"
          ? {
              source: source ? "notion" : "fixture",
              observedAt: new Date(now).toISOString(),
              since: new Date(since).toISOString(),
              setupKnown: cutoff !== undefined,
              policy,
              options,
              inventory: incomplete ? "incomplete" : "complete",
              safety: source
                ? evidence?.status === "ok"
                  ? evidence.invalid
                    ? "invalid"
                    : "complete"
                  : "unavailable"
                : "fixture",
              assessment:
                !complete || !source || !cutoff || !additional.length
                  ? "hold"
                  : "evaluate",
              delivery: "unknown",
              ...(incomplete
                ? {}
                : {
                    homes: decisions.length,
                    regular: decisions.filter((d) => d.regular).length,
                    additional: additional.length,
                    withinCap: selectedTrial.length,
                    deferred: decisions.filter((d) => d.status === "deferred")
                      .length,
                    rejected: decisions.filter((d) => d.status === "rejected")
                      .length,
                    blockers: counts(
                      decisions
                        .filter((d) => d.status === "rejected")
                        .flatMap((d) => d.reasons),
                    ),
                    uncertainties: counts(
                      decisions
                        .filter((d) => !d.regular)
                        .flatMap((d) => d.uncertainty),
                    ),
                    details: detail
                      ? {
                          listing: detail.x.id,
                          fit: detail.x.score,
                          status: detail.status,
                          withinCap: selectedTrial.includes(detail),
                          reasons: detail.reasons,
                          uncertainty: detail.uncertainty,
                          next: detail.next,
                          estimates: detail.x.estimates,
                        }
                      : undefined,
                  }),
            }
          : undefined,
      preparation:
        mode === "prepare"
          ? preparation(picks, policy, now, since, limit, !!values.details)
          : undefined,
      recovery:
        mode === "status" && !ids.length && !values.query
          ? recoveryReport(rows, policy, now, cutoff, deadline)
          : undefined,
      shadow:
        candidates && evidence
          ? shadowReport(candidates, evidence, cutoff !== undefined, now)
          : undefined,
      queue: evidence
        ? {
            status: evidence.status,
            states: evidence.status === "ok" ? evidence.states : null,
            invalidKeys: evidence.status === "ok" ? evidence.invalidKeys : null,
            emptyResults:
              evidence.status === "ok" ? evidence.emptyResults : null,
            submissions: "unknown",
            diagnostic:
              evidence.status === "unavailable"
                ? "Verification queue unavailable. Open requests are unknown. " +
                  fallback
                : undefined,
            formats: evidence.formats,
            total: evidence.status === "ok" ? evidence.total : null,
            pending: evidence.status === "ok" ? evidence.pending : null,
            invalid: evidence.status === "ok" ? evidence.invalid : null,
          }
        : undefined,
      coverage: stats,
      verified: verified && {
        ...verified.summary,
        details: values.details
          ? verified.details.slice(0, limit).map((item, i) => ({
              ...item,
              text: renderVerified(verified, policy, i),
            }))
          : undefined,
        truncated: values.details ? verified.details.length > limit : undefined,
      },
      baselineEligible: before?.length,
      active: rows.length,
      matched: matches.length,
      eligible: picks.length,
      pursue: picks.filter((x) => x.pursue).length,
      pursueWithEstimates: picks.filter((x) => x.pursue && x.estimated).length,
      contact: picks.filter((x) => x.action === "contact").length,
      verify: pending.length,
      excluded: matches.filter((x) => x.blockers.length).length,
      selected: selected.length,
      truncated: visible.length < selected.length,
      ...(values.live && !values.details
        ? {}
        : {
            brief: mode === "today" ? daily(picks, matches, now) : undefined,
            scenario: before
              ? {
                  entered: difference(picks, before),
                  left: difference(before, picks),
                  previousTop: before.slice(0, 3).map((x) => x.id),
                }
              : undefined,
            decisions: ["compare", "recommend"].includes(mode)
              ? picks
                  .slice(
                    1,
                    mode === "recommend" ? 2 : Math.max(limit, ids.length),
                  )
                  .map((x) => ({
                    winner: picks[0].id,
                    alternative: x.id,
                    reason: advantage(picks[0], x, policy.language),
                  }))
              : undefined,
            items: visible.map(({ row, review, ...item }) => ({
              reviewedAt: review?.at,
              ...(mode === "follow-up"
                ? {
                    questions: questions({ ...item, row, review }),
                    draft: draftQuestions({ ...item, row, review }),
                  }
                : {}),
              next: item.blockers.length
                ? "resolve_blockers"
                : action({ ...item, row, review }),
              ...item,
              url: item.blockers.includes("invalid_identity")
                ? undefined
                : listingMedia(
                    row,
                    row.id.replaceAll("-", "").toLowerCase(),
                    item.id,
                  ).listing,
            })),
          }),
    };
  } catch (error) {
    if (error instanceof DiagnosticFailure) throw error;
    if (stage === "Notion credentials")
      throw new DiagnosticFailure(
        "Notion credentials unavailable. Check RENTSWOOP_NOTION or the encrypted cache. " +
          fallback,
      );
    if (mode === "status" && error instanceof IncompleteInventory)
      throw new DiagnosticFailure(
        "Incomplete report. Notion inventory pagination failed. " + fallback,
      );
    if (mode === "status" && stage === "Notion inventory")
      throw new DiagnosticFailure(
        "Unable to read Notion inventory. Check source access and connectivity. " +
          fallback,
      );
    if (mode === "doctor")
      throw new DiagnosticFailure("Unable to check " + stage + ".");
    throw error;
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const result = await assistant(process.argv.slice(2));
    console.log(
      JSON.stringify(
        result.checked ??
          result.recheck ??
          result.promising ??
          result.preparation ??
          result.preview ??
          result,
      ),
    );
    if (
      result.diagnostics &&
      (result.diagnostics.telegram.status !== "ok" ||
        result.diagnostics.d1.status !== "ok" ||
        result.queue?.status !== "ok")
    )
      process.exitCode = 1;
  } catch (error) {
    console.error(
      error instanceof DiagnosticFailure || error instanceof HistoryError
        ? error.message
        : "Check command, unique IDs, local profile, cached Notion access and connectivity. See docs/product/assistant.md.",
    );
    process.exitCode = 1;
  }
}
