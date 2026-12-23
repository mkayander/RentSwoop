import { expect, vi, test } from "vitest";
import { env as bindings } from "cloudflare:workers";
import schema from "../schema.sql?raw";
import { scan, vote, type Env } from "../src/worker.ts";
import { quotaDay } from "../src/promising.ts";

function home(id: string) {
  const listing = "idealista:" + id;
  const observed = new Date(Date.now() - 10000).toISOString();
  return {
    id: id.repeat(32),
    url: "https://example.test",
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://www.idealista.com/inmueble/" + id + "/" },
      "Listing ID": { rich_text: [{ plain_text: listing }] },
      "First seen": { date: { start: observed } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      "Housing facts": {
        rich_text: [
          {
            plain_text: JSON.stringify({
              version: 1,
              listing,
              basis: "Floor plan",
              precision: "area",
              observed,
            }),
          },
        ],
      },
      Rent: { number: 900 },
      Fees: { number: 0 },
      Garage: { select: { name: "Included" } },
      Useful: { number: 80 },
      Beds: { number: 3 },
      "Office transit": { number: 15 },
      "Beach transit": { number: 10 },
      Score: { number: null as number | null },
      "Photo URL": {
        url: "https://img4.idealista.com/blur/500_375_mq/0/1.jpg",
      },
    },
  };
}

async function setup(rows: ReturnType<typeof home>[]) {
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await DB.exec(
    "DELETE FROM alerts;\nDELETE FROM promising_alerts;\nDELETE FROM votes;",
  );
  const env: Env = {
    TOKEN: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "homes",
    DB,
    OWNER_ID: "10",
    GROUP_SIZE: "2",
    CHAT: "-4",
    HOOK: "abc",
    START: "2020-01-01",
    PROMISING: "on",
    VERIFICATION_SOURCE: "queue",
    PROMISING_CAP: "1",
  };
  const calls: string[] = [];
  const state = { timeout: false, withdrawOnSecond: false };
  let reads = 0;
  const requestCreated = new Date().toISOString();
  vi.stubGlobal("fetch", async (url: string, init: { method: string }) => {
    if (url.includes("/homes/query?"))
      return Response.json({ results: rows, has_more: false });
    if (url.includes("/queue/query?")) {
      reads++;
      const page = rows[0].id;
      const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
      const review = {
        created_time: requestCreated,
        properties: {
          Request: { title: [{ plain_text: "a:" + page }] },
          Batch: rich("a"),
          Apartment: rich(page),
          "Listing ID": rich("idealista:1"),
          State: { select: { name: "Done" } },
          Result: rich(
            'Removed\nRS2:{"r":[],"original":{"rent":900,"available":false}}',
          ),
        },
      };
      return Response.json({
        results: state.withdrawOnSecond && reads >= 2 ? [review] : [],
        has_more: false,
      });
    }
    if (url.includes("/pages/")) {
      if (init.method === "PATCH") {
        calls.push("vote");
        return Response.json({ properties: { Rating: { number: 4 } } });
      }
      return Response.json({ ...rows[0], parent: { data_source_id: "homes" } });
    }
    const method = url.split("/").pop()!;
    if (method === "getChatMemberCount")
      return Response.json({ ok: true, result: 2 });
    if (method === "getChat")
      return Response.json({ ok: true, result: { type: "group", id: -4 } });
    calls.push(method);
    if (state.timeout) throw Error("timeout");
    if (method === "sendPhoto")
      return Response.json({ ok: false, error_code: 400 }, { status: 400 });
    return Response.json({ ok: true, result: { message_id: calls.length } });
  });
  return { env, calls, state, rows };
}
test("overlap, restart, rejected photo, vote, Early suppression and one Verified upgrade", async () => {
  const { env, calls, rows } = await setup([home("1"), home("2")]);
  await Promise.all([scan(env), scan(env)]);
  await scan({ ...env });
  expect(calls).toEqual(["sendPhoto", "sendMessage"]);
  expect(
    await env.DB.prepare("SELECT listing FROM promising_alerts").first(
      "listing",
    ),
  ).toBe("idealista:1");
  const callback_query = {
    id: "x",
    from: { id: 10 },
    message: { chat: { id: -4 }, message_id: 2 },
    data: rows[0].id + ":4",
  };
  await vote(env, {
    update_id: 41,
    callback_query: { ...callback_query, from: { id: 11 } },
  });
  await vote(env, { update_id: 42, callback_query });
  await vote(env, { update_id: 42, callback_query });
  expect(calls.filter((c) => c === "vote")).toHaveLength(1);
  const p = rows[0].properties;
  p.Check.select.name = "Pending";
  await scan(env);
  expect(calls.filter((c) => c === "sendMessage")).toHaveLength(1);
  p.Check.select.name = "Verified";
  p.Score.number = 80;
  await Promise.all([scan(env), scan(env)]);
  p.Score.number = null;
  await scan({ ...env, PROMISING_CAP: "2" });
  expect(calls.filter((c) => c === "sendMessage")).toHaveLength(3);
  expect(
    await env.DB.prepare("SELECT COUNT(*) FROM alerts").first("COUNT(*)"),
  ).toBe(1);
});
test("unknown outcome stays protected across kill switch and Verified upgrade", async () => {
  const { env, rows, calls, state } = await setup([home("1")]);
  state.timeout = true;
  await expect(scan(env)).rejects.toThrow("Delivery needs review");
  await scan(env);
  rows[0].properties.Score.number = 80;
  await scan({ ...env, PROMISING: "off" });
  expect(calls).toEqual(["sendPhoto"]);
});
test("rechecked withdrawal, duplicate IDs and disabled channels take no slots", async () => {
  const { env, rows, calls, state } = await setup([home("1")]);
  await scan({ ...env, PROMISING: undefined });
  rows.push(home("1"));
  await scan(env);
  rows.pop();
  state.withdrawOnSecond = true;
  await scan(env);
  expect(calls).toEqual([]);
  expect(
    await env.DB.prepare("SELECT COUNT(*) FROM promising_alerts").first(
      "COUNT(*)",
    ),
  ).toBe(0);
});
test("a local quota day spans the repeated hour and resets at midnight", () => {
  const day = (date: string) => quotaDay(Date.parse(date), "Europe/Madrid");
  expect(day("2026-10-25T00:30Z")).toBe(day("2026-10-25T01:30Z"));
  expect(day("2026-10-25T22:59Z")).not.toBe(day("2026-10-25T23:00Z"));
});
