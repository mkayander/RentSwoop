import { test, vi, expect } from "vitest";
import { env as bindings } from "cloudflare:workers";
import { defaultPolicy } from "@rentswoop/housing";
import schema from "../schema.sql?raw";
import worker, { type Env } from "../src/worker.ts";
import { progress } from "../src/verification.ts";

function row(letter: string, check = "Pending") {
  return {
    id: letter.repeat(32),
    url: "https://notion.so/example",
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.com/flat" },
      "Listing ID": { rich_text: [{ plain_text: "test:" + letter }] },
      Stage: { select: { name: "New" } },
      Check: { select: { name: check } },
      "First seen": { date: { start: new Date().toISOString().slice(0, 10) } },
      Rent: { number: 1200 },
      Beds: { number: 2 },
    },
  };
}

async function setup() {
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await DB.exec(
    "DELETE FROM command_updates;\nDELETE FROM command_messages;\nDELETE FROM verification_requests;\nDELETE FROM verification_batches;\nDELETE FROM verification_submission;",
  );
  const e: Env = {
    DB,
    CHAT: "-7",
    GROUP_SIZE: "2",
    MAX: "1",
    NOTION_SOURCE: "homes",
    TOKEN: "88:synthetic",
    NOTION: "test",
    HOOK: "secret",
    COMMAND_HOOK: "new",
    VERIFICATION_SOURCE: "queue",
    START: "2020-01-01",
    REVIEW_UTC: "17:00",
  };
  const state = {
    rows: [row("a"), row("b"), row("c", "Blocked")],
    regular: false,
    badCursor: false,
    badQueue: false,
    failed: false,
    done: false,
    members: 2,
    rejectPhoto: false,
    rejectCallback: false,
    patches: [] as { page: string; properties: unknown }[],
    allowRating: false,
    evidence: "Evidence checked",
    mediaCalls: [] as {
      method: string;
      caption: string;
      photo?: string;
      urls: string[];
      message: number;
    }[],
  };
  let id = 0,
    mid = 100;
  const sent: { text: string; buttons: string[]; message: number }[] = [];
  const calls: string[] = [];
  const requestCreated = new Date().toISOString();
  const queue: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { body: string; method: string }) => {
      if (init.method === "GET" && url.includes("/pages/")) {
        const home = state.rows.find((r) => url.endsWith("/" + r.id));
        return home
          ? Response.json({
              ...home,
              parent: { data_source_id: e.NOTION_SOURCE },
            })
          : new Response(null, { status: 404 });
      }
      const b = JSON.parse(init.body);
      const name = url.split("/").at(-1)!;
      calls.push(name);
      const ok = (result: unknown) => Response.json({ ok: true, result });
      if (init.method === "PATCH") {
        if (!state.allowRating) throw Error("unexpected listing write");
        state.patches.push({ page: name, properties: b.properties });
        return Response.json(b);
      }
      if (name === "getMe") return ok({ username: "sample_bot" });
      if (name === "getChat") return ok({ type: "group", id: -7 });
      if (name === "getChatMemberCount") return ok(state.members);
      if (name === "answerCallbackQuery") {
        if (state.rejectCallback) throw Error("expired callback");
        return ok(true);
      }
      if (
        [
          "sendMessage",
          "sendPhoto",
          "editMessageMedia",
          "editMessageText",
        ].includes(name)
      ) {
        const card = b.media ?? b;
        state.mediaCalls.push({
          method: name,
          caption: card.caption ?? b.text,
          photo: card.photo ?? card.media,
          urls: b.reply_markup.inline_keyboard
            .flat()
            .map((k: { url?: string }) => k.url)
            .filter(Boolean),
          message: b.message_id,
        });
        if (card.caption && state.rejectPhoto)
          return Response.json({ ok: false, error_code: 400 }, { status: 400 });
        const message = b.message_id ?? ++mid;
        sent.push({
          text: b.text ?? card.caption,
          buttons: b.reply_markup.inline_keyboard
            .flat()
            .map((k: { callback_data?: string }) => k.callback_data)
            .filter(Boolean),
          message,
        });
        if (state.failed) throw Error("ambiguous response");
        return ok({ message_id: message });
      }
      if (url.includes("/homes/query?")) {
        if (b.filter.property)
          return Response.json({
            results: state.regular ? state.rows : [],
            has_more: false,
          });
        if (!b.filter.or || !url.includes("filter_properties=Check"))
          throw Error("invalid query");
        if (!b.start_cursor)
          return Response.json({
            results: state.rows.slice(0, 1),
            has_more: true,
            next_cursor: state.badCursor ? null : "more",
          });
        return Response.json({ results: state.rows.slice(1), has_more: false });
      }
      if (name === "pages" && b.parent.data_source_id === "queue") {
        const props = b.properties;
        for (const key of ["Request", "Listing ID", "Apartment", "Batch"]) {
          const type = key === "Request" ? "title" : "rich_text";
          props[key][type] = [{ plain_text: props[key][type][0].text.content }];
        }
        queue.push(props);
        return Response.json({});
      }
      if (state.badQueue && url.includes("/queue/query?"))
        return Response.json({
          results: [],
          has_more: true,
          next_cursor: null,
        });
      if (url.includes("/queue/query?"))
        return Response.json({
          results: queue.map((p) => ({
            created_time: requestCreated,
            last_edited_time: new Date().toISOString(),
            properties: {
              ...p,
              State: { select: { name: state.done ? "Done" : "Queued" } },
              Result: { rich_text: [{ plain_text: state.evidence }] },
            },
          })),
          has_more: false,
        });
      throw Error("unknown call");
    },
  );
  const post = (payload: object, update = ++id) =>
    worker.fetch(
      new Request("https://example.com/telegram", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "new" },
        body: JSON.stringify({ update_id: update, ...payload }),
      }),
      e,
    );
  const send = (text: string, update?: number, user = 1, chat = -7) =>
    post({ message: { chat: { id: chat }, from: { id: user }, text } }, update);
  const click = (data: string, message = sent.at(-1)!.message) =>
    post({
      callback_query: {
        data,
        message: { message_id: message, chat: { id: -7 } },
        from: { id: 1 },
        id: "cb",
      },
    });
  const button = (suffix: string) =>
    sent.at(-1)!.buttons.find((b) => b.endsWith("|" + suffix))!;
  const tick = () => worker.scheduled({} as ScheduledController, e);
  return { state, calls, e, send, click, sent, button, tick, queue, post };
}

