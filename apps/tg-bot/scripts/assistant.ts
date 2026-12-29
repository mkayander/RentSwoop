import {
  decisionGaps,
  tripCoverage,
  verificationPlan,
  reviewerBrief,
  type ReviewHold,
} from "@rentswoop/housing/planner";
import { inspectSchema } from "./location.ts";
import { listingOrigin } from "@rentswoop/housing/location";
import { planningInputs } from "../src/priority.ts";
import { compareScenario, renderScenario } from "@rentswoop/housing/scenario";
import { daily } from "@rentswoop/housing/daily";
import { recoveryReport } from "./preview-metrics.ts";
import {
  CheckedInputError,
  latestHistory,
  checkedReport,
  readRun,
  separateRun,
} from "./checked.ts";
import { accessHold, HistoryError, readHistory } from "./recheck-history.ts";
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
  decisionAction as action,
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
import { readAnalysis, type Selection } from "./catalog-analysis.ts";
type Profile = {
  CATALOG_SELECTION?: Selection;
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
class DiagnosticFailure extends Error {}
const fallback =
  "For a read-only check, use the connected Notion view in docs/product/assistant.md.";

export function liveProfile(analysis = false): Profile {
  try {
    const profile: Profile = JSON.parse(
      readFileSync("wrangler.live.json", "utf8"),
    ).vars;
    const selected = profile.CATALOG_SELECTION;
    if (selected !== undefined) {
      if (
        !selected ||
        !analysis ||
        selected.mode !== "d1" ||
        !Number.isSafeInteger(selected.epoch) ||
        selected.epoch < 1 ||
        !selected.workspace
      )
        throw new DiagnosticFailure(
          "Selected catalog unavailable for this command. Hold all writes.",
        );
      profile.NOTION_SOURCE = "catalog";
    }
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
    if (error instanceof DiagnosticFailure) throw error;
    const missing = (error as NodeJS.ErrnoException)?.code === "ENOENT";
    throw new DiagnosticFailure(
      (missing ? "Missing" : "Invalid or unreadable") +
        " live profile. Check the existing wrangler.live.json. " +
        fallback,
    );
  }
}

export type AgentCandidate = {
  listing: string;
  page: string;
  deadline: number;
  brief: string;
  basis: unknown;
};
export async function assistant(
  args: string[],
  now = Date.now(),
  capture?: (rows: AgentCandidate[], scope: string) => void,
) {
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
      observations: { type: "string" },
      "started-at": { type: "string" },
      history: { type: "string" },
      "first-run": { type: "boolean" },
      start: { type: "string" },
      "missing-destination": { type: "string", multiple: true },
      "next-review": { type: "string" },
      "reviews-since": { type: "string" },
    },
  });
  const limit = Number(
    values.limit ??
      (mode === "recommend"
        ? 1
        : ["compare", "today", "verify"].includes(mode)
          ? 3
          : 5),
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
  const checkpoint = values["reviews-since"];
  const reviewsSince =
    checkpoint === undefined ? undefined : Date.parse(checkpoint);
  if (
    reviewsSince !== undefined &&
    (!values.live ||
      !["doctor", "status"].includes(mode) ||
      !Number.isFinite(reviewsSince) ||
      reviewsSince < 0 ||
      reviewsSince > now ||
      new Date(reviewsSince).toISOString() !== checkpoint)
  )
    throw Error("Use live status or doctor with a past UTC ISO timestamp");
  const missingDestinations = values["missing-destination"] ?? [];
  if (
    missingDestinations.length &&
    (mode !== "verify" ||
      missingDestinations.some((k) => !["office", "beach"].includes(k)))
  )
    throw Error("Select an enabled destination for verify");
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
      ? liveProfile(true)
      : { NOTION_SOURCE: "fixture" };
    if (
      values.start !== undefined &&
      (!["status", "promising", "prepare", "preview", "verify"].includes(
        mode,
      ) ||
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
    const splitFlags = ["observations", "started-at", "history", "first-run"];
    const split = Object.keys(values).some((key) => splitFlags.includes(key));
    if (
      split &&
      (!["top", "compare", "recommend"].includes(mode) ||
        values.file !== undefined)
    )
      throw new CheckedInputError(
        "Use separate inputs only for top, compare or recommend without --file.",
      );
    const checked =
      split ||
      mode === "top" ||
      (["compare", "recommend"].includes(mode) && values.file !== undefined);
    if (
      checked ||
      mode === "preview" ||
      (["recheck", "verify"].includes(mode) && values.file)
    ) {
      if (
        (!values.file && !split) ||
        ids.length ||
        Object.keys(values).some(
          (key) =>
            ![
              "live",
              "details",
              "file",
              ...splitFlags,
              ...(checked
                ? [
                    "limit",
                    "budget",
                    "budget-delta",
                    "office-minutes",
                    "beach-minutes",
                    "workspace-exception",
                  ]
                : mode === "verify"
                  ? ["limit", "start"]
                  : mode === "recheck"
                    ? ["limit"]
                    : ["start"]),
            ].includes(key),
        )
      )
        throw Error("Select an evidence file");
      if (mode === "verify" && values.file)
        snapshot = latestHistory(values.file);
      else if (values.file) {
        const file = statSync(values.file);
        if (!file.isFile() || file.size > 262144)
          throw Error("Invalid evidence file");
        snapshot = JSON.parse(readFileSync(values.file, "utf8"));
      }
    } else if (
      mode === "status" &&
      values.file &&
      values.details &&
      !ids.length &&
      !values.query
    ) {
      const file = statSync(values.file);
      if (!file.isFile() || file.size > 16 * 1024 * 1024)
        throw Error("Invalid previous report");
      snapshot = JSON.parse(readFileSync(values.file, "utf8"));
    } else if (values.file !== undefined)
      throw Error("Unexpected evidence file");
    const run = split
      ? separateRun(values, now)
      : checked
        ? readRun(snapshot, now)
        : undefined;
    stage = "D1 inventory";
    const analysis = profile.CATALOG_SELECTION
      ? await readAnalysis(profile.CATALOG_SELECTION, rating, now, reviewsSince)
      : undefined;
    stage = "Notion credentials";
    const source =
      values.live && !analysis
        ? {
            SEARCH_POLICY: policy,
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
    let inventoryFailure = "";
    const diagnose = mode === "doctor" || mode === "promising";
    let schema: Awaited<ReturnType<typeof inspectSchema>> | undefined;
    const rows = analysis
      ? analysis.rows
      : source
        ? await apartments(
            source,
            false,
            true,
            ["verify", "status"].includes(mode)
              ? "optional"
              : diagnose || policy.workspaceException,
          ).catch(async (error: unknown) => {
            if (diagnose) {
              const message = error instanceof Error ? error.message : "";
              if (message === "HTTP 400")
                schema = await inspectSchema(source).catch(() => undefined);
              inventoryFailure =
                error instanceof IncompleteInventory
                  ? "pagination"
                  : /^HTTP (401|403|404)$/.test(message)
                    ? "access_denied"
                    : message === "HTTP 400"
                      ? schema && schema.housing !== "ok"
                        ? "housing_" + schema.housing
                        : "query_rejected"
                      : "read_failed";
              if (mode === "doctor" && inventoryFailure === "read_failed")
                throw new DiagnosticFailure(
                  "Unable to check Notion inventory. Retry later and verify source permissions.",
                );
            }
            if (
              !checked &&
              !diagnose &&
              mode !== "recheck" &&
              mode !== "verify"
            )
              throw error;
            incomplete = true;
            return [];
          })
        : examples(now);
    if (
      !values.live &&
      (checked ||
        mode === "promising" ||
        mode === "recheck" ||
        mode === "verify")
    )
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
    if (diagnose && source && !incomplete) {
      schema = await inspectSchema(source).catch(() => undefined);
      if (schema && schema.housing !== "ok") {
        incomplete = true;
        inventoryFailure = "housing_" + schema.housing;
      }
    }
    stage = "verification queue";
    const evidence = analysis
      ? analysis.evidence
      : source && !incomplete && mode !== "preview"
        ? await loadEvidence(source, rows, now, reviewsSince)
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
    if (mode === "what-if" && evidence?.status === "unavailable")
      throw new DiagnosticFailure(
        "Review history unavailable. Retry the comparison when queue access returns.",
      );
    const comparison =
      mode === "what-if"
        ? compareScenario(
            rows,
            baseline,
            policy,
            now,
            rating,
            evidence?.reviews,
            filter,
          )
        : undefined;
    const ranked =
      comparison?.ranked ?? rank(rows, policy, now, rating, evidence?.reviews);
    if (
      !incomplete &&
      !(
        mode === "promising" &&
        ranked.some((x) => x.id === ids[0] && x.blockers.includes("duplicate"))
      ) &&
      ids.some((id) => ranked.filter((x) => x.id === id).length !== 1)
    )
      throw Error("Missing or ambiguous selection");
    const matches = filter(ranked);
    const picks = checked ? [] : shortlist(matches);
    const start = values.start ?? profile.START;
    const cutoff = start ? scanCutoff(start, now) : undefined;
    const since = cutoff ?? now - 7 * day;
    const ambiguous = ranked.filter(
      (x) =>
        x.blockers.includes("duplicate") ||
        x.blockers.includes("invalid_identity"),
    ).length;
    const validation = evidence?.validation?.reasons;
    const reason =
      inventoryFailure ||
      (evidence?.status === "unavailable"
        ? evidence.failure
        : ambiguous || validation?.identity
          ? "ambiguous_identity"
          : validation?.source
            ? "review_source"
            : validation?.terms
              ? "review_terms"
              : evidence?.invalid
                ? "invalid_review"
                : cutoff === undefined
                  ? "unknown_cutoff"
                  : "ok");
    const repairs: Record<string, string> = {
      housing_missing:
        "Run the optional audit and upgrade in docs/product/location.md.",
      housing_wrong_type:
        "Preserve existing data and restore Housing facts as rich_text per docs/notion.md.",
      access_denied: "Check sharing and integration access for this source.",
      query_rejected:
        "Verify query properties and rating column in docs/notion.md. Do not assume a missing column.",
      pagination:
        "Retry the complete read. Check source and pagination if repeated.",
      ambiguous_identity:
        "Resolve duplicate or reassigned page and listing keys before retrying.",
      queue_source: "Verify the distinct VERIFICATION_SOURCE and sharing.",
      review_source:
        "Correct the RS2 primary source in docs/product/verification.md.",
      review_terms:
        "Reconcile RS2 terms with the original rental per docs/product/verification.md.",
      invalid_review:
        "Repair rejected queue records per docs/product/verification.md.",
      unknown_cutoff:
        "Confirm the original START date. Use --start YYYY-MM-DD for a private preview.",
      ok: "Review potential matches separately from receipts.",
    };
    const diagnosis = {
      stage: incomplete
        ? "inventory"
        : evidence?.status === "unavailable"
          ? "queue"
          : ambiguous || evidence?.invalid
            ? "validation"
            : cutoff === undefined
              ? "setup"
              : "complete",
      reason,
      next: repairs[reason] ?? "Retry later and keep delivery on hold.",
      schema: schema ?? "unchecked",
      queue: incomplete ? "not_attempted" : (evidence?.status ?? "fixture"),
      validation,
      ambiguous: incomplete ? undefined : ambiguous,
    };
    const complete =
      !incomplete &&
      (!values.live || (evidence?.status === "ok" && !evidence.invalid));
    const decisions =
      mode === "promising"
        ? promising(ranked, policy, now, since, options, complete)
        : [];
    const additional = decisions.filter((d) => d.status === "eligible");
    const selectedTrial = additional.slice(0, options.cap);
    const detail =
      values.details && ranked.filter((x) => x.id === ids[0]).length === 1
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

    const pending = matches.filter(
      (x) =>
        x.check === "Pending" || x.check === "Blocked" || x.action === "verify",
    );
    const holds = new Map<string, ReviewHold>();
    if (mode === "verify") {
      for (const [id, f] of readHistory(snapshot, now)) {
        const stop = accessHold(f.access, now);
        if (f.priority <= 1) holds.set(id, "unsafe");
        else if (stop)
          holds.set(id, stop === "retry_pending" ? "delayed" : "restricted");
        else if (f.priority === 2) holds.set(id, "manual");
        else if (!f.access && (f.retryAfter ?? 0) > now)
          holds.set(id, "delayed");
      }
    }
    // A readable queue can have disputed terms on a known unit. Keep
    // that unit on hold without suppressing checks for unrelated homes.
    const inputs = planningInputs(evidence, since, now);
    const reviewCoverage = !incomplete && inputs.complete;
    const plan =
      mode === "verify"
        ? verificationPlan(ranked, policy, {
            ...inputs,
            missingDestinations,
            holds,
            complete:
              reviewCoverage &&
              (snapshot as { complete?: boolean } | undefined)?.complete !==
                false,
          })
        : undefined;
    const checks = plan?.items.filter((item) =>
      matches.some((x) => x.id === item.listing),
    );
    if (capture && plan?.complete && checks) {
      const byId = new Map(
        matches.map((x) => [
          x.row.id.replaceAll("-", "").toLowerCase() + "/" + x.id,
          x,
        ]),
      );
      capture(
        checks.map((item) => {
          const x = byId.get(item.page + "/" + item.listing)!;
          return {
            listing: item.listing,
            page: item.page,
            deadline: item.deadline,
            brief: reviewerBrief(item),
            basis: [
              profile.NOTION_SOURCE,
              modelVersion,
              policy,
              item,
              x.row.properties,
              x.review,
            ],
          };
        }),
        JSON.stringify([
          values.live === true,
          profile.NOTION_SOURCE,
          Reflect.get(profile, "CATALOG_SELECTION"),
          process.env.RENTSWOOP_INSTALLATION,
          process.env.RENTSWOOP_HOUSEHOLD,
        ]),
      );
    }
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
      mode === "doctor" && analysis
        ? {
            configuration: "ok",
            notion: "unused",
            diagnosis,
            telegram: { status: "unchecked" },
            d1: { status: "ok" },
          }
        : mode === "doctor" && source
          ? {
              configuration: "ok",
              notion: incomplete ? "incomplete" : "ok",
              diagnosis,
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
            ? (checks ?? []).map((item) =>
                matches.find((x) => x.id === item.listing)!,
              )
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
      source: analysis ? "d1" : values.live ? "notion" : "fixture",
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
            source: analysis ? "d1" : source ? "notion" : "fixture",
            complete: reviewCoverage,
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
              reviewCoverage,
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
              source: analysis ? "d1" : source ? "notion" : "fixture",
              observedAt: new Date(now).toISOString(),
              since: new Date(since).toISOString(),
              setupKnown: cutoff !== undefined,
              policy,
              options,
              diagnosis,
              privateFailure:
                values.details &&
                ids.length === 1 &&
                detail?.x.review?.rejection
                  ? { listing: detail.x.id, reason: detail.x.review.rejection }
                  : undefined,
              inventory: incomplete ? "incomplete" : "complete",
              safety: incomplete
                ? "not_attempted"
                : values.live
                  ? evidence?.status === "ok"
                    ? evidence.invalid
                      ? "invalid"
                      : "complete"
                    : "unavailable"
                  : "fixture",
              assessment:
                !complete ||
                ambiguous ||
                !values.live ||
                cutoff === undefined ||
                !additional.length
                  ? "hold"
                  : "evaluate",
              delivery: "unknown",
              ...(!complete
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
            validation: evidence.validation,
            sinceCheckpoint: evidence.recent,
            total: evidence.status === "ok" ? evidence.total : null,
            pending: evidence.status === "ok" ? evidence.pending : null,
            invalid: evidence.status === "ok" ? evidence.invalid : null,
          }
        : undefined,
      decisionGaps:
        mode === "status" && !ids.length && !values.query
          ? decisionGaps(
              matches,
              policy,
              now,
              reviewCoverage,
              !!values.details,
              snapshot,
              evidence?.status === "ok" ? evidence.providerStops : undefined,
            )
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
      baselineEligible: comparison?.baselineEligible,
      scenarioSummary: comparison?.summary,
      active: rows.length,
      matched: matches.length,
      eligible: picks.length,
      pursue: picks.filter((x) => x.pursue).length,
      pursueWithEstimates: picks.filter((x) => x.pursue && x.estimated).length,
      contact: picks.filter((x) => x.action === "contact").length,
      verify: pending.length,
      verificationPlan:
        plan && checks
          ? {
              complete: plan.complete,
              setupKnown: cutoff !== undefined,
              trips: plan.complete ? tripCoverage(matches, policy, now) : null,
              reasons: plan.reasons,
              history: snapshot ? "supplied" : "not_loaded",
              priorities: Math.min(checks.length, 3),
              estimatesRequested: counts(
                checks.flatMap((item) => item.estimates.destinations),
              ),
              abstentionReasons: plan.complete
                ? counts(
                    checks.flatMap((item) =>
                      item.estimates.abstain.map((k) =>
                        missingDestinations.includes(k)
                          ? "missing_destination"
                          : listingOrigin(
                              matches.find((x) => x.id === item.listing)!.row,
                              now,
                            ).reason,
                      ),
                    ),
                  )
                : null,
              abstentions: counts(
                checks.flatMap((item) => item.estimates.abstain),
              ),
              details:
                values.details || !values.live
                  ? checks
                      .slice(0, limit)
                      .map((item) => ({ ...item, brief: reviewerBrief(item) }))
                  : undefined,
            }
          : undefined,
      excluded: matches.filter((x) => x.blockers.length).length,
      selected: selected.length,
      truncated: visible.length < selected.length,
      ...(values.live && !values.details
        ? {}
        : {
            brief:
              mode === "today"
                ? daily(
                    matches,
                    policy,
                    now,
                    evidence?.status === "unavailable"
                      ? "unavailable"
                      : evidence?.invalid
                        ? "partial"
                        : "ok",
                  )
                : undefined,
            scenario: comparison
              ? {
                  ...comparison.details,
                  text: renderScenario(comparison, policy.language),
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
    if (stage === "D1 inventory")
      throw new DiagnosticFailure(
        "D1 catalog unavailable or incomplete. Verify the analysis grant and selected epoch.",
      );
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
      error instanceof DiagnosticFailure ||
        error instanceof HistoryError ||
        error instanceof CheckedInputError
        ? error.message
        : "Check command, unique IDs, local profile, cached Notion access and connectivity. See docs/product/assistant.md.",
    );
    process.exitCode = 1;
  }
}
