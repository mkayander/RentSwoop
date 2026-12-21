import { existsSync, readFileSync } from "node:fs";
import {
  defaultPolicy,
  evaluateListing,
  type Apartment,
  type SearchPolicy,
  type SkipReason,
} from "@rentswoop/housing";
import { validateNotionSchema } from "../src/notion-schema.ts";
import { scanQuery, scanCutoff } from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { validatePolicy } from "./policy.ts";

class PreviewError extends Error {}

function fixture(): Apartment[] {
  const today = new Date().toISOString().slice(0, 10);
  return [1450, 2200, 1500].map((rent, index) => ({
    id: String(index),
    url: "https://example.com/",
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

function summarize(
  rows: Apartment[],
  since: number,
  policy: SearchPolicy,
  truncated: boolean,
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
  console.log("UTC cutoff:", new Date(since).toISOString());
  if (truncated)
    console.log(
      "TRUNCATED after 10 pages. Counts cover only the returned sample.",
    );
  console.log("Rows evaluated:", rows.length);
  console.log("Eligible candidates:", matched);
  console.log("Candidates with partial costs:", partial);
  console.log("Skipped:", rows.length - matched);
  for (const [reason, count] of reasons) console.log(reason, count);
  console.log("Rows excluded by the Notion date filter cannot be counted.");
  console.log(
    "Eligibility precedes D1 deduplication, group checks and the four-card scan cap. No messages sent.",
  );
}

async function main(args: string[]) {
  if (!args.length || (args.length === 1 && args[0] === "--fixture")) {
    console.log(
      "Offline synthetic fixture using the default policy and today's UTC start.",
    );
    return summarize(
      fixture(),
      scanCutoff(new Date().toISOString().slice(0, 10)),
      defaultPolicy,
      false,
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
      "Usage: pnpm preview [--fixture | --notion --start YYYY-MM-DD]",
    );
  const since = scanCutoff(start);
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
  summarize(rows, since, policy, Boolean(cursor));
}
main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(
    error instanceof PreviewError
      ? error.message
      : "Preview failed. Check local configuration, credentials and Notion connectivity.",
  );
  process.exitCode = 1;
});