test("owner commands, no replay, protected group and addressed commands", async () => {
  const { calls, e, state, send, sent, click } = await setup();
  await send("/status", 1, 2);
  await send("/status", 2, 1, -1);
  await send("hello");
  await send("/pending extra");
  expect(calls).toEqual([]);
  await send("/help@other");
  expect(sent).toHaveLength(0);
  await send("/help@sample_bot", 33);
  await send("/help@sample_bot", 33);
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain("/status");
  await click(sent[0].buttons[0], 404);
  expect(sent).toHaveLength(1);
  state.members = 3;
  expect((await send("/status")).status).toBe(503);
  state.members = 2;
  state.failed = true;
  expect((await send("/help", 44)).status).toBe(503);
  await send("/help", 44);
  expect(sent).toHaveLength(2);
  e.VERIFICATION_SOURCE = undefined;
  await send("/status");
  expect(sent).toHaveLength(2);
});

test("status reports the Notion submission deadline while work is waiting", async () => {
  const { e, send, sent } = await setup();
  await send("/verify test:a");
  const retryAt = Date.now() + 900_000;
  await e.DB.prepare("INSERT INTO verification_submission VALUES(1,?,0)")
    .bind(retryAt)
    .run();
  await send("/status");
  expect(sent.at(-1)?.text).toContain(
    "Notion submissions paused until " + new Date(retryAt).toISOString(),
  );
});

test("browse, reject stale selection, confirm one exact set, reconcile and read results", async () => {
  const { state, e, send, sent, button, click, tick, queue } = await setup();
  await send("/results");
  expect(sent.at(-1)?.text).toContain("No completed");
  await send("/status");
  expect(sent.at(-1)?.text).toContain("17:00");
  await click(button("pending"));
  expect(sent.at(-1)?.text).toContain("test:a");
  await click(button("pending:1"));
  expect(sent.at(-1)?.text).toContain("test:b");
  await click(button("pending:0"));
  await click(button("status"));
  await click(button("blocked"));
  expect(sent.at(-1)?.text).toContain("test:c");
  await send("/verify");
  const confirm = () => sent.at(-1)!.buttons[0];
  state.rows.pop();
  await click(confirm());
  expect(sent.at(-1)?.text).toContain("changed");
  await send("/verify");
  const token = confirm();
  await click(token);
  await click(token);
  expect((await progress(e)).queued).toBe(2);
  await tick();
  expect(queue).toHaveLength(2);
  await tick();
  state.done = true;
  await tick();
  const summary = sent.at(-1)!;
  expect(summary.text).toContain("Done: 2");
  await tick();
  expect(
    sent.filter((s) => s.text.includes("Verification complete")),
  ).toHaveLength(1);
  await click(summary.buttons[0]);
  expect(sent.at(-1)?.text).toContain("Evidence checked");
  await click(sent.at(-1)!.buttons[1]);
  expect(sent.at(-1)?.text).toContain("2/2");
  await send("/results");
  expect(sent.at(-1)?.text).toContain("1/2");
  await send("/status");
  expect(sent.at(-1)?.text).toContain("UTC");
});

test("single requests, incomplete queries, empty results and Russian help", async () => {
  const { e, send, sent, click, state } = await setup();
  await send("/verify missing");
  expect(sent.at(-1)?.text).toContain("ambiguous");
  await send("/pending");
  await click(sent.at(-1)!.buttons[0]);
  expect((await progress(e)).queued).toBe(1);
  await send("/verify test:b");
  expect((await progress(e)).queued).toBe(2);
  state.badCursor = true;
  await send("/pending");
  expect(sent.at(-1)?.text).toContain("Could not");
  e.SEARCH_POLICY = { ...defaultPolicy, language: "ru" };
  e.REVIEW_UTC = undefined;
  await send("/status");
  expect(sent.at(-1)?.text).toContain("Откройте меню");
  state.badCursor = false;
  state.rows = [];
  await send("/help");
  expect(sent.at(-1)?.text).toContain("Помощь");
  await send("/blocked");
  await send("/verify");
  expect(sent.at(-1)?.text).toContain("Нет");
});

