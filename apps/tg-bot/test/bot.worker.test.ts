import { assert, vi, test, expect } from "vitest";
import { env as bindings } from "cloudflare:workers";
import schema from "../schema.sql?raw";
import { alertFor, type Property } from "@rentswoop/housing";
import worker, { scan, sendCard, coverPhoto } from "../src/worker.ts";
test("photo cards preserve rating buttons and only retry as text on explicit rejection", async () => {
  const env = { CHAT: "-4", TOKEN: "dummy", VERIFICATION_SOURCE: "queue" },
    row = sample(),
    a = alertFor(row, 0);
  const p = row.properties;
  assert.ok(a);
  const calls: { method: string; body: ReturnType<typeof JSON.parse> }[] = [];
  let status = 200;
  vi.stubGlobal(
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
  assert.strictEqual(calls[0].method, "sendPhoto");
  assert.strictEqual(calls[0].body.caption, a.text);
  assert.strictEqual(
    calls[0].body.reply_markup.inline_keyboard[1][4].callback_data,
    row.id + ":5",
  );
  expect(calls[0].body.reply_markup.inline_keyboard[2]).toEqual([
    { text: "🏠 Menu", callback_data: "menu" },
  ]);
  status = 400;
  await sendCard(env, row, a);
  assert.strictEqual(calls[2].method, "sendMessage");
  assert.deepEqual(calls[2].body.reply_markup, calls[0].body.reply_markup);
  for (status of [429, 503, 0])
    await expect(sendCard(env, row, a)).rejects.toThrow(
      status ? "HTTP " + status : "timeout",
    );
  assert.strictEqual(calls.length, 6);
  p["Photo URL"].url = "https://example.com/tracking.jpg";
  assert.strictEqual(coverPhoto(row), undefined);
  p["Photo URL"].url =
    "https://static.fotocasa.es/images/ads/fc78d3e5-accd-4a27-aba5-b2c65224f836?rule=web_504x504_jpg_70";
  assert.strictEqual(coverPhoto(row), undefined);
  p["Listing ID"].rich_text![0].plain_text = "fotocasa:2";
  assert.strictEqual(coverPhoto(row), p["Photo URL"].url);
});
function sample(
  values: Record<string, string | number | null | undefined> = {},
) {
  const properties: Record<string, Property> = {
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
test("D1 deduplication, webhook and vote isolation", async () => {
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  const env = {
    TOKEN: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "fake",
    DB,
    OWNER_ID: "10",
    RATING_PROPERTY: "My rating",
    GROUP_SIZE: "2",
    CHAT: "-4",
    HOOK: "abc",
    START: "2020-01-01",
  };
  let members = 2,
    sends = 0,
    patches: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (url: string, opts: { body: string; method: string }) => {
      if (url.includes("/query?")) {
        const fields = new URL(url).searchParams.getAll("filter_properties");
        assert.deepEqual(
          fields.sort(),
          [
            "Apartment",
            "Listing ID",
            "URL",
            "Photo URL",
            "First seen",
            "Stage",
            "Check",
            "Rent",
            "Parking",
            "Fees",
            "Garage",
            "Pets",
            "Beds",
            "Useful",
            "Office car",
            "Office transit",
            "Beach car",
            "Beach transit",
            "Score",
          ].sort(),
        );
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
  await expect(scan(env)).rejects.toThrow(/membership/);
  members = 2;
  await scan(env);
  await scan(env);
  assert.strictEqual(sends, 1);
  const req = new Request("https://example.com/telegram", { method: "POST" });
  assert.strictEqual((await worker.fetch(req, env)).status, 404);
  const u = (id: number, person: number, chat = -4) => ({
    update_id: id,
    callback_query: {
      id: "test",
      data: "a".repeat(32) + ":4",
      message: { message_id: 7, chat: { id: chat } },
      from: { id: person },
    },
  });
  await worker.fetch(
    new Request("https://example.com/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": env.HOOK },
      body: JSON.stringify(u(5, 10)),
    }),
    { ...env, RATING_PROPERTY: "Rent" },
  );
  expect(patches).toEqual([]);
  for (const event of [u(1, 99), u(2, 10, -8), u(3, 10), u(3, 10), u(4, 11)]) {
    const request = new Request("https://example.com/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": env.HOOK },
      body: JSON.stringify(event),
    });
    expect((await worker.fetch(request, env)).status).toBe(200);
  }
  assert.deepEqual(patches, [{ "My rating": { number: 4 } }]);
  expect(
    await DB.prepare("SELECT who,rating,done FROM votes")
      .all()
      .then((r) => r.results),
  ).toEqual([{ who: "My rating", rating: 4, done: 1 }]);
});
