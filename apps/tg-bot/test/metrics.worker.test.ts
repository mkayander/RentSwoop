import { env as bindings } from "cloudflare:workers";
import { test, expect, vi, beforeEach } from "vitest";
import schema from "../schema.sql?raw";
import worker from "../src/worker.ts";
import { observe, scanHealth } from "../src/metrics.ts";

const DB = (bindings as { DB: D1Database }).DB;
const env = {
  DB,
  CHAT: "-7",
  GROUP_SIZE: "2",
  OWNER_ID: "1",
  TOKEN: "88:test",
  NOTION: "test",
  HOOK: "test",
  NOTION_SOURCE: "homes",
  START: "2020-01-01",
};
const tick = (e = env) =>
  worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, e);
beforeEach(async () => {
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await DB.exec("DELETE FROM scan_history;\nDELETE FROM alerts;");
});
test("empty, stale and incomplete are distinct and failure preserves prior read", async () => {
  expect(await scanHealth(DB, Date.now())).toEqual({ state: "never" });
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: false }),
  );
  await Promise.all([tick(), tick()]);
  const good = await scanHealth(DB, Date.now());
  expect(good).toMatchObject({ state: "empty", runs: 2, lastQueue: null });
  expect((await scanHealth(DB, Date.now() + 16 * 60000)).state).toBe("stale");
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: true, next_cursor: null }),
  );
  await expect(tick()).rejects.toThrow("Scheduled operation failed: notion");
  expect(await scanHealth(DB, Date.now())).toMatchObject({
    state: "incomplete",
    failure: "notion",
    lastInventory: good.lastInventory,
    interruptions: 1,
  });
  await expect(
    tick({ ...env, DB: undefined as unknown as D1Database }),
  ).rejects.toThrow("Scheduled operation failed: d1");
  let attempts = 0;
  await observe({} as D1Database, Date.now(), async () => {
    attempts++;
  });
  expect(attempts).toBe(1);
});
test.each(["timeout", "invalid", "rejected", "queue", "withdrawn", "expired"])(
  "scheduled outcome %s protects claims",
  async (mode) => {
    const page = "c".repeat(32);
    const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
    const now = Date.now();
    const row = {
      id: page,
      url: "https://notion.so/example",
      properties: {
        Apartment: { title: [{ plain_text: "Example" }] },
        URL: { url: "https://example.test/1" },
        "Listing ID": rich("demo:1"),
        "First seen": {
          date: {
            start: new Date(
              now - (mode === "expired" ? 8 : 1) * 86400000,
            ).toISOString(),
          },
        },
        Stage: { select: { name: "New" } },
        Check: { select: { name: "Verified" } },
        Rent: { number: 1200 },
        Score: { number: 80 },
        "Beach car": { number: 15 },
        "Office transit": { number: 20 },
      },
    };
    const review = {
      created_time: new Date(now).toISOString(),
      properties: {
        Apartment: rich(page),
        Batch: rich("batch"),
        Request: { title: [{ plain_text: "batch:" + page }] },
        "Listing ID": rich("demo:1"),
        State: { select: { name: "Done" } },
        Result: rich(
          'Removed\nRS2:{"r":[],"original":{"rent":1200,"available":false}}',
        ),
      },
    };
    let sends = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/homes/query?"))
        return Response.json({ results: [row], has_more: false });
      if (url.includes("/queue/query?"))
        return Response.json({
          results: mode === "withdrawn" ? [review] : [],
          has_more: mode === "queue",
        });
      if (url.endsWith("getChat"))
        return Response.json({ ok: true, result: { type: "group", id: -7 } });
      if (url.endsWith("getChatMemberCount"))
        return Response.json({ ok: true, result: 2 });
      if (!url.endsWith("sendMessage")) throw Error("unexpected call");
      sends++;
      if (mode === "timeout") throw Error("timeout");
      if (mode === "invalid") return Response.json({ ok: true, result: {} });
      return Response.json({ ok: false, error_code: 403 }, { status: 403 });
    });
    const target = {
      ...env,
      VERIFICATION_SOURCE: "queue",
      WITHDRAWAL_GUARD: "on",
    };
    const run = () => tick(target).catch((err: Error) => err.message);
    const outcome = await run();
    const failed =
      mode === "timeout" || mode === "invalid" || mode === "rejected";
    expect(outcome).toBe(
      failed
        ? "Scheduled operation failed: telegram"
        : mode === "queue"
          ? "Scheduled operation failed: verification queue"
          : undefined,
    );
    await run();
    expect(sends).toBe(Number(failed));
    expect(
      await DB.prepare(
        "SELECT count(*) n FROM alerts WHERE state='review'",
      ).first("n"),
    ).toBe(Number(failed));
    expect(await scanHealth(DB, Date.now())).toMatchObject({
      totals: {
        regular: {
          unknown: Number(mode === "timeout" || mode === "invalid"),
          failed: Number(mode === "rejected"),
          deferred: mode === "withdrawn" || mode === "queue" ? 2 : 0,
          claimed: Number(failed),
          accepted: 0,
        },
      },
    });
  },
);

test("pruning keeps the newest seven days and a broken diagnostic never replays work", async () => {
  const now = Date.now();
  await DB.prepare(
    "INSERT INTO scan_history(started,scheduled,version) VALUES(?,?,?)",
  )
    .bind(now - 8 * 86400000, now - 8 * 86400000, "old")
    .run();
  await observe(DB, now, async (metrics) => {
    metrics.inventory = "empty";
  });
  expect(
    await DB.prepare("SELECT count(*) n FROM scan_history").first("n"),
  ).toBe(1);
  let operations = 0;
  await observe(DB, now, async () => {
    operations++;
    await DB.exec("DROP TABLE scan_history");
  });
  expect(operations).toBe(1);
});