test.each(["en", "ru"] as const)(
  "button-only navigation in %s, including history, expiry and recovery",
  async (language) => {
    const { e, state, post, sent, button, click, tick, calls } = await setup();
    e.SEARCH_POLICY = { ...defaultPolicy, language };
    const launch = (data: string, owner = 1, bot = 88) =>
      post({
        callback_query: {
          data,
          message: {
            message_id: 777,
            chat: { id: -7 },
            from: { id: bot, is_bot: true },
          },
          from: { id: owner },
          id: "cb",
        },
      });
    await launch("menu", 2);
    await launch("menu", 1, 77);
    expect(sent).toHaveLength(0);
    await launch("menu");
    const tap = async (action: string) => {
      const key = button(action);
      expect(key).toBeTruthy();
      await click(key);
    };
    const dashboard = sent.at(-1)!;
    expect(dashboard.message).not.toBe(777);
    await tap("help");
    await tap("history:0");
    await tap("status");
    await tap("verify");
    await tap("status");
    expect((await progress(e)).queued).toBe(0);
    await tap("verify");
    const confirm = sent.at(-1)!.buttons[0];
    await e.DB.prepare("UPDATE command_messages SET created=0").run();
    await click(confirm);
    expect((await progress(e)).queued).toBe(0);
    await tap("help");
    await tap("blocked");
    await click(sent.at(-1)!.buttons[0]);
    expect((await progress(e)).queued).toBe(1);
    const track = sent
      .at(-1)!
      .buttons.find((b) => b.includes("|batch:"))!
      .split("|")[1];
    await tap(track);
    expect(sent.at(-1)?.text).toContain("0 / 1");
    await tap("status");
    await tap("pending");
    await tap("pending:1");
    await tap("status");
    await tick();
    state.done = true;
    await tick();
    const latest = (await progress(e)).latest;
    await launch("menu");
    await tap("results");
    expect(sent.at(-1)?.text).toContain("Evidence checked");
    for (let i = 0; i < 5; i++)
      await e.DB.prepare(
        "INSERT INTO verification_batches(batch,created,completed) VALUES(?,?,?)",
      )
        .bind("older" + i, i, i + 1)
        .run();
    await tap("history:0");
    await tap("history:1");
    await tap("history:0");
    await tap("r:" + latest + ":0");
    expect(sent.at(-1)?.text).toContain("Evidence checked");
    state.badCursor = true;
    await tap("status");
    state.badCursor = false;
    await tap("help");
    await tap("status");
    expect(sent.at(-1)?.text).toBeTruthy();
    expect(calls.filter((n) => n === "sendMessage")).toHaveLength(3);
    expect(
      sent
        .flatMap((m) => m.buttons)
        .every((b) => new TextEncoder().encode(b).length <= 64),
    ).toBe(true);
    await launch("old|confirm:stale");
    expect((await progress(e)).queued).toBe(0);
    expect(sent.at(-1)!.message).not.toBe(777);
  },
);

test("Track review opens that batch after completion", async () => {
  const { send, click, sent, tick, state } = await setup();
  await send("/verify test:a");
  const receipt = sent.at(-1)!;
  const track = receipt.buttons.find((b) => b.includes("|batch:"))!;
  await tick();
  state.done = true;
  await tick();
  await click(track, receipt.message);
  expect(sent.at(-1)?.text).toContain("Evidence checked");
  expect(sent.at(-1)?.message).toBe(receipt.message);
});

test("email shortlist is on demand, daily reviews are opt-in and skip previously handled leads", async () => {
  const { state, e, send, click, button, sent, queue, tick, calls } =
    await setup();
  state.rows = ["a", "b"].map((letter, i) => {
    const r = row(letter, "Blocked");
    r.properties.URL.url =
      "https://www.fotocasa.es/es/alquiler/vivienda/example/" + (i + 1) + "/d";
    r.properties["Listing ID"].rich_text[0].plain_text = "fotocasa:" + (i + 1);
    Object.assign(r.properties, {
      Notes: { rich_text: [{ plain_text: "email-only private" }] },
    });
    return r;
  });
  const today = Date.parse(
    new Date().toISOString().slice(0, 10) + "T16:00:00Z",
  );
  const run = (scheduledTime: number) =>
    worker.scheduled({ scheduledTime } as ScheduledController, e);
  await run(today);
  expect((await progress(e)).queued).toBe(0);
  await send("/status");
  await click(button("email"));
  expect(sent.at(-1)?.text).toContain("Availability unconfirmed");
  expect(sent.at(-1)?.text).not.toContain("private");
  expect(calls.some((c) => c.includes("filter_properties=Notes"))).toBe(true);
  await click(button("email:1"));
  expect(sent.at(-1)?.text).toContain("fotocasa:2");
  await e.DB.prepare(
    "INSERT INTO alerts(listing,page,state,created) VALUES('fotocasa:2',?,'sent',1)",
  )
    .bind("b".repeat(32))
    .run();
  e.EMAIL_REVIEW_UTC = "16:00";
  await run(today - 300000);
  expect((await progress(e)).queued).toBe(0);
  await run(today);
  await run(today);
  expect(queue).toHaveLength(1);
  state.done = true;
  await tick();
  await run(today + 86400000);
  await tick();
  expect(queue).toHaveLength(1);
  expect(
    sent.filter((m) => m.text.includes("Email review complete")),
  ).toHaveLength(1);
});

