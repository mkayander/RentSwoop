import { afterEach, expect, test, vi } from "vitest";
import { defaultPolicy } from "@rentswoop/housing";
import { shortlist } from "@rentswoop/housing/ranking";
import { assistant } from "../scripts/assistant.ts";
import { rankedInventory } from "../src/evidence.ts";
import type { Env } from "../src/transport.ts";

// No installed target, cache, database or API access.
vi.mock("node:fs", () => ({
  readFileSync: () =>
    JSON.stringify({
      vars: { NOTION_SOURCE: "inventory", VERIFICATION_SOURCE: "queue" },
    }),
}));
vi.mock("../scripts/wrangler.ts", () => ({
  wrangler: () => {
    throw Error("sentinel");
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("CLI and Worker share risk-adjusted scoring and keep review text private", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  vi.stubEnv("VERIFICATION_SOURCE", "queue");
  vi.stubEnv("RENTSWOOP_TELEGRAM", "123:test");
  const now = Date.now();
  const page = "a".repeat(32);
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  const rows = [
    {
      id: page,
      url: "https://example.test/1",
      properties: {
        Apartment: { title: [{ plain_text: "Example" }] },
        URL: { url: "https://example.test/1" },
        "Listing ID": rich("demo:1"),
        "First seen": {
          date: { start: new Date(now - 6 * 86400000).toISOString() },
        },
        Stage: { select: { name: "New" } },
        Check: { select: { name: "Pending" } },
        Rent: { number: 1200 },
        Beds: { number: 3 },
      },
    },
  ];
  const queue = [
    {
      created_time: new Date(now - 3600000).toISOString(),
      last_edited_time: new Date(now).toISOString(),
      properties: {
        Apartment: rich(page),
        Batch: rich("batch"),
        Request: { title: [{ plain_text: "batch:" + page }] },
        "Listing ID": rich("demo:1"),
        State: { select: { name: "Done" } },
        Result: rich('sentinel\nRS1:{"o":[15,30],"r":["sale"]}'),
      },
    },
  ];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/inventory/query?"))
      return Response.json({ results: rows, has_more: false });
    if (url.includes("/queue/query?"))
      return Response.json({ results: queue, has_more: false });
    throw Error("sentinel");
  });
  const picks = shortlist(
    await rankedInventory(
      {
        NOTION_SOURCE: "inventory",
        VERIFICATION_SOURCE: "queue",
        NOTION: "test",
      } as Env,
      rows,
      defaultPolicy,
      now,
    ),
  );
  const result = await assistant(["today", "--live", "--details"], now);
  expect(result.items?.[0]).toMatchObject({
    score: picks[0].score,
    office: 30,
    risks: ["sale"],
    action: "verify",
  });
  expect(result.brief).toMatchObject({
    urgent: ["demo:1"],
    recent: [],
    newRisks: [{ id: "demo:1", risks: ["sale"] }],
    next: "resolve_review_risks",
  });
  const doctor = await assistant(["doctor", "--live"], now);
  expect(doctor.diagnostics).toMatchObject({
    telegram: { status: "unavailable" },
    d1: { status: "unavailable" },
    notion: "ok",
  });
  expect(doctor.items).toBeUndefined();
  expect(JSON.stringify(doctor)).not.toContain("demo:1");
  expect(JSON.stringify([result, doctor])).not.toContain("sentinel");
  vi.stubGlobal("fetch", async () => {
    throw Error("sentinel");
  });
  await expect(assistant(["doctor", "--live"])).rejects.toThrow(
    "Unable to check Notion inventory.",
  );
});
