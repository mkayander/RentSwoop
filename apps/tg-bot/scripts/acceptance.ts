import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Apartment, alertFor, defaultPolicy } from "@rentswoop/housing";
import { cleanReview } from "@rentswoop/housing/evidence";
import { collect, reviewRecords } from "../src/evidence.ts";
import { apartments, scanCutoff } from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { wrangler } from "./wrangler.ts";
import { shadowReport } from "./preparation.ts";
import { validatePolicy } from "./policy.ts";

type RequestRow = {
  batch: string;
  page: string;
  listing: string;
  terminal: string | null;
  submitted: number | null;
  checked: number | null;
  created: number;
  completed: number | null;
  message: number | null;
};
type Receipt = {
  page: string;
  listing: string;
  state: string;
  message: number | null;
  created: number;
};
type ReviewRow = Awaited<ReturnType<typeof reviewRecords>>[number];
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
const text = (r: Apartment, key: string) =>
  r.properties[key]?.rich_text?.map((p) => p.plain_text).join("") ?? "";
const identity = (r: Apartment) => text(r, "Listing ID").trim();
const unique = <T>(items: T[]) => (items.length === 1 ? items[0] : undefined);

const timestamp = (n: number | null): n is number =>
  n !== null && Number.isSafeInteger(n) && n >= 0;
const sent = (a: Receipt) =>
  a.state === "sent" && timestamp(a.message) && a.message > 0;

// Count one current review per home. A regular claim does not reference a batch,
// so this establishes order and identity only, never causation or a group read.
function trace(
  reviewed: RequestRow[],
  requests: RequestRow[],
  summaries: Set<number>,
  receipts: Receipt[],
  now: number,
) {
  const wait: number[] = [];
  const delay: number[] = [];
  let unknown = 0;
  for (const r of reviewed) {
    const { message, completed, submitted, checked } = r;
    if (
      !timestamp(completed) ||
      !timestamp(submitted) ||
      !timestamp(checked) ||
      !timestamp(r.created) ||
      r.created > submitted ||
      submitted > checked ||
      checked > completed ||
      !message ||
      !summaries.has(message)
    )
      continue;
    wait.push((checked - submitted) / 60000);
    const matches = receipts.filter(
      (a) => a.page === r.page || a.listing === r.listing,
    );
    if (!matches.length) continue;
    const a = unique(matches);
    if (
      !a ||
      a.page !== r.page ||
      a.listing !== r.listing ||
      !timestamp(a.created) ||
      a.created <= completed ||
      a.created > now ||
      !sent(a) ||
      requests.some((x) => x.message === a.message) ||
      receipts.some((x) => x !== a && x.message === a.message)
    ) {
      unknown++;
      continue;
    }
    delay.push((a.created - completed) / 60000);
  }
  return {
    reviewed: reviewed.length,
    summarized: wait.length,
    acknowledged: delay.length,
    unknown,
    noClaim: wait.length - delay.length - unknown,
    longestSubmitToTerminalMinutes: wait.length ? Math.max(...wait) : null,
    longestSummaryToClaimMinutes: delay.length ? Math.max(...delay) : null,
    firstMissing: !reviewed.length
      ? "review"
      : !wait.length
        ? "summary_or_timing"
        : !delay.length
          ? "regular_receipt"
          : "group_observation",
    intake: "not_measured",
    engagement: "not_measured",
  };
}