async function reviewedPhotos() {
  const ctx = await setup();
  const { state, send, tick } = ctx;
  for (const [i, r] of state.rows.entries()) {
    r.properties["Listing ID"].rich_text[0].plain_text = "idealista:" + (i + 1);
    r.properties.URL.url =
      "https://www.idealista.com/inmueble/" + (i + 1) + "/";
    Object.assign(r.properties, {
      "Photo URL": {
        url: "https://img1.idealista.com/blur/example/" + i + ".jpg",
      },
    });
  }
  await send("/verify");
  await ctx.click(ctx.sent.at(-1)!.buttons[0]);
  await tick();
  state.done = true;
  await tick();
  state.mediaCalls = [];
  return ctx;
}

test("browse verified result photos and direct links without altering the summary", async () => {
  const { state, sent, click, post } = await reviewedPhotos();
  const summary = sent.at(-1)!;
  await click(summary.buttons[0]);
  const card = sent.at(-1)!;
  expect(card.message).not.toBe(summary.message);
  expect(state.mediaCalls[0]).toMatchObject({
    method: "sendPhoto",
    caption: expect.stringContaining("Evidence checked"),
    photo: "https://img1.idealista.com/blur/example/0.jpg",
    urls: [
      "https://www.idealista.com/inmueble/1/",
      "https://www.notion.so/" + "a".repeat(32),
      "https://img1.idealista.com/blur/example/0.jpg",
    ],
  });
  const press = async (data: string) =>
    post({
      callback_query: {
        data,
        message: { message_id: card.message, chat: { id: -7 }, photo: [{}] },
        from: { id: 1 },
        id: "cb",
      },
    });
  await press(card.buttons.find((b) => b.endsWith(":1"))!);
  expect(state.mediaCalls.at(-1)).toMatchObject({
    method: "editMessageMedia",
    message: card.message,
    photo: "https://img1.idealista.com/blur/example/1.jpg",
  });
  expect(state.mediaCalls.at(-1)?.urls[0]).toContain("inmueble/2/");
  state.rows[2].properties["Listing ID"].rich_text[0].plain_text = "changed";
  await press(sent.at(-1)!.buttons.find((b) => b.endsWith(":2"))!);
  expect(state.mediaCalls.at(-1)).toMatchObject({
    method: "sendMessage",
    urls: [],
    caption: expect.stringContaining("3/3"),
  });
});
test("explicit media rejection, long captions and unavailable photos keep review text", async () => {
  const { state, send, click, sent } = await reviewedPhotos();
  state.rejectPhoto = true;
  await send("/results");
  expect(state.mediaCalls.map((c) => c.method)).toEqual([
    "sendPhoto",
    "sendMessage",
  ]);
  await click(sent.at(-1)!.buttons.find((b) => b.endsWith(":1"))!);
  expect(state.mediaCalls.slice(-2).map((c) => c.method)).toEqual([
    "editMessageMedia",
    "editMessageText",
  ]);
  state.evidence = "a".repeat(1100);
  state.rejectPhoto = false;
  await send("/results");
  expect(state.mediaCalls.at(-1)?.caption).toContain(state.evidence);
  expect(state.mediaCalls.at(-1)?.urls).toHaveLength(3);
  state.evidence = "short";
  state.rows[0].properties.URL.url = "https://name:password@example.org";
  Object.assign(state.rows[0].properties, {
    "Photo URL": { url: "https://unknown.example/image.jpg" },
  });
  await send("/results");
  expect(state.mediaCalls.at(-1)?.urls).toEqual([
    "https://www.notion.so/" + "a".repeat(32),
  ]);
  state.rows[0].properties.URL.url = "https://www.idealista.com/inmueble/999/";
  await send("/results");
  expect(state.mediaCalls.at(-1)?.urls).toEqual([
    "https://www.notion.so/" + "a".repeat(32),
  ]);
  state.rows = [];
  await send("/results");
  expect(state.mediaCalls.at(-1)?.urls).toEqual([]);
});
test("unknown photo delivery never sends a second result", async () => {
  const { state, send } = await reviewedPhotos();
  state.failed = true;
  await send("/results", 500);
  await send("/results", 500);
  expect(state.mediaCalls.map((c) => c.method)).toEqual(["sendPhoto"]);
});

test("alternative source buttons stay with the reviewed page and out of the caption", async () => {
  const { state, send, click, sent } = await reviewedPhotos();
  const url = "https://www.alquio.es/es/properties/1234";
  state.evidence =
    "Facts: Evidence from a possible cross-post\nИсточник: " +
    url +
    "\nSource: https://bad.example/private";
  await send("/results");
  expect(state.mediaCalls.at(-1)?.urls.slice(3)).toEqual([url]);
  expect(sent.at(-1)?.text).toContain("possible cross-post");
  expect(sent.at(-1)?.text).not.toContain("https");
  state.evidence = "No alternate listing found.";
  await click(sent.at(-1)!.buttons.find((b) => b.endsWith(":1"))!);
  expect(state.mediaCalls.at(-1)?.urls).toHaveLength(3);
});

