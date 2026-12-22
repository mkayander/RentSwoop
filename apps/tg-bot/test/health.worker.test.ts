import { env as bindings } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { version } from "../package.json";
import worker from "../src/worker.ts";
import { apartments } from "../src/scan-query.ts";
import { failureCategory, notion, tg } from "../src/transport.ts";

const env = {
  DB: (bindings as { DB: D1Database }).DB,
  TOKEN: "dummy",
  NOTION: "dummy",
  CHAT: "-1",
  OWNER_ID: "2",
  HOOK: "dummy",
  START: "2026-01-01",
  GROUP_SIZE: "2",
  NOTION_SOURCE: "fake",
};

test("health exposes only release and constructs requests without traffic", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const req = new Request("https://example.org/health");
  const result = await worker.fetch(req, env);
  expect(result.status).toBe(200);
  expect(await result.text()).toBe("v" + version);
  expect(result.headers.get("cache-control")).toBe("no-store");
  const missing = await worker.fetch(req, { ...env, TOKEN: "" });
  expect(missing.status).toBe(503);
  expect(await missing.text()).toBe("");
  expect(fetch).not.toHaveBeenCalled();
});

test("outbound transports construct real workerd requests including pagination", async () => {
  const requests: Request[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    if (requests.length === 1)
      return Response.json({
        results: [{ id: "a" }],
        has_more: true,
        next_cursor: "next",
      });
    if (requests.length === 2)
      return Response.json({ results: [{ id: "b" }], has_more: false });
    return Response.json({ ok: true });
  });
  expect(await apartments(env)).toEqual([{ id: "a" }, { id: "b" }]);
  await tg(env, "getMe", {});
  await notion(env, "pages/fake", {}, "PATCH");
  expect(await requests[1].json()).toMatchObject({ start_cursor: "next" });
  expect(requests.map((r) => r.method)).toEqual([
    "POST",
    "POST",
    "POST",
    "PATCH",
  ]);
  expect(requests.every((r) => r.redirect === "manual")).toBe(true);
});

test("incomplete results and source outages never yield partial inventory", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: true, next_cursor: "same" }),
  );
  await expect(apartments(env)).rejects.toThrow("Incomplete lead list");
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(apartments(env).catch(failureCategory)).resolves.toBe("notion");
  await expect(tg(env, "getMe", {}).catch(failureCategory)).resolves.toBe(
    "telegram",
  );
  expect(failureCategory(Error("D1_ERROR: private"))).toBe("d1");
  expect(failureCategory(Error("Invalid start date"))).toBe("configuration");
  expect(failureCategory(Error("private"))).toBe("worker");
  await expect(
    worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, env),
  ).rejects.toThrow("Scheduled operation failed: notion");
});

test("webhook failures log a category only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const req = new Request("https://example.org/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": env.HOOK },
    body: "private invalid JSON",
  });
  const result = await worker.fetch(req, env);
  expect(result.status).toBe(503);
  expect(await result.text()).toBe("");
  expect(log.mock.calls).toEqual([["Webhook failure", "worker"]]);
});

test("a contradictory last page cannot authorize a provisional decision", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: false, next_cursor: "pending" }),
  );
  await expect(apartments(env, false, true, true)).rejects.toThrow(
    "Incomplete lead list",
  );
});
