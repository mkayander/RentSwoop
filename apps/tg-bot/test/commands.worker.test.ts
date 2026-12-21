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
    "DELETE FROM command_updates;\nDELETE FROM command_messages;\nDELETE FROM verification_requests;\nDELETE FROM verification_batches;",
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
    badCursor: false,
    failed: false,
    done: false,
    members: 2,
  };
  let id = 0,
    mid = 100;
  const sent: { text: string; buttons: string[]; message: number }[] = [];
  const calls: string[] = [];
  const queue: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { body: string; method: string }) => {
      const b = JSON.parse(init.body);
      const name = url.split("/").at(-1)!;
      calls.push(name);
      const ok = (result: unknown) => Response.json({ ok: true, result });
      if (init.method === "PATCH") throw Error("unexpected listing write");
      if (name === "getMe") return ok({ username: "sample_bot" });
      if (name === "getChat") return ok({ type: "group", id: -7 });
      if (name === "getChatMemberCount") return ok(state.members);
      if (name === "answerCallbackQuery") return ok(true);
      if (name === "sendMessage" || name === "editMessageText") {
        const message = b.message_id ?? ++mid;
        sent.push({
          text: b.text,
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
        if (b.filter.property) return Response.json({ results: [] });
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
        for (const key of ["Request", "Listing ID", "Apartment"]) {
          const type = key === "Request" ? "title" : "rich_text";
          props[key][type] = [{ plain_text: props[key][type][0].text.content }];
        }
        queue.push(props);
        return Response.json({});
      }
      if (url.includes("/queue/query?"))
        return Response.json({
          results: queue.map((p) => ({
            properties: {
              ...p,
              State: { select: { name: state.done ? "Done" : "Queued" } },
              Result: { rich_text: [{ plain_text: "Evidence checked" }] },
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