test("deduplicate and limit alternative links, rejecting credentials, trackers and lookalikes", async () => {
  const { reviewSources } = await import("../src/listing-media.ts");
  const a = "https://www.idealista.com/inmueble/123/";
  const b = "https://kelify.com/alquiler/pisos/test/demo-xyz";
  const c =
    "https://www.milanuncios.com/alquiler-de-pisos-en-test/demo-123.htm";
  const urls = [
    a,
    a + "?token=hidden",
    a + "#ref",
    a.replace("www.", "user@www."),
    a.replace(".com", ".com.example"),
    b.replace("demo", "%2f"),
    b,
    b,
    c,
    "https://www.alquio.es/es/properties/456",
  ];
  const r = reviewSources(
    ["Facts: example", ...urls.map((u) => "Source: " + u)].join("\n"),
    "idealista:123",
  );
  expect(r).toEqual({
    body: "Facts: example",
    sources: [
      { text: "🔗 Kelify", url: b },
      { text: "🔗 Milanuncios", url: c },
    ],
  });
});

test("owner can browse, compare and recommend without requesting reviews", async () => {
  const { send, sent, button, click, e, state, queue } = await setup();
  await send("/pick", 20, 2);
  expect(sent).toHaveLength(0);
  await send("/status");
  await click(button("pick"));
  expect(sent.at(-1)?.text).toContain("1/3");
  expect(state.mediaCalls.at(-1)?.urls).toContain("https://example.com/flat");
  await click(button("pick:1"));
  expect(sent.at(-1)?.text).toContain("2/3");
  await click(button("compare"));
  expect(sent.at(-1)?.text).toContain("#3");
  await click(
    sent.at(-1)!.buttons.find((k) => k.includes("|pick:2:compare:"))!,
  );
  expect(sent.at(-1)?.buttons.some((x) => x.includes("|one:"))).toBe(true);
  e.SEARCH_POLICY = { ...defaultPolicy, language: "ru" };
  await click(button("recommend"));
  expect(sent.at(-1)?.text).toContain("Сначала проверить");
  await send("/compare");
  expect(sent.at(-1)?.text).toContain("Сравнение");
  await send("/recommend");
  expect(sent.at(-1)?.text).toContain("Первый выбор");
  state.rows = [];
  await send("/pick");
  expect(sent.at(-1)?.text).toContain("нет");
  expect(queue).toHaveLength(0);
});

test("uses a redirect mode supported by the Worker runtime", async () => {
  const { send, sent } = await setup();
  const mocked = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    expect(request.redirect).not.toBe("follow");
    return mocked(url, init);
  });
  expect((await send("/pick")).status).toBe(200);
  expect(sent).toHaveLength(1);
});

test("owner ratings require exact delivered buttons, unique current identity and replay protection", async () => {
  const { send, sent, post, state, e, click, button } = await setup();
  state.allowRating = true;
  e.RATING_PROPERTY = "Preference";
  await send("/recommend");
  const card = sent.at(-1)!;
  const data = card.buttons.find(
    (k) => k.includes("|rate:") && k.endsWith(":4"),
  )!;
  expect(data).toBeTruthy();
  const vote = (update: number, user = 1, chat = -7, message = card.message) =>
    post(
      {
        callback_query: {
          data,
          message: { message_id: message, chat: { id: chat } },
          from: { id: user },
          id: "cb",
        },
      },
      update,
    );
  await vote(201, 2);
  await vote(202, 1, -8);
  await vote(203, 1, -7, 222);
  await click(data.replace(":4", ":9"));
  e.RATING_PROPERTY = "Rent";
  await vote(204);
  e.RATING_PROPERTY = "Preference";
  state.rows[0].properties["Listing ID"].rich_text[0].plain_text = "test:x";
  await vote(205);
  state.rows[0] = row("a");
  state.rows.push(row("a"));
  await vote(206);
  state.rows.pop();
  expect(state.patches).toEqual([]);
  state.rejectCallback = true;
  state.rows[1].properties.Rent.number = 900;
  expect((await vote(207)).status).toBe(200);
  await vote(207);
  await vote(199);
  await click(button("pick:1"));
  expect((await vote(208)).status).toBe(200);
  expect(state.patches).toEqual([
    { page: "a".repeat(32), properties: { Preference: { number: 4 } } },
  ]);
});

test("ambiguous pick delivery cannot authorize ratings or duplicate a card", async () => {
  const { send, sent, click, state } = await setup();
  state.allowRating = true;
  state.failed = true;
  expect((await send("/pick", 42)).status).toBe(503);
  await send("/pick", 42);
  expect(sent).toHaveLength(1);
  await click(sent[0].buttons.find((k) => k.includes("|rate:"))!);
  expect(state.patches).toEqual([]);
});

