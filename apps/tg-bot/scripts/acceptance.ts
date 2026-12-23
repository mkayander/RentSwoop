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
    if (text(result, "Result").length > cap) overLimit++;
    if (evidence.reviews.get(row.id)?.at === review.at) latest++;
    const edited = Date.parse(row.last_edited_time ?? "");
    if (edited < review.at) unedited++;
  }
  for (const a of receipts) {
    if (a.created <= since || a.created > now) continue;
    const row = unique(rows.filter((x) => compact(x.id) === a.page));
    if (!row || identity(row) !== a.listing) alerts.unmatched++;
    else if (
      a.state === "sent" &&
      Number.isSafeInteger(a.message) &&
      a.message !== null &&
      a.message > 0
    )
      alerts.confirmed++;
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
    reader: gaps ? "inspect" : rs2 ? "observed" : "await_batch",
    monitorRead: "not_measured",
  };
}

function ledger<T>(query: string): T[] {
  const [reply] = JSON.parse(
    wrangler(
      [
        "d1",
        "execute",
        "DB",
        "--remote",
        "--json",
        "--command",
        query + " LIMIT 2001",
      ],
      undefined,
      25000,
    ),
  );
  if (
    !reply?.success ||
    !Array.isArray(reply.results) ||
    reply.results.length > 2000
  )
    throw Error("Incomplete ledger");
  return reply.results;
}

async function run() {
  const { values } = parseArgs({
    options: {
      live: { type: "boolean" },
      since: { type: "string" },
      cap: { type: "string" },
    },
  });
  const since = Date.parse(values.since ?? "");
  if (
    !values.live ||
    new Date(since).toISOString() !== values.since ||
    since > Date.now()
  )
    throw Error("Invalid invocation");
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
  const now = Date.now();
  const rows = await apartments(e);
  const records = await reviewRecords(e);
  const requests = ledger<RequestRow>(
    "SELECT batch,page,listing,terminal,created,completed,message FROM verification_requests JOIN verification_batches USING(batch)",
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