// Inputs are read separately. Never fill gaps from another page, request or delivery.
export function audit(
  rows: (Apartment & { last_edited_time?: string })[],
  records: ReviewRow[],
  requests: RequestRow[],
  receipts: Receipt[],
  since: number,
  now: number,
  cap: number,
) {
  if (
    !Number.isSafeInteger(since) ||
    since < 0 ||
    since > now ||
    !Number.isInteger(cap) ||
    cap < 1 ||
    cap > 2000
  )
    throw Error("Invalid interval");
  const evidence = collect(rows, records, now);
  const recent = requests.filter(
    (r) => r.completed !== null && r.completed > since && r.completed <= now,
  );
  const batches = new Set(recent.map((x) => x.batch));
  const messages = new Set<number>();
  const reviewed: RequestRow[] = [];
  const minutes: number[] = [];
  const orphaned = records.filter(
    (r) =>
      Date.parse(r.created_time) > since &&
      !requests.some(
        (x) =>
          x.page === text(r, "Apartment") &&
          x.batch === text(r, "Batch") &&
          x.listing === text(r, "Listing ID"),
      ),
  ).length;
  const outcomes = { Done: 0, Blocked: 0, Manual: 0, Failed: 0, Expired: 0 };
  let missing = 0,
    rs2 = 0,
    overLimit = 0,
    latest = 0,
    unedited = 0,
    unknownSummary = 0,
    invalid = 0,
    original = 0;
  const alerts = { confirmed: 0, unknown: 0, unmatched: 0 };
  for (const batch of batches) {
    const entries = requests.filter((x) => x.batch === batch);
    const { message, completed, created } = entries[0];
    if (
      !completed ||
      !Number.isSafeInteger(created) ||
      created > completed ||
      created < 0
    )
      invalid++;
    else minutes.push((completed - created) / 60000);
    if (
      !message ||
      !Number.isSafeInteger(message) ||
      message < 1 ||
      requests.some((r) => r.batch !== batch && r.message === message) ||
      entries.some(
        (e) =>
          !e.terminal || e.message !== message || e.completed !== completed,
      )
    )
      unknownSummary++;
    else messages.add(message);
  }
  for (const r of recent) {
    const { batch, page, listing, terminal } = r;
    if (!terminal || !Object.hasOwn(outcomes, terminal)) {
      invalid++;
      continue;
    }
    outcomes[terminal as keyof typeof outcomes]++;
    if (terminal === "Failed" || terminal === "Expired") continue;
    const row = unique(rows.filter((x) => compact(x.id) === page));
    const result = unique(
      records.filter(
        (x) =>
          x.properties.Request?.title?.map((t) => t.plain_text).join("") ===
          batch + ":" + page,
      ),
    );
    if (
      !row ||
      !result ||
      identity(row) !== listing ||
      result.properties.State?.select?.name !== terminal ||
      requests.filter((x) => x.batch === batch && x.page === page).length !== 1
    ) {
      missing++;
      continue;
    }
    const review = collect([row], [result], now).reviews.get(row.id);
    if (
      !review ||
      review.format !== "rs2" ||
      !review.body.trim() ||
      cleanReview(review.body) !== review.body ||
      text(result, "Batch") !== batch ||
      text(result, "Apartment") !== page
    ) {
      invalid++;
      continue;
    }
    rs2++;
    if (review.original) original++;
    const tooLong = text(result, "Result").length > cap;
    if (tooLong) overLimit++;
    if (evidence.reviews.get(row.id)?.at === review.at) {
      latest++;
      if (
        !tooLong &&
        timestamp(r.submitted) &&
        timestamp(r.checked) &&
        // Notion creation times may be rounded down to the minute.
        review.at >= Math.floor(r.submitted / 60000) * 60000 &&
        review.at <= r.checked &&
        rows.filter((x) => identity(x) === listing).length === 1
      )
        reviewed.push(r);
    }
    const edited = Date.parse(row.last_edited_time ?? "");
    if (edited < review.at) unedited++;
  }
  for (const a of receipts) {
    if (a.created <= since || a.created > now) continue;
    const row = unique(rows.filter((x) => compact(x.id) === a.page));
    if (!row || identity(row) !== a.listing) alerts.unmatched++;
    else if (sent(a)) alerts.confirmed++;
    else alerts.unknown++;
  }
  const gaps =
    orphaned +
    missing +
    invalid +
    overLimit +
    unknownSummary +
    evidence.invalid;
  return {
    queue: {
      total: evidence.total,
      formats: evidence.formats,
      pending: evidence.pending,
      invalid: evidence.invalid,
    },
    orphaned,
    batches: batches.size,
    longestBatchMinutes: minutes.length ? Math.max(...minutes) : null,
    requests: recent.length,
    homes: new Set(recent.map((r) => r.page)).size,
    outcomes,
    rs2,
    latest,
    original,
    overLimit,
    missing,
    invalid,
    unedited,
    manualHistoryUnknown: rs2 - unedited,
    summaryReceipts: messages.size,
    unknownSummary,
    alerts,
    trace: trace(reviewed, requests, messages, receipts, now),
    reader: gaps ? "inspect" : rs2 ? "observed" : "await_batch",
    monitorRead: "not_measured",
  };
}

function ledger<T>(query: string, limit = 2000): T[] {
  const [reply] = JSON.parse(
    wrangler(
      [
        "d1",
        "execute",
        "DB",
        "--remote",
        "--json",
        "--command",
        query + " LIMIT " + (limit + 1),
      ],
      undefined,
      25000,
    ),
  );
  if (
    !reply?.success ||
    !Array.isArray(reply.results) ||
    reply.results.length > limit
  )
    throw Error("Incomplete ledger");
  return reply.results;
}

type Scan = {
  started: number;
  finished: number | null;
  failed: number;
  inventory: string | null;
  regular: string | null;
};