test("pick details preserve identity on reordering and include original media and alternative sources", async () => {
  const { send, sent, click, state } = await reviewedPhotos();
  const alt = "https://www.alquio.es/es/properties/1234";
  state.evidence =
    "Facts: Example review\nSource: " +
    alt +
    '\nRS1:{"o":[10,20],"b":[5,15],"r":[]}';
  await send("/recommend");
  const tap = async (prefix: string) => {
    const data = sent
      .at(-1)!
      .buttons.find((k) => k.includes("|" + prefix + ":"));
    expect(data).toBeTruthy();
    await click(data!);
  };
  const first = state.mediaCalls.at(-1)!;
  expect(first.method).toBe("sendPhoto");
  expect(first.urls).toContain(alt);
  expect(first.caption).toContain("10–20");
  expect(first.caption).not.toContain("RS1:");
  expect(first.caption).not.toContain("Fit points");
  state.rows[1].properties.Rent.number = 900;
  await tap("why");
  expect(sent.at(-1)?.text).toContain("Fit points");
  expect(state.mediaCalls.at(-1)?.photo).toBe(first.photo);
  await tap("evidence");
  expect(sent.at(-1)?.text).toContain("Example review");
  expect(sent.at(-1)?.text).not.toContain("https");
  await tap("recommend");
  expect(sent.at(-1)?.text).not.toContain("First pick");
  expect(state.mediaCalls.at(-1)?.photo).toBe(first.photo);
  expect(
    sent
      .flatMap((m) => m.buttons)
      .every((b) => new TextEncoder().encode(b).length <= 64),
  ).toBe(true);
  state.rows.shift();
  await tap("why");
  expect(sent.at(-1)?.text).toContain("Picks changed");
});

test("an uncertain edit retires both old and unconfirmed rating buttons", async () => {
  const { send, sent, button, click, state } = await setup();
  await send("/pick");
  state.allowRating = true;
  state.failed = true;
  expect((await click(button("pick:1"))).status).toBe(503);
  expect(sent).toHaveLength(2);
  for (const card of sent)
    await click(
      card.buttons.find((k) => k.includes("|rate:"))!,
      card.message,
    );
  expect(state.patches).toEqual([]);
});

test("owner can skip unrated picks, view progress and vote only on the current delivered identity", async () => {
  const { send, sent, state, click, button, e } = await setup();
  state.allowRating = true;
  const rate = () =>
    sent.at(-1)!.buttons.find((k) => k.includes("|rate:") && k.endsWith(":5"))!;
  await send("/status");
  await click(button("deck"));
  expect(sent.at(-1)?.text).toContain("3 unrated");
  expect(sent.at(-1)?.buttons.some((k) => k.includes("|one:"))).toBe(false);
  const first = rate();
  expect(first).toBeTruthy();
  await click(sent.at(-1)!.buttons.find((k) => k.includes("|deck:1:deck:"))!);
  const second = rate();
  expect(second).toBeTruthy();
  expect(first).not.toBe(second);
  await click(first);
  await click(second, 999);
  expect(state.patches).toEqual([]);
  await click(second);
  expect(state.patches).toEqual([
    { page: "b".repeat(32), properties: { Rating: { number: 5 } } },
  ]);
  Object.assign(state.rows[1].properties, { Rating: { number: 5 } });
  await click(button("deck"));
  expect(sent.at(-1)?.text).toContain("2 unrated");
  expect(sent.at(-1)?.text).toContain("👍 1");
  expect(rate()).not.toBe(second);
  await click(sent.at(-1)!.buttons.find((k) => k.includes("|why:"))!);
  await click(sent.at(-1)!.buttons.find((k) => k.includes("|deck:0:deck:"))!);
  expect(sent.at(-1)?.text).toContain("2 unrated");
  e.SEARCH_POLICY = { ...defaultPolicy, language: "ru" };
  state.rows = [state.rows[1]];
  await click(button("deck"));
  expect(sent.at(-1)?.text).toContain("Нет вариантов без оценки");
  expect(rate()).toBeUndefined();
  expect((await progress(e)).queued).toBe(0);
});

test("rating deck reports learning readiness and skips previously rated picks", async () => {
  const { send, sent, state, click, button } = await setup();
  state.rows = Array.from("abcde", (c) => row(c));
  for (const [index, number] of [1, 2, 4, 5].entries())
    Object.assign(state.rows[index].properties, { Rating: { number } });
  await send("/status");
  await click(button("deck"));
  expect(sent.at(-1)?.text).toContain("Personalization active");
  expect(sent.at(-1)?.text).toContain("1 unrated");
  expect(sent.at(-1)?.buttons.some((k) => k.includes("|deck:"))).toBe(false);
});

