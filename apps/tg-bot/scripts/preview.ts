import { existsSync, readFileSync } from "node:fs";
import {
  defaultPolicy,
  evaluateListing,
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
  type SkipReason,
} from "@rentswoop/housing";
import { validateNotionSchema } from "../src/notion-schema.ts";
import { scanQuery, scanCutoff } from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { validatePolicy } from "./policy.ts";

import { previewMetrics } from "./preview-metrics.ts";

class PreviewError extends Error {}

function fixture(today: string): Apartment[] {
  return [1450, 2200, 1500].map((rent, index) => ({
    id: String(index),
    url: "https://example.com/page/" + index,
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      "Listing ID": { rich_text: [{ plain_text: "example:" + index }] },
      URL: { url: "https://example.com/" + index },
      "First seen": { date: { start: today } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: rent },
      Score: { number: 88 },
      "Office transit": { number: 45 },
      "Beach car": { number: 12 },
      Fees: { number: index === 2 ? 50 : null },
      Parking: { number: index === 2 ? 100 : null },
    },
  }));
}

function auditReport(
  rows: Apartment[],
  since: number,
  policy: SearchPolicy,
  now: number,
) {
  const all = new Map<SkipReason, number>();
  for (const row of rows) {
    for (const reason of eligibilityBlockers(row, since, policy))
      all.set(reason, (all.get(reason) ?? 0) + 1);
  }
  console.log("All blockers across evaluated rows (overlap allowed):");
  for (const [reason, count] of all) console.log(reason, count);
  const metrics = previewMetrics(rows, policy, since, now);
  const { inactive, invalidDate, future, missingDate, stale, beforeSetup } =
    metrics.excluded;
  console.log(
    "Review counts exclude future and invalid dates. Eligibility above uses the original rules and can include future dates.",
  );
  console.log(
    "Review sample:",
    metrics.sampled
      ? metrics.active.total + "/" + metrics.sampled
      : "N/A (empty sample)",
    "active",
  );
  console.log(
    "Outside review: inactive",
    inactive,
    "missing date",
    missingDate,
    "invalid date",
    invalidDate,
    "future",
    future,
    "stale",
    stale,
    "before setup",
    beforeSetup,
  );
  console.log(
    "Review expiring rows first. Check source access for Blocked rows before filling missing evidence.",
  );
  console.log(
    "One next action per active row. Pending and Blocked are subsets of Active. Only observed rows are counted.",
  );
  for (const [name, c] of [
    ["Active", metrics.active],
    ["Pending", metrics.pending],
    ["Blocked", metrics.blocked],
  ] as const) {
    console.log(
      name +
        " (" +
        c.total +
        (c.total === 1 ? " row" : " rows") +
        "): expiring within 24h " +
        (c.total ? c.expiring + "/" + c.total : "N/A"),
    );
    if (!c.total) continue;
    for (const [code, counts] of Object.entries(c.actions)) {
      if (counts.total)
        console.log(
          "  " +
            code +
            ": " +
            counts.total +
            " (expiring within 24h: " +
            counts.expiring +
            ")",
        );
    }
    for (const [destination, r] of [
      ["Office", c.office],
      ["Beach", c.beach],
    ] as const)
      console.log(
        "  " +
          destination +
          " missing: car " +
          r.carMissing +
          ", transit " +
          r.transitMissing +
          ", both " +
          r.bothMissing +
          ", required but absent " +
          r.requiredMissing,
      );
    console.log("  Missing beds:", c.bedsMissing, "(required for Pending)");
    console.log(
      "  Missing Verified score:",
      c.verified ? c.missingVerifiedScore + "/" + c.verified : "N/A",
    );
    console.log(
      "  Partial costs:",
      c.partialCost,
      "| fees unknown",
      c.feesMissing,
      "zero",
      c.feesZero,
    );
    console.log(
      "  Parking: unknown",
      c.parkingMissing,
      "zero",
      c.parkingZero,
      "included",
      c.parkingIncluded,
      "conflict",
      c.parkingConflict,
    );
    console.log(
      "  Optional gaps: area",
      c.areaMissing,
      "photo",
      c.photoMissing,
    );
  }
}

function summarize(
  rows: Apartment[],
  since: number,
  policy: SearchPolicy,
  truncated: boolean,
  audit: boolean,
  now: number,
) {
  let matched = 0,
    partial = 0;
  const reasons = new Map<SkipReason, number>();
  for (const row of rows) {
    const result = evaluateListing(row, since, policy);
    if (result.status === "matched") {
      matched++;
      if (result.cost === "partial") partial++;
    } else reasons.set(result.reason, (reasons.get(result.reason) ?? 0) + 1);
  }
  if (!audit) console.log("UTC cutoff:", new Date(since).toISOString());
  if (truncated)
    console.log(
      "TRUNCATED after 10 pages. Counts cover only the returned sample.",
    );
  console.log("Rows evaluated:", rows.length);
  console.log("Eligible candidates:", matched);
  console.log("Candidates with partial costs:", partial);
  console.log("Skipped:", rows.length - matched);
  if (audit) console.log("Primary skip reasons (one per skipped row):");
  for (const [reason, count] of reasons) console.log(reason, count);
  if (audit) auditReport(rows, since, policy, now);
  console.log("Rows excluded by the Notion date filter cannot be counted.");
  console.log(
    "Eligibility precedes D1 deduplication, group checks and the four-card scan cap. No messages sent.",
  );
}

