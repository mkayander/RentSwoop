import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { alertFor } from "@rentswoop/housing";
import worker, { scan, vote, sendCard, coverPhoto } from "../src/worker.ts";
test("photo cards preserve rating buttons and only retry as text on explicit rejection", async (t) => {
  const env = { CHAT: "-4", TOKEN: "dummy" },
    row = sample(),
    a = alertFor(row, 0);
  const p = row.properties;
  assert.ok(a);
  const calls: { method: string; body: ReturnType<typeof JSON.parse> }[] = [];
  let status = 200;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, opts: { body: string; method: string }) => {
      calls.push({
        method: url.split("/").pop()!,
        body: JSON.parse(opts.body),
      });
      if (status === 0) throw Error("timeout");
      if (url.endsWith("sendPhoto") && status !== 200)
        return Response.json({ ok: false, error_code: status }, { status });
      return Response.json({ ok: true, result: { message_id: 7 } });
    },
  );
  p["Listing ID"].rich_text![0].plain_text = "idealista:1";
  p["Photo URL"] = {
    url: "https://img4.idealista.com/blur/500_375_mq/0/1.jpg",
  };
  await sendCard(env, row, a);
  assert.equal(calls[0].method, "sendPhoto");
  assert.equal(calls[0].body.caption, a.text);
  assert.equal(
    calls[0].body.reply_markup.inline_keyboard[1][4].callback_data,
    row.id + ":5",
  );
  status = 400;
  await sendCard(env, row, a);
  assert.equal(calls[2].method, "sendMessage");
  assert.deepEqual(calls[2].body.reply_markup, calls[0].body.reply_markup);
  for (status of [429, 503, 0]) await assert.rejects(sendCard(env, row, a));
  assert.equal(calls.length, 6);
  p["Photo URL"].url = "https://example.com/tracking.jpg";
  assert.equal(coverPhoto(row), undefined);
  p["Photo URL"].url =
    "https://static.fotocasa.es/images/ads/fc78d3e5-accd-4a27-aba5-b2c65224f836?rule=web_504x504_jpg_70";
  assert.equal(coverPhoto(row), undefined);
  p["Listing ID"].rich_text![0].plain_text = "fotocasa:2";
  assert.equal(coverPhoto(row), p["Photo URL"].url);
});
function sample(
  values: Record<string, string | number | null | undefined> = {},
) {
  const properties: Record<string, import("@rentswoop/housing").Property> = {
    Apartment: { title: [{ plain_text: "Flat" }] },
    URL: { url: "https://example.com/flat" },
    "Listing ID": { rich_text: [{ plain_text: "test:1" }] },
    "First seen": { date: { start: new Date().toISOString().slice(0, 10) } },
  };
  for (const [k, v] of Object.entries({
    Stage: "New",
    Check: "Verified",
    Rent: 1500,
    Score: 88,
    Beds: 2,
    "Office car": 50,
    "Beach transit": 15,
    ...values,
  }))
    properties[k] =
      typeof v === "string" ? { select: { name: v } } : { number: v };
  return { properties, id: "a".repeat(32), url: "https://notion.so/example" };
}
test("budget, restrictions, routes, freshness and score", () => {
  assert.match(alertFor(sample(), 0)!.text, /от €1500/);
  for (const v of [
    { Pets: "No" },
    { Stage: "History" },
    { Stage: "Closed" },
    { Check: "Conflict" },
    { Check: "Removed" },
    { Score: 79 },
    { Parking: 301 },
    { "Office car": 51 },
    { "Beach transit": 31 },
    { Rent: null },
  ])
    assert.equal(alertFor(sample(v), 0), undefined);
  assert.equal(alertFor(sample(), Date.now() + 1000), undefined);
  assert.ok(alertFor(sample({ Fees: 100, Parking: 200 }), 0));
});
test("early signal must have evidence", () => {
  assert.match(
    alertFor(sample({ Check: "Pending", Score: null }), 0)!.text,
    /не проверено/,
  );
  assert.equal(
    alertFor(sample({ Check: "Pending", "Office car": null }), 0),
    undefined,
  );
});
test("SQLite deduplication, webhook and vote isolation", async (t) => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("schema.sql", "utf8"));
  const DB = {
    prepare(sql: string) {
      const s = db.prepare(sql);
      return {
        bind(...args: (string | number)[]) {
          return {
            run: () => ({ meta: s.run(...args) }),
            first: () => s.get(...args),
          };
        },
      };
    },
  };
  const env = {
    TOKEN: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "fake",
    DB: DB as unknown as D1Database,
    MAX: "10",
    GROUP_SIZE: "2",
    CHAT: "-4",
    HOOK: "abc",
    START: "2020-01-01",
  };
  let members = 2,
    sends = 0,
    patches: unknown[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, opts: { body: string; method: string }) => {
      if (url.includes("/query?")) {
        const fields = new URL(url).searchParams.getAll("filter_properties");
        for (const name of [
          "URL",
          "Listing ID",
          "Rent",
          "Check",
          "Office car",
          "Beach transit",
          "First seen",
        ])
          assert.ok(fields.includes(name));
        return Response.json({ results: [sample(), sample()] });
      }
      if (url.endsWith("/getChatMemberCount"))
        return Response.json({ ok: true, result: members });
      if (url.endsWith("/getChat"))
        return Response.json({ ok: true, result: { type: "group", id: -4 } });
      if (url.endsWith("/sendMessage")) {
        sends++;
        return Response.json({ ok: true, result: { message_id: 7 } });
      }
      if (opts.method === "PATCH") {
        const data = JSON.parse(opts.body);
        patches.push(data.properties);
        return Response.json(data);
      }
      return Response.json({ ok: true });
    },
  );
  members = 3;
  await assert.rejects(scan(env), /membership/);
  members = 2;
  await scan(env);
  await scan(env);
  assert.equal(sends, 1);
  const req = new Request("https://example.com/telegram", { method: "POST" });
  assert.equal((await worker.fetch(req, env)).status, 404);
  const u = (id: number, person: number, chat = -4) => ({
    update_id: id,
    callback_query: {
      id: "test",
      data: "a".repeat(32) + ":4",
      message: { message_id: 7, chat: { id: chat } },
      from: { id: person },
    },
  });
  for (const event of [u(1, 99), u(2, 10, -8), u(3, 10), u(3, 10), u(4, 11)])
    await vote(env, event);
  assert.deepEqual(patches, [{ Max: { number: 4 } }]);
  db.close();
});
import { telegramClient, readPairing } from "../scripts/telegram-setup.ts";
test("Telegram pairing recovers from connection resets and ignores unrelated messages", async () => {
  const command = "/max@sample_bot one-time";
  const message = {
    text: command,
    chat: { type: "group", id: -4 },
    from: { id: 10 },
  };
  let requests = 0,
    questions = 0;
  const client = telegramClient("dummy", {
    wait: async () => {},
    log: () => {},
    request: async (url, opts) => {
      assert.equal(new Headers(opts.headers).get("Connection"), "close");
      requests++;
      if (requests <= 4)
        throw new Error("fetch failed", { cause: { code: "ECONNRESET" } });
      return Response.json({
        ok: true,
        result:
          requests === 5
            ? [{ message: { ...message, chat: { type: "private" } } }]
            : [{ message }],
      });
    },
  });
  assert.deepEqual(
    await readPairing(client, command, async () => {
      questions++;
      return "";
    }),
    message,
  );
  assert.equal(questions, 2);
  assert.equal(requests, 6);
});
test("Telegram reports the failed method without printing a token", async () => {
  const client = telegramClient("dummy", {
    request: async () => Response.json({ ok: false }, { status: 401 }),
  });
  await assert.rejects(
    client("getUpdates"),
    /^Error: Telegram getUpdates HTTP 401\. Check the BotFather token\.$/,
  );
});