test("follow-ups cover lower ranked picks with stable links and no automatic requests", async () => {
  const { send, sent, state, click, button, e } = await setup();
  state.rows = Array.from("abcdef", (c) => row(c));
  state.rows.forEach(
    (r, i) =>
      (r.properties.Apartment.title[0].plain_text = "Choice " + (i + 1)),
  );
  const tap = async (prefix: string) => {
    const data = sent.at(-1)!.buttons.find((k) => k.includes("|" + prefix));
    expect(data).toBeTruthy();
    await click(data!);
  };
  await send("/status");
  await click(button("checks"));
  expect(
    sent.at(-1)?.buttons.filter((k) => k.includes("|check:")),
  ).toHaveLength(5);
  await click(button("checks:1"));
  expect(sent.at(-1)?.text).toContain("Choice 6");
  await tap("check:5:check:");
  expect(sent.at(-1)?.text).toContain("Choice 6");
  await tap("why:5:check:");
  await tap("check:5:check:");
  await click(button("checks:1"));
  state.rows.pop();
  await tap("check:5:check:");
  expect(sent.at(-1)?.text).toContain("Picks changed");
  state.rows = [];
  await click(button("checks"));
  expect(sent.at(-1)?.text).toContain("No picks need follow-up");
  expect((await progress(e)).queued).toBe(0);
  expect(state.patches).toEqual([]);
});

test("Verified rechecks bind the pair across rank changes and reuse the open D1 claim", async () => {
  const { state, e, send, sent, click, tick, queue } = await setup();
  const home = row("a", "Verified");
  const original = structuredClone(home);
  state.rows = [home, row("b"), row("c", "Blocked")];
  await send("/verify");
  const bulk = sent.at(-1)!;
  expect(bulk.text).toContain("\n2 · ");
  await send("/pick");
  const card = sent.at(-1)!;
  const request = card.buttons.find((k) =>
    k.includes("|one:" + home.id + ":"),
  )!;
  expect(request).toBeTruthy();
  state.rows[1].properties.Rent.number = 600;
  await Promise.all([
    click(request, card.message),
    click(request, card.message),
  ]);
  await send("/verify test:a");
  expect((await progress(e)).queued).toBe(1);
  expect(
    await e.DB.prepare("SELECT page,listing FROM verification_requests").all(),
  ).toMatchObject({ results: [{ page: home.id, listing: "test:a" }] });
  await tick();
  expect(queue).toHaveLength(1);
  state.done = true;
  await tick();
  expect((await progress(e)).queued).toBe(0);
  await send("/verify test:a");
  expect((await progress(e)).queued).toBe(1);
  const records = await e.DB.prepare(
    "SELECT terminal FROM verification_requests ORDER BY rowid",
  ).all();
  expect(records.results).toEqual([{ terminal: "Done" }, { terminal: null }]);
  await send("/verify");
  expect(sent.at(-1)!.buttons[0].split("|")[1]).toBe(
    bulk.buttons[0].split("|")[1],
  );
  expect(state.patches).toEqual([]);
  expect(home).toEqual(original);
});

test("reject removed, disputed, changed, ambiguous, expired and complete Verified requests", async () => {
  const { state, e, send, sent, click } = await setup();
  for (const change of [
    "archived",
    "removed",
    "changed",
    "closed",
    "conflict",
    "duplicate",
    "expired",
    "complete",
  ]) {
    const home = row("a", "Verified");
    state.rows = [home];
    await send("/pick");
    const request = sent.at(-1)!.buttons.find((k) => k.includes("|one:"))!;
    expect(request).toBeTruthy();
    if (change === "archived") Object.assign(home, { archived: true });
    if (change === "removed") state.rows = [];
    if (change === "changed")
      home.properties["Listing ID"].rich_text[0].plain_text = "test:b";
    if (change === "closed") home.properties.Stage.select.name = "Closed";
    if (change === "conflict") home.properties.Check.select.name = "Conflict";
    if (change === "duplicate") {
      const other = row("b");
      other.properties["Listing ID"] = home.properties["Listing ID"];
      state.rows.push(other);
    }
    if (change === "expired")
      home.properties["First seen"].date.start = "2021-01-01";
    if (change === "complete")
      Object.assign(home.properties, {
        Score: { number: 90 },
        Fees: { number: 0 },
        Parking: { number: 0 },
        Useful: { number: 80 },
        "Office car": { number: 15 },
        "Beach car": { number: 10 },
      });
    await click(request);
    expect(sent.at(-1)!.text).toContain("Review unavailable");
    await send("/verify test:a");
    expect(sent.at(-1)!.text).toContain("Review unavailable");
  }
  e.SEARCH_POLICY = { ...defaultPolicy, language: "ru" };
  await send("/verify test:a");
  expect(sent.at(-1)!.text).toContain("Проверка недоступна");
  expect((await progress(e)).queued).toBe(0);
});