async function main(args: string[]) {
  const now = Date.now();
  const audit = args.includes("--audit");
  if (audit) args.splice(args.indexOf("--audit"), 1);
  if (!args.length || (args.length === 1 && args[0] === "--fixture")) {
    const today = new Date(now).toISOString().slice(0, 10);
    const rows = fixture(today);
    if (audit) {
      const examples = [
        { check: "Blocked", missingRoutes: true, urgent: true },
        { check: "Pending", missingRoutes: false, urgent: true },
        { check: "Pending", missingRoutes: true, urgent: true },
        { check: "Pending", missingRoutes: true, urgent: false },
      ];
      for (const { check, missingRoutes, urgent } of examples) {
        const row = structuredClone(rows[2]);
        const index = rows.length;
        row.id = String(index);
        row.url = "https://example.com/page/" + index;
        row.properties["Listing ID"] = {
          rich_text: [{ plain_text: "example:" + index }],
        };
        row.properties.URL = { url: "https://example.com/" + index };
        if (urgent)
          row.properties["First seen"] = {
            date: { start: new Date(now - 6.5 * 86400000).toISOString() },
          };
        delete row.properties.Score;
        row.properties.Check = { select: { name: check } };
        if (missingRoutes) {
          delete row.properties["Office transit"];
          delete row.properties["Beach car"];
          row.properties.Beds = { number: 2 };
        }
        rows.push(row);
      }
    }
    console.log(
      audit
        ? "Offline synthetic audit using the default policy and a seven-day window."
        : "Offline synthetic fixture using the default policy and today's UTC start.",
    );
    return summarize(
      rows,
      scanCutoff(audit ? "1970-01-01" : today, now),
      defaultPolicy,
      false,
      audit,
      now,
    );
  }
  const start = args[2];
  if (
    args.length !== 3 ||
    args[0] !== "--notion" ||
    args[1] !== "--start" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
    !Number.isFinite(Date.parse(start)) ||
    new Date(start).toISOString().slice(0, 10) !== start
  )
    throw new PreviewError(
      "Usage: pnpm preview [--audit] [--fixture | --notion --start YYYY-MM-DD]",
    );
  const since = scanCutoff(start, now);
  const live = existsSync("wrangler.live.json");
  const read = (name: string) => JSON.parse(readFileSync(name, "utf8"));
  const vars = read(live ? "wrangler.live.json" : "wrangler.json").vars;
  const policy = {
    ...defaultPolicy,
    ...vars.SEARCH_POLICY,
    ...(!live && existsSync("policy.local.json")
      ? read("policy.local.json")
      : {}),
  };
  validatePolicy(policy);
  const source = process.env.NOTION_SOURCE || vars.NOTION_SOURCE;
  if (!/^[a-zA-Z0-9-]+$/.test(source || ""))
    throw new PreviewError("Set NOTION_SOURCE to the data source ID.");
  const cache = credentialStore();
  const token =
    process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
    (cache.has("notion") && cache.load("notion"));
  if (!token)
    throw new PreviewError(
      "Supply RENTSWOOP_NOTION or an existing cached Notion credential.",
    );
  async function request<T>(path: string, body?: unknown) {
    const res = await fetch("https://api.notion.com/v1/" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        "Notion-Version": "2026-12-01",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok)
      throw new PreviewError(
        "Notion HTTP " +
          res.status +
          ". Check access and retry. No results reported.",
      );
    return res.json() as Promise<T>;
  }
  const schema = await request<{
    properties: Record<string, { type: string }>;
  }>("data_sources/" + source);
  try {
    validateNotionSchema(
      schema.properties,
      process.env.RATING_PROPERTY?.trim() || vars.RATING_PROPERTY || "Rating",
    );
  } catch {
    throw new PreviewError(
      "Notion schema mismatch. Check column names and types against docs/notion.md.",
    );
  }
  const rows: Apartment[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < 10; page++) {
    const query = scanQuery(source, since, cursor);
    const data = await request<{
      results: Apartment[];
      has_more: boolean;
      next_cursor: string | null;
    }>(query.path, query.body);
    if (!Array.isArray(data.results) || (data.has_more && !data.next_cursor))
      throw new PreviewError(
        "Incomplete Notion response. No results reported.",
      );
    rows.push(...data.results);
    cursor = data.next_cursor;
    if (!cursor) break;
  }
  console.log(
    live
      ? "Read-only Notion preview using local live policy."
      : "Read-only Notion preview using template and local policy overrides.",
  );
  summarize(rows, since, policy, Boolean(cursor), audit, now);
}
main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(
    error instanceof PreviewError
      ? error.message
      : "Preview failed. Check local configuration, credentials and Notion connectivity.",
  );
  process.exitCode = 1;
});
