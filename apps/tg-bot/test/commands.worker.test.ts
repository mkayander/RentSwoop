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
    TOKEN: "synthetic",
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
  return { state, calls, e, send, click, sent, button, tick, queue };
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
  expect(sent.at(-1)?.text).toContain("/status");
  state.badCursor = false;
  state.rows = [];
  await send("/help");
  expect(sent.at(-1)?.text).toContain("команды");
  await send("/blocked");
  await send("/verify");
  expect(sent.at(-1)?.text).toContain("Нет");
});