// Only read the regular channel. A scan is an observation, never a unique home.
export function scanWindow(scans: Scan[], since: number, now: number) {
  if (!scans.length) return { state: "empty", regular: null };
  const totals = {
    eligible: 0,
    suppressed: 0,
    deferred: 0,
    claimed: 0,
    accepted: 0,
    failed: 0,
    unknown: 0,
  };
  const keys = Object.keys(totals) as (keyof typeof totals)[];
  let last = since,
    gap = 0,
    interrupted = 0,
    inventoryGaps = 0,
    unmeasured = 0;
  for (const s of scans) {
    if (
      !timestamp(s.started) ||
      s.started <= since ||
      s.started < last ||
      s.started > now
    )
      throw Error("Invalid observation");
    gap = Math.max(gap, s.started - last);
    last = s.started;
    if (s.inventory !== "complete" && s.inventory !== "empty") inventoryGaps++;
    if (s.failed || s.finished === null) interrupted++;
    if (
      !timestamp(s.finished) ||
      s.finished < s.started ||
      s.finished > now ||
      !s.regular
    ) {
      unmeasured++;
      continue;
    }
    const c = JSON.parse(s.regular);
    if (
      !keys.every(
        (k) => timestamp(c?.[k]) && Number.isSafeInteger(totals[k] + c[k]),
      )
    ) {
      unmeasured++;
      continue;
    }
    for (const k of keys) totals[k] += c[k];
  }
  const stale = now - last > 15 * 60000;
  return {
    state: stale
      ? "stale"
      : unmeasured ||
          interrupted ||
          inventoryGaps ||
          gap > 15 * 60000 ||
          now - since > 7 * 86400000
        ? "partial"
        : "observed",
    runs: scans.length,
    interrupted,
    inventoryGaps,
    unmeasured,
    latestStart: new Date(last).toISOString(),
    longestGapSeconds: Math.max(gap, now - last) / 1000,
    regular: unmeasured === scans.length ? null : totals,
  };
}

function readScans(since: number, now: number) {
  // Both boundaries are local integer timestamps, never raw command arguments.
  if (!timestamp(since) || !timestamp(now) || since > now)
    throw Error("Invalid interval");
  try {
    return scanWindow(
      ledger<Scan>(
        `SELECT started,finished,inventory,failure IS NOT NULL AS failed,json_extract(counts,'$.regular') AS regular FROM scan_history WHERE started>${since} AND started<=${now} ORDER BY started,id`,
        2016,
      ),
      since,
      now,
    );
  } catch {
    return { state: "unavailable", regular: null };
  }
}

async function run() {
  const { values } = parseArgs({
    options: {
      live: { type: "boolean" },
      since: { type: "string" },
      cap: { type: "string" },
      "scans-only": { type: "boolean" },
    },
  });
  const since = Date.parse(values.since ?? "");
  if (
    !values.live ||
    new Date(since).toISOString() !== values.since ||
    since > Date.now()
  )
    throw Error("Invalid invocation");
  const now = Date.now();
  const scans = readScans(since, now);
  if (values["scans-only"]) {
    console.log(
      JSON.stringify({ observed: new Date(now).toISOString(), scans }),
    );
    if (scans.state === "unavailable") process.exitCode = 1;
    return;
  }
  const vars = JSON.parse(readFileSync("wrangler.live.json", "utf8")).vars;
  const e = {
    NOTION_SOURCE: vars.NOTION_SOURCE,
    VERIFICATION_SOURCE:
      process.env.VERIFICATION_SOURCE || vars.VERIFICATION_SOURCE,
    NOTION:
      process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
      credentialStore().load("notion"),
  };
  const policy = { ...defaultPolicy, ...vars.SEARCH_POLICY };
  validatePolicy(policy);
  const rows = await apartments(e);
  const records = await reviewRecords(e);
  const requests = ledger<RequestRow>(
    "SELECT batch,page,listing,terminal,submitted,checked,created,completed,message FROM verification_requests JOIN verification_batches USING(batch)",
  );
  const receipts = ledger<Receipt>(
    "SELECT page,listing,state,message,created FROM alerts",
  );
  const cutoff = scanCutoff(vars.START ?? "1970-01-01", now);
  if (!Number.isFinite(cutoff)) throw Error("Invalid cutoff");
  const report = audit(
    rows,
    records,
    requests,
    receipts,
    since,
    now,
    Number(values.cap ?? 2000),
  );
  const shadow = shadowReport(
    rows.filter((r) => alertFor(r, cutoff, policy)),
    collect(rows, records, now),
    !!vars.START,
    now,
  );
  console.log(
    JSON.stringify({
      observed: new Date(now).toISOString(),
      ...report,
      scans,
      shadow,
    }),
  );
}
if (import.meta.main)
  run().catch(() => {
    console.error(
      "Acceptance incomplete. Check --live --since UTC_ISO, source access and D1 coverage.",
    );
    process.exitCode = 1;
  });
