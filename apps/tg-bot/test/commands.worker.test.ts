import { daily } from "@rentswoop/housing/daily";
import { rank } from "@rentswoop/housing/ranking";
import { collect } from "../src/evidence.ts";
import { test, vi, expect } from "vitest";
import { env as bindings } from "cloudflare:workers";
import { defaultPolicy } from "@rentswoop/housing";
import schema from "../schema.sql?raw";
import migration from "../migrations/0007_owner_decisions.sql?raw";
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
    "DELETE FROM owner_decisions;\nDELETE FROM command_updates;\nDELETE FROM command_messages;\nDELETE FROM verification_requests;\nDELETE FROM verification_batches;\nDELETE FROM verification_submission;",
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
    past: [] as Parameters<typeof collect>[1],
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
    priorityNotes: [] as string[],
    evidence: "Evidence checked",
    keyboards: [] as string[][][],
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
        state.keyboards.push(
          b.reply_markup.inline_keyboard.map((row: { text: string }[]) =>
            row.map((k) => k.text),
          ),
        );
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
        if (b.children)
          state.priorityNotes.push(
            b.children[0].paragraph.rich_text[0].text.content,
          );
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
          results: [
            ...state.past,
            ...queue.map((p) => ({
              created_time: requestCreated,
              last_edited_time: new Date().toISOString(),
              properties: {
                ...p,
                State: { select: { name: state.done ? "Done" : "Queued" } },
                Result: { rich_text: [{ plain_text: state.evidence }] },
              },
            })),
          ],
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
    expect(sent.at(-1)?.buttons.some((x) => x.endsWith("|today"))).toBe(true);
    await click(button("status"));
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
    expect(sent.at(-1)?.buttons.some((x) => x.endsWith("|today"))).toBe(true);
    await click(button("status"));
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

