import { assert, vi, test, expect } from "vitest";
import { env as bindings } from "cloudflare:workers";
import schema from "../schema.sql?raw";
import { alertFor, type Property } from "@rentswoop/housing";
import worker, { scan, sendCard, coverPhoto, vote } from "../src/worker.ts";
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
      if (opts.method === "GET" && url.endsWith("/pages/" + sample().id))
        return Response.json({
          ...sample(),
          parent: { data_source_id: env.NOTION_SOURCE },
        });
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

test("regular card votes require the same live Notion page, source and full listing ID", async () => {
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  const env = {
    TOKEN: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "d".repeat(32),
    DB,
    OWNER_ID: "10",
    GROUP_SIZE: "2",
    CHAT: "-4",
    HOOK: "abc",
    START: "2020-01-01",
  };
  const page = "f".repeat(32);
  await DB.prepare(
    "INSERT INTO alerts(listing,page,state,created,message) VALUES(?,?,'sent',0,8)",
  )
    .bind("sample:1", page)
    .run();
  const live = {
    properties: {
      "Listing ID": {
        rich_text: [{ plain_text: "sample:" }, { plain_text: "1" }],
      },
    },
    id: "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
    parent: { data_source_id: "dddddddd-dddd-dddd-dddd-dddddddddddd" },
  };
  const methods: string[] = [];
  let current: object = live;
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { method: string; body: string }) => {
      if (url.endsWith("/answerCallbackQuery"))
        return Response.json({ ok: true });
      expect(url).toBe("https://api.notion.com/v1/pages/" + page);
      methods.push(init.method);
      return Response.json(
        init.method === "GET" ? current : JSON.parse(init.body),
      );
    },
  );
  const tap = (update_id: number, message_id = 8) =>
    vote(env, {
      update_id,
      callback_query: {
        id: "example",
        data: page + ":4",
        from: { id: 10 },
        message: { message_id, chat: { id: -4 } },
      },
    });
  await tap(10, 9);
  expect(methods).toEqual([]);
  const invalid = [
    { archived: true },
    { in_trash: true },
    { id: "c".repeat(32) },
    { parent: undefined },
    { parent: { data_source_id: "e".repeat(32) } },
    { properties: {} },
    {
      properties: { "Listing ID": { rich_text: [{ plain_text: "other:1" }] } },
    },
    {
      properties: { "Listing ID": { rich_text: [{ plain_text: "sample:2" }] } },
    },
  ];
  for (const [i, change] of invalid.entries()) {
    current = { ...live, ...change };
    await tap(11 + i);
  }
  expect(methods).toEqual(invalid.map(() => "GET"));
  expect(
    await DB.prepare("SELECT 1 FROM votes WHERE page=?").bind(page).first(),
  ).toBeNull();
  current = live;
  await tap(20);
  expect(methods.slice(-2)).toEqual(["GET", "PATCH"]);
  expect(
    await DB.prepare("SELECT rating,done FROM votes WHERE page=?")
      .bind(page)
      .first(),
  ).toEqual({ rating: 4, done: 1 });
});

const dated =
  "https://static.fotocasa.es/images/anuncio/2026/01/02/123456789/9876543210.jpg?rule=web_504x504_jpg_70";
function withCover(url: string) {
  const row = sample();
  row.properties["Listing ID"] = {
    rich_text: [{ plain_text: "fotocasa:" }, { plain_text: "123456789" }],
  };
  row.properties["Photo URL"] = { url };
  return row;
}
test("dated covers require the exact full identity and canonical path", () => {
  for (const bad of [
    dated.replace("123456789", "12345678"),
    dated.replace("01/02", "02/29"),
    dated.replace("01/02", "13/01"),
    dated.replace("https:", "http:"),
    dated.replace("//", "//user@"),
    dated.replace(".es/", ".es.evil/"),
    dated.replace(".es/", ".es:443/"),
    dated + "&extra=1",
    dated + "#fragment",
    dated.replace("/02/", "%2f02/"),
    dated.replace("/02/", "/../02/"),
    dated.replace("web", "raw"),
    dated.replace("504", "5000"),
    dated + "0",
    dated.replace("jpg?", "png?"),
  ])
    expect(coverPhoto(withCover(bad))).toBeUndefined();
  const row = withCover(dated);
  row.properties["Listing ID"].rich_text!.push({ plain_text: ":1" });
  expect(coverPhoto(row)).toBeUndefined();
});
test.each([200, 400, 0])(
  "dated photo delivery outcome %i keeps one claim",
  async (status) => {
    const DB = (bindings as { DB: D1Database }).DB;
    await DB.exec(
      schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
    );
    const env = {
      TOKEN: "dummy",
      NOTION: "dummy",
      NOTION_SOURCE: "fake",
      DB,
      OWNER_ID: "10",
      GROUP_SIZE: "2",
      CHAT: "-4",
      HOOK: "abc",
      START: "2020-01-01",
    };
    const photo =
      status === 200 ? dated : dated.replace("web_504x504", "f_640x480");
    const calls: string[] = [];
    const photos: string[] = [];
    const row = withCover(photo);
    row.id = "b".repeat(32);
    await DB.prepare("DELETE FROM alerts WHERE listing=?")
      .bind("fotocasa:123456789")
      .run();
    vi.stubGlobal("fetch", async (url: string, opts: { body: string }) => {
      if (url.includes("/query?")) return Response.json({ results: [row] });
      if (url.endsWith("/getChatMemberCount"))
        return Response.json({ ok: true, result: 2 });
      if (url.endsWith("/getChat"))
        return Response.json({ ok: true, result: { type: "group", id: -4 } });
      const method = url.split("/").pop()!;
      calls.push(method);
      if (method === "sendPhoto") {
        photos.push(JSON.parse(opts.body).photo);
        if (!status) throw Error("timeout");
        if (status === 400)
          return Response.json({ ok: false, error_code: 400 }, { status });
      }
      return Response.json({ ok: true, result: { message_id: 7 } });
    });
    const failure = await scan(env).catch((error: Error) => error.message);
    expect(failure).toBe(status ? undefined : "Delivery needs review");
    expect(photos).toEqual([photo]);
    await scan(env);
    expect(calls).toEqual(
      status === 400 ? ["sendPhoto", "sendMessage"] : ["sendPhoto"],
    );
    expect(
      (
        await DB.prepare("SELECT listing FROM alerts WHERE page=?")
          .bind(row.id)
          .all()
      ).results,
    ).toEqual([{ listing: "fotocasa:123456789" }]);
  },
);