test("Verified details separate regular matches from earlier deliveries and support targeted follow-up", async () => {
  const { state, e, send, sent, click, button } = await setup();
  state.rows = ["a", "b", "c", "d"].map((letter, i) => {
    const home = row(letter, "Verified");
    Object.assign(home.properties, {
      Score: { number: i % 2 ? null : 80 },
      "Office car": { number: i < 2 ? 20 : null },
      "Beach transit": { number: i === 3 ? null : 10 },
    });
    return home;
  });
  await e.DB.prepare(
    "INSERT INTO alerts(listing,page,state,created,message) VALUES (?,?,?,?,?)",
  )
    .bind("test:a", state.rows[0].id, "sent", Date.now(), 1234)
    .run();
  await send("/status");
  const status = sent.at(-1)!.text;
  for (const line of [
    "Match · 1",
    "Evidence missing · 3",
    "Missing external Score · 2",
    "Office route missing · 2",
    "Beach route missing · 1",
    "Verified picks without a match · 3",
  ])
    expect(status).toContain(line);
  await click(button("verified"));
  expect(sent.at(-1)!.text).toContain("Check delivery history");
  await click(button("verified:1"));
  expect(sent.at(-1)!.text).toContain("Missing external Score");
  expect((await progress(e)).queued).toBe(0);
  await click(sent.at(-1)!.buttons.find((k) => k.includes("|one:"))!);
  expect(
    await e.DB.prepare("SELECT listing FROM verification_requests").first(),
  ).toEqual({ listing: "test:b" });
  e.SEARCH_POLICY = { ...defaultPolicy, language: "ru" };
  await send("/status");
  expect(sent.at(-1)!.text).toContain("Мало данных · 3");
  state.badQueue = true;
  await send("/status");
  expect(sent.at(-1)!.text).toContain("История проверок неполная");
  state.badCursor = true;
  await send("/status");
  expect(sent.at(-1)!.text).toContain("Неполный отчёт");
});

test("one canonical discovery through repeated review, summary, field approval, regular delivery and vote", async () => {
  const { state, e, send, sent, click, tick, queue } = await setup();
  await e.DB.exec(
    "DELETE FROM alerts;\nDELETE FROM votes;\nDELETE FROM scan_history;",
  );
  const start = Date.parse("2026-03-20T12:00:00Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  try {
    state.regular = true;
    const homes = new Map<string, ReturnType<typeof row>>();
    function discover(letter: string, at: number) {
      const item = row(letter, "Verified");
      item.properties["First seen"].date.start = new Date(at).toISOString();
      const id = item.properties["Listing ID"].rich_text[0].plain_text;
      if (!homes.has(id)) homes.set(id, item);
      state.rows = [...homes.values()];
    }
    discover("a", start - 3600000);
    discover("b", start - 3600000);
    discover("a", start);
    expect(state.rows).toHaveLength(2);
    const home = state.rows[0];
    const original = structuredClone(home.properties);
    await send("/verify test:a");
    await send("/verify test:a");
    await tick();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      Apartment: { rich_text: [{ plain_text: home.id }] },
    });
    const intermediate = sent.length;
    await tick();
    expect(sent).toHaveLength(intermediate);
    state.done = true;
    state.evidence =
      'Facts: Published\nRS2:{"o":[15,20],"b":[10,15],"r":["availability"],"original":{"rent":1200}}';
    await Promise.all([tick(), tick()]);
    expect(sent).toHaveLength(intermediate + 1);
    expect(sent.at(-1)?.buttons[0]).toMatch(/^r:/);
    expect(await e.DB.prepare("SELECT COUNT(*) n FROM alerts").first("n")).toBe(
      0,
    );
    await send("/pick");
    expect(sent.at(-1)?.text).toContain("20");
    expect(sent.every((x) => !x.text.includes("RS2:"))).toBe(true);
    expect(home.properties).toEqual(original);
    // Simulate the independent assessor and operator approval at the inventory boundary.
    Object.assign(home.properties, {
      Score: { number: 80 },
      "Office car": { number: 30 },
      "Beach transit": { number: 20 },
    });
    const count = sent.length;
    await Promise.all([tick(), tick()]);
    expect(sent).toHaveLength(count + 1);
    const alert = sent.at(-1)!;
    expect(
      (
        await e.DB.prepare(
          "SELECT page,listing,message,state FROM alerts",
        ).all()
      ).results,
    ).toEqual([
      {
        page: home.id,
        listing: "test:a",
        message: alert.message,
        state: "sent",
      },
    ]);
    const vote = home.id + ":5";
    expect(alert.buttons).toContain(vote);
    state.allowRating = true;
    e.RATING_PROPERTY = "Owner vote";
    await click(vote, alert.message - 1);
    expect(state.patches).toEqual([]);
    await click(vote, alert.message);
    expect(state.patches).toEqual([
      { page: home.id, properties: { "Owner vote": { number: 5 } } },
    ]);
    discover("a", start + 1);
    home.properties.Rent.number++;
    await tick();
    expect(sent).toHaveLength(count + 1);
    expect(home.properties["First seen"]).toEqual(original["First seen"]);
    const { scanHealth } = await import("../src/metrics.ts");
    expect(await scanHealth(e.DB, start)).toMatchObject({
      totals: {
        regular: { claimed: 1, accepted: 1 },
        summary: { claimed: 1, accepted: 1 },
      },
    });
  } finally {
    clock.mockRestore();
  }
});

test("scheduled diagnostics require owner and group and reveal only counters", async () => {
  const { send, sent, calls, e, tick } = await setup();
  await e.DB.exec("DELETE FROM scan_history");
  await send("/scans", 450, 2);
  await send("/scans", 451, 1, -1);
  expect(calls).toEqual([]);
  await tick();
  await send("/scans", 452);
  expect(sent.at(-1)?.text).toContain("Scheduled scans");
  expect(sent.at(-1)?.text).not.toMatch(/Example|test:a|secret/);
});