test("reject removed, disputed, changed, ambiguous or expired Verified requests", async () => {
  const { state, e, send, sent, click } = await setup();
  for (const change of [
    "archived",
    "removed",
    "changed",
    "closed",
    "conflict",
    "duplicate",
    "expired",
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

test.each(["en", "ru"] as const)(
  "Today opens only delivered identities, keeps context and labels incomplete evidence in %s",
  async (language) => {
    const { state, e, send, click, sent, button, queue } = await setup();
    const now = Date.parse("2026-03-10T12:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    e.SEARCH_POLICY = { ...defaultPolicy, language };
    for (const [i, r] of state.rows.entries()) {
      r.properties["First seen"].date.start = "2026-03-10";
      r.properties.Apartment.title[0].plain_text =
        (language === "ru" ? "Квартира " : "Home ") + i + " x".repeat(1500);
    }
    await send("/status");
    const stale = button("today");
    await click(stale);
    const last = () => sent.at(-1)!;
    const pick = (key: string) =>
      last().buttons.find((b) => b.includes("|" + key + ":"))!;
    expect(last().text).toContain(language === "ru" ? "Сегодня" : "Today");
    expect(last().text.length).toBeLessThan(4096);
    expect(last().buttons.filter((b) => b.includes("|focus:"))).toHaveLength(3);
    const deliveries = sent.length;
    await click(stale);
    expect(sent).toHaveLength(deliveries);
    await click(pick("focus"));
    expect(last().buttons.some((b) => b.includes("|rate:"))).toBe(true);
    expect(last().buttons.some((b) => b.includes("|one:"))).toBe(true);
    expect(last().buttons.every((b) => b.length <= 64)).toBe(true);
    await click(pick("why"));
    expect(last().text).toContain(language === "ru" ? "Баллы" : "Fit points");
    await click(pick("focus"));
    await click(pick("follow"));
    expect(last().text).not.toContain("¿");
    expect(last().text).toContain(language === "ru" ? "Уточнить" : "Confirm");
    await click(pick("focus"));
    await click(pick("focus"));
    expect(last().text).toContain(language === "ru" ? "Квартира 1" : "Home 1");
    state.badQueue = true;
    await click(button("today"));
    expect(last().text).toContain(
      language === "ru" ? "Проверки недоступны" : "Reviews unavailable",
    );
    state.rows[0].properties["Listing ID"].rich_text[0].plain_text =
      "test:replaced";
    await click(pick("focus"));
    expect(last().text).toContain(
      language === "ru" ? "Список изменился" : "Picks changed",
    );
    state.rows = [];
    await click(button("today"));
    expect(last().text).toContain(
      language === "ru" ? "подходящих вариантов нет" : "No eligible homes",
    );
    expect(pick("focus")).toBeUndefined();
    expect(queue).toHaveLength(0);
    expect(state.patches).toHaveLength(0);
  },
);

test.each(["en", "ru"] as const)(
  "repair a disputed review from Today once and keep costs unknown in %s",
  async (language) => {
    const { state, e, send, click, sent, button, queue, tick } = await setup();
    const now = Date.now() + 1000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const policy = { ...defaultPolicy, language };
    e.SEARCH_POLICY = policy;
    const home = row("a", "Verified");
    state.rows = [home];
    const before = structuredClone(home);
    const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
    state.past.push({
      id: "e".repeat(32),
      url: "https://example.test/record",
      created_time: new Date(now - 3600000).toISOString(),
      properties: {
        Request: { title: [{ plain_text: "previous:" + home.id }] },
        Batch: rich("previous"),
        Apartment: rich(home.id),
        "Listing ID": rich("test:a"),
        State: { select: { name: "Done" } },
        Result: rich(
          'Public copy\nRS2:{"o":[15,20],"b":[10,15],"r":[],"original":{"rent":1200,"available":true,"residential":true,"fees":0,"parking":0}}',
        ),
      },
    });
    const past = collect(state.rows, state.past, now);
    const baseline = rank(state.rows, policy, now, "Rating", past.reviews);
    expect(baseline[0]).toMatchObject({
      office: 20,
      beach: 15,
      pursue: false,
      partial: true,
      available: false,
    });
    const last = () => sent.at(-1)!;
    await send("/status");
    await click(button("today"));
    expect(last().text).toBe(daily(baseline, policy, now, "partial").text);
    await click(button("priority"));
    expect(last().text).toContain("test:a");
    const confirm = last().buttons.find((b) => b.includes("|prioritize:"))!;
    expect(confirm).toBeTruthy();
    expect((await progress(e)).queued).toBe(0);
    await click(confirm);
    await click(confirm);
    expect((await progress(e)).queued).toBe(1);
    state.badQueue = true;
    await expect(tick()).rejects.toThrow("Scheduled operation failed");
    expect(queue).toHaveLength(0);
    state.badQueue = false;
    await tick();
    expect(queue).toHaveLength(1);
    state.evidence =
      'Direct primary check\nRS2:{"o":[15,20],"b":[10,15],"r":[],"original":{"rent":1200,"available":true,"residential":true,"resolved":["conflict"]}}';
    state.done = true;
    await Promise.all([tick(), tick()]);
    await tick();
    expect(queue).toHaveLength(1);
    expect(
      sent.filter((m) => m.buttons.some((b) => b.startsWith("r:"))),
    ).toHaveLength(1);
    await send("/status");
    await click(button("today"));
    expect(last().text).toContain(
      language === "ru" ? "Стоит рассмотреть" : "Worth pursuing",
    );
    expect(last().text).toContain("€1200+");
    expect(last().text).toContain(
      language === "ru"
        ? "Уточнить полную цену"
        : "Check the total monthly cost",
    );
    await click(last().buttons.find((b) => b.includes("|focus:"))!);
    await click(last().buttons.find((b) => b.includes("|evidence:"))!);
    expect(last().text).toContain("Direct primary check");
    expect(sent.some((m) => m.text.includes("RS2:"))).toBe(false);
    expect(home).toEqual(before);
    expect(state.patches).toEqual([]);
  },
);

test("owner chooses one temporary limit with CLI parity, stale protection and no writes", async () => {
  const { state, e, send, sent, button, click, queue, post } = await setup();
  const { compareScenario, renderScenario } =
    await import("@rentswoop/housing/scenario");
  state.rows = [row("a", "Verified")];
  Object.assign(state.rows[0].properties, {
    "Office transit": { number: 60 },
    "Beach car": { number: 20 },
  });
  const findOffice = () =>
    sent.at(-1)!.buttons.find((b) => b.includes("|scenario:officeMinutes:"))!;
  for (const language of ["en", "ru"] as const) {
    const policy = { ...defaultPolicy, language };
    e.SEARCH_POLICY = policy;
    await send("/status");
    await click(button("scenario"));
    const chosen = findOffice();
    expect(chosen.length).toBeLessThanOrEqual(64);
    const n = sent.length;
    await post({
      callback_query: {
        data: chosen,
        message: { message_id: sent.at(-1)!.message, chat: { id: -7 } },
        from: { id: 99 },
        id: "wrong",
      },
    });
    expect(sent).toHaveLength(n);
    await click(chosen);
    const result = compareScenario(
      state.rows,
      policy,
      { ...policy, officeMinutes: 60 },
      Date.now(),
    );
    expect(result.summary.gained).toBe(1);
    expect(sent.at(-1)!.text).toContain(renderScenario(result, language));
    expect(e.SEARCH_POLICY.officeMinutes).toBe(50);
    await click(chosen);
    expect(sent).toHaveLength(n + 1);
    await click(button("scenario"));
    e.SEARCH_POLICY = { ...policy, budget: 1900 };
    await click(findOffice());
    expect(sent.at(-1)!.text).toMatch(/Limits changed|Лимиты изменились/);
    state.badQueue = true;
    await click(findOffice());
    expect(sent.at(-1)!.text).toMatch(
      /history unavailable|Нет доступа к истории/,
    );
    state.badQueue = false;
    await click(button("status"));
    expect(button("scenario")).toBeTruthy();
  }
  expect(state.patches).toEqual([]);
  expect(queue).toEqual([]);
  expect((await progress(e)).queued).toBe(0);
});

test("priority checks re-read terms and open reservations before any claim or reviewer note", async () => {
  const { state, e, send, click, sent, button, queue, tick } = await setup();
  const [home] = state.rows;
  const verified = row("b", "Verified");
  state.rows = [home, verified, row("c", "Blocked"), row("d")];
  Object.assign(verified.properties, {
    "Beach car": { number: 15 },
    Useful: { number: 75 },
    Fees: { number: 0 },
    Parking: { number: 0 },
    "Housing facts": {
      rich_text: [
        {
          plain_text: JSON.stringify({
            version: 1,
            listing: "test:b",
            observed: new Date(Date.now() - 1000).toISOString(),
            precision: "area",
            basis: "never include this",
          }),
        },
      ],
    },
  });
  const last = () => sent.at(-1)!;
  const confirm = () => last().buttons.find((b) => b.includes("|prioritize:"))!;
  await send("/status");
  await click(button("priority"));
  expect(last().text).toContain("#1 · test:b");
  expect(last().text).not.toContain("test:c");
  expect(queue).toHaveLength(0);
  home.properties.Rent.number++;
  await click(confirm());
  expect(last().text).toContain("changed");
  await click(button("priority"));
  const stale = confirm();
  await send("/verify test:d");
  await click(stale, sent.at(-2)!.message);
  expect(last().text).toContain("changed");
  expect((await progress(e)).queued).toBe(1);
  state.badQueue = true;
  await click(button("priority"));
  expect(last().text).toContain("Incomplete");
  expect(confirm()).toBeUndefined();
  state.badQueue = false;
  await click(button("priority"));
  expect(last().text).not.toContain("test:d");
  const accept = confirm();
  expect(accept.length).toBeLessThanOrEqual(64);
  await click(accept);
  await click(accept);
  expect((await progress(e)).queued).toBe(3);
  await tick();
  expect(queue).toHaveLength(3);
  expect(state.priorityNotes).toHaveLength(2);
  expect(state.priorityNotes[0]).toContain(
    "only missing office trips from the supported area",
  );
  expect(state.priorityNotes[0]).not.toMatch(/never include this|beach/);
  expect(state.priorityNotes[1]).toContain("confirm the neighborhood");
  expect(queue.every((p) => !("Result" in p))).toBe(true);
  expect(state.patches).toEqual([]);
});

test.each(["en", "ru"] as const)(
  "owner landing in %s stays compact and read-only with empty and partial inventory",
  async (language) => {
    const { send, state, sent, e, queue, button, click } = await setup();
    e.SEARCH_POLICY = { ...defaultPolicy, language };
    await send("/start");
    const last = () => sent.at(-1)!;
    expect(last().text).toContain(
      language === "en" ? "Check first" : "Сначала проверить",
    );
    for (const action of ["today", "compare", "scenario", "status", "priority"])
      expect(button(action)).toBeTruthy();
    const keyboard = state.keyboards.at(-1)!;
    expect(
      keyboard.every((row) => row.length <= 3 && row.join("").length <= 32),
    ).toBe(true);
    state.badQueue = true;
    await click(button("today"));
    expect(last().text).toContain(
      language === "en" ? "Reviews unavailable" : "Проверки недоступны",
    );
    state.rows = [];
    await send("/today");
    expect(last().text).toContain(
      language === "en" ? "No eligible" : "подходящих вариантов нет",
    );
    expect(button("scenario")).toBeTruthy();
    await send("/scenario");
    expect(last().buttons.some((x) => x.includes("|scenario:"))).toBe(true);
    await send("/more");
    expect(button("scans")).toBeTruthy();
    expect(queue).toEqual([]);
    expect(state.patches).toEqual([]);
  },
);

test.each(["en", "ru"] as const)(
  "decisions in %s survive refresh and reorder without votes or matching changes",
  async (language) => {
    const { send, state, sent, e, queue, button, click } = await setup();
    e.SEARCH_POLICY = { ...defaultPolicy, language };
    for (const [i, r] of state.rows.entries())
      r.properties.Apartment.title[0].plain_text = "Flat " + i;
    const last = () => sent.at(-1)!;
    const op = (key: string) =>
      last().buttons.find((x) => x.includes("|d:") && x.endsWith(":" + key))!;
    await send("/today");
    const original = last().text;
    await click(last().buttons.find((x) => x.includes("|focus:"))!);
    const stale = op("pass");
    const first = last().message;
    await send("/pick");
    const other = op("pursue");
    const second = last().message;
    state.rows.reverse();
    await click(stale, first);
    expect(last().text).toContain("Flat 0");
    expect(last().text).toContain(
      language === "en" ? "Your decision · Pass" : "Ваше решение · Пропустить",
    );
    await click(stale, first);
    await click(other, second);
    expect(last().text).toContain(
      language === "en" ? "Decision changed" : "Решение изменилось",
    );
    await click(op("cost"));
    expect(last().text).toContain(
      language === "en" ? "Pass · Total cost" : "Пропустить · Цена",
    );
    expect(last().buttons.every((b) => b.length <= 64)).toBe(true);
    await click(button("today"));
    expect(last().text).not.toContain("Flat 0");
    await click(button("decisions"));
    expect(last().text).toContain(
      language === "en" ? "Undecided 2" : "Без решения 2",
    );
    expect(last().text).toContain(
      language === "en" ? "Total cost · 1" : "Цена · 1",
    );
    await send("/compare");
    expect(last().text).toContain("Flat 0");
    await send("/today");
    await click(last().buttons.find((x) => x.includes("|passed:"))!);
    await click(op("pursue"));
    await click(op("lease"));
    await click(last().buttons.find((x) => x.includes("|why:"))!);
    expect(last().text).toContain(
      language === "en" ? "Pursue · Lease" : "Рассмотреть · Договор",
    );
    expect(last().text).toContain("Score");
    expect(last().text).toContain("UTC");
    await click(last().buttons.find((x) => x.includes("|saved:"))!);
    await click(op("undo"));
    state.rows.reverse();
    await send("/today");
    expect(last().text).toEqual(original);
    expect(
      (
        await e.DB.prepare(
          "SELECT choice FROM owner_decisions ORDER BY revision",
        ).all()
      ).results.map((x) => x.choice),
    ).toEqual(["pass", "pass", "pursue", "pursue", "undo"]);
    expect(queue).toEqual([]);
    expect(state.patches).toEqual([]);
  },
);

test("decision buttons cannot transfer across chats, owners, installations, pages or listings", async () => {
  const { send, state, sent, e, click, post } = await setup();
  await send("/pick");
  const { buttons, message } = sent.at(-1)!;
  const data = buttons.find((x) => x.endsWith(":pass"))!;
  for (const [id, chat] of [
    [2, -7],
    [1, -9],
  ])
    await post({
      callback_query: {
        data,
        message: { message_id: message, chat: { id: chat } },
        from: { id },
        id: "wrong",
      },
    });
  await click(data, 404);
  e.TOKEN = "77:other";
  await click(data, message);
  e.TOKEN = "88:synthetic";
  const original = state.rows[0];
  state.rows[0] = { ...original, id: "d".repeat(32) };
  await click(data, message);
  state.rows[0] = row("a");
  state.rows[0].properties["Listing ID"].rich_text[0].plain_text =
    "test:replaced";
  await click(data, message);
  state.rows[0] = original;
  state.rows.push({ ...original, id: "d".repeat(32) });
  await click(data, message);
  state.rows.pop();
  await e.DB.exec("UPDATE command_messages SET created=0");
  await click(data, message);
  expect(
    await e.DB.prepare("SELECT count(*) AS n FROM owner_decisions").first("n"),
  ).toBe(0);
});

test("ambiguous decision acknowledgement and replay append once, old schema remains usable", async () => {
  const { send, state, sent, e, post } = await setup();
  await e.DB.exec("DROP TABLE owner_decisions");
  await e.DB.exec("INSERT INTO votes VALUES(983,'example','1',4,1)");
  expect(schema).toContain(migration);
  await send("/pick");
  expect(sent.at(-1)!.buttons.some((x) => x.includes("|d:"))).toBe(false);
  await e.DB.exec(
    migration.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
  );
  await send("/pick");
  const { buttons, message } = sent.at(-1)!;
  const data = buttons.find((x) => x.endsWith(":pass"))!;
  const update = {
    callback_query: {
      data,
      message: { message_id: message, chat: { id: -7 } },
      from: { id: 1 },
      id: "ok",
    },
  };
  state.failed = true;
  expect((await post(update, 333)).status).toBe(503);
  state.failed = false;
  await post(update, 333);
  await send("/pick");
  expect(sent.at(-1)?.text).toContain("Your decision · Pass");
  expect(
    await e.DB.prepare("SELECT count(*) AS n FROM owner_decisions").first("n"),
  ).toBe(1);
  await e.DB.exec(
    migration.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
  );
  expect(
    await e.DB.prepare("SELECT count(*) AS n FROM owner_decisions").first("n"),
  ).toBe(1);
  expect(
    await e.DB.prepare("SELECT rating FROM votes WHERE update_id=983").first(
      "rating",
    ),
  ).toBe(4);
});

test("lost D1 response after successful write is reconciled from history without retrying", async () => {
  const { send, sent, e, post } = await setup();
  await send("/pick");
  const { buttons, message } = sent.at(-1)!;
  const data = buttons.find((x) => x.endsWith(":pursue"))!;
  const update = {
    callback_query: {
      data,
      message: { message_id: message, chat: { id: -7 } },
      from: { id: 1 },
      id: "ok",
    },
  };
  const db = e.DB;
  let writes = 0;
  e.DB = {
    prepare(sql: string) {
      const stmt = db.prepare(sql);
      if (!sql.startsWith("INSERT OR IGNORE INTO owner_decisions")) return stmt;
      return {
        bind(...values: unknown[]) {
          return {
            async run() {
              await stmt.bind(...values).run();
              writes++;
              throw Error("D1 response lost");
            },
          };
        },
      };
    },
  } as D1Database;
  await post(update, 333);
  expect(sent.at(-1)?.text).toContain("Save unconfirmed");
  await post(update, 333);
  expect(writes).toBe(1);
  e.DB = db;
  await send("/pick");
  expect(sent.at(-1)?.text).toContain("Your decision · Pursue");
  expect(
    await e.DB.prepare("SELECT count(*) AS n FROM owner_decisions").first("n"),
  ).toBe(1);
});
