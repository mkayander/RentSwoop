import { assert, beforeEach, expect, test, vi } from "vitest";
import { env as bindings } from "cloudflare:workers";
import { defaultPolicy } from "@rentswoop/housing";
import schema from "../schema.sql?raw";
import type { Env } from "../src/worker.ts";
import {
  enqueue,
  progress,
  reconcile,
  results,
  isSummary,
} from "../src/verification.ts";

const e: Env = {
  DB: (bindings as { DB: D1Database }).DB,
  NOTION: "fake",
  TOKEN: "fake",
  NOTION_SOURCE: "homes",
  VERIFICATION_SOURCE: "queue",
  CHAT: "-4",
  OWNER_ID: "11",
  GROUP_SIZE: "2",
  HOOK: "fake",
  START: "2020-01-01",
};
const a = { page: "a".repeat(32), listing: "example:1" };
const b = { page: "b".repeat(32), listing: "example:2" };
const dbSchema = schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim();
beforeEach(async () => {
  await e.DB.exec(dbSchema);
  await e.DB.exec(
    "DELETE FROM verification_requests;\nDELETE FROM verification_batches;",
  );
});

function mock() {
  const rows: { id: string; page: string; listing: string; state: string }[] =
    [];
  const summaries: unknown[] = [];
  const flags = {
    timeoutCreate: false,
    result: "Example evidence",
    rateLimited: false,
    timeoutSummary: false,
    memberCount: 2,
    paginated: false,
    batchOverride: undefined as string | undefined,
    source: "queue",
    archived: false,
    cursor: null as null | string,
  };
  const rich = (value: string) => ({ rich_text: [{ plain_text: value }] });
  vi.stubGlobal(
    "fetch",
    async (url: string, opts: { body: string; method: string }) => {
      const body = JSON.parse(opts.body);
      if (opts.method !== "POST") throw Error("unexpected mutation");
      if (url === "https://api.notion.com/v1/pages") {
        if (flags.rateLimited) return Response.json({}, { status: 429 });
        assert.deepEqual(body.parent, {
          type: "data_source_id",
          data_source_id: "queue",
        });
        const p = body.properties;
        const id = p.Request.title[0].text.content;
        const page = p.Apartment.rich_text[0].text.content;
        assert.equal(id, p.Batch.rich_text[0].text.content + ":" + page);
        assert.equal(p.Attempts.number, 0);
        rows.push({
          id,
          page,
          listing: p["Listing ID"].rich_text[0].text.content,
          state: p.State.select.name,
        });
        if (flags.timeoutCreate) throw Error("create timeout");
        return Response.json({});
      }
      if (
        url.startsWith("https://api.notion.com/v1/data_sources/queue/query?")
      ) {
        const keys = body.filter.or.map(
          (rule: { title: { equals: string } }) => rule.title.equals,
        );
        return Response.json({
          has_more: flags.paginated,
          next_cursor: flags.cursor,
          results: rows
            .filter((r) => keys.includes(r.id))
            .map((r) => ({
              parent: { data_source_id: flags.source },
              archived: flags.archived,
              properties: {
                Batch: rich(flags.batchOverride ?? r.id.split(":")[0]),
                Request: { title: [{ plain_text: r.id }] },
                Apartment: rich(r.page),
                "Listing ID": rich(r.listing),
                State: { select: { name: r.state } },
                Result: rich(flags.result),
              },
            })),
        });
      }
      if (url.endsWith("/getChatMemberCount"))
        return Response.json({ ok: true, result: flags.memberCount });
      if (url.endsWith("/getChat"))
        return Response.json({ ok: true, result: { id: -4, type: "group" } });
      if (url.endsWith("/sendMessage")) {
        summaries.push(body);
        if (flags.timeoutSummary) throw Error("summary timeout");
        return Response.json({ ok: true, result: { message_id: 7 } });
      }
      throw Error("unexpected request");
    },
  );
  return { rows, summaries, flags };
}

test("additive schema, atomic duplicate suppression and one summary for terminal outcomes", async () => {
  await e.DB.exec(dbSchema);
  const { rows, summaries } = mock();
  expect(await enqueue(e, [a, b, a], "abc")).toBe(2);
  expect(await enqueue(e, [{ ...a, page: b.page }], "dup")).toBe(0);
  expect(await enqueue(e, [a], "abc")).toBe(0);
  expect(await progress(e)).toEqual({
    queued: 2,
    stalled: 0,
    latest: "",
    completed: null,
  });
  await reconcile(e);
  expect(rows.map((r) => r.state)).toEqual(["Queued", "Queued"]);
  rows[0].state = "Done";
  rows[1].state = "Working";
  await reconcile(e);
  expect((await progress(e)).queued).toBe(1);
  expect((await results(e, "abc", 0)).count).toBe(0);
  expect(summaries).toHaveLength(0);
  rows[1].state = "Blocked";
  await Promise.all([reconcile(e), reconcile(e)]);
  expect(summaries).toEqual([
    {
      chat_id: "-4",
      text: "📋 Verification complete\n\n🔒 Source inaccessible: 1\n✅ Done: 1\n\nOpen Results for details.",
      entities: [
        { type: "bold", offset: 0, length: "📋 Verification complete".length },
      ],
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Results", callback_data: "r:abc:0" },
            { text: "🏠 Menu", callback_data: "menu" },
          ],
        ],
      },
    },
  ]);
  expect(await isSummary(e, "abc", 7)).toBe(true);
  expect(await isSummary(e, "abc", 8)).toBe(false);
  expect(await isSummary(e, "dup", 7)).toBe(false);
  expect(await progress(e)).toEqual({
    queued: 0,
    stalled: 0,
    latest: "abc",
    completed: expect.any(Number),
  });
  expect(await results(e, "abc", 1)).toEqual({
    count: 2,
    text: "2/2 · 🔒 Source inaccessible\n\n🏠 Listing details\n• Example evidence\n\nexample:2",
  });
  expect((await results(e, "abc", -1)).count).toBe(0);
  expect((await results(e, "abc", 2)).count).toBe(0);
  expect(await enqueue(e, [b], "dup")).toBe(0);
  expect(await enqueue(e, [b], "again")).toBe(1);
});
test("ambiguous create reconciles by exact key, checks identity and reports stalled work", async () => {
  const { rows, flags, summaries } = mock();
  await enqueue(e, [a], "batch");
  flags.timeoutCreate = true;
  await expect(reconcile(e)).rejects.toThrow("create timeout");
  await e.DB.prepare("UPDATE verification_batches SET created=?")
    .bind(Date.now() - 86400000)
    .run();
  expect((await progress(e)).stalled).toBe(1);
  rows[0].state = "Manual";
  rows[0].listing = b.listing;
  await reconcile(e);
  rows[0].listing = a.listing;
  rows.push(rows[0]);
  await reconcile(e);
  expect(summaries).toHaveLength(0);
  rows.pop();
  flags.paginated = true;
  await expect(reconcile(e)).rejects.toThrow(/Ambiguous/);
  flags.paginated = false;
  flags.memberCount = 5;
  await expect(reconcile(e)).rejects.toThrow(/membership/);
  expect(summaries).toHaveLength(0);
  flags.memberCount = 2;
  const ru = {
    ...e,
    SEARCH_POLICY: { ...defaultPolicy, language: "ru" as const },
  };
  await reconcile(ru);
  expect(rows).toHaveLength(1);
  expect(summaries[0]).toMatchObject({
    text: "📋 Проверка завершена\n\n🔎 Нужна ручная проверка: 1\n\nОткройте «Результаты» для подробностей.",
  });
  rows[0].state = "Done";
  expect((await results(ru, "batch", 0)).text).toContain(
    "Результат недоступен",
  );
});
test("unknown Telegram delivery is never resent but results remain available", async () => {
  const { rows, flags, summaries } = mock();
  await enqueue(e, [a, b], "abc");
  await reconcile(e);
  rows[0].state = "Expired";
  rows[1].state = "Failed";
  flags.timeoutSummary = true;
  await expect(reconcile(e)).rejects.toThrow("summary timeout");
  await reconcile(e);
  expect(summaries).toHaveLength(1);
  expect(await isSummary(e, "abc", 7)).toBe(false);
  expect((await results(e, "abc", 0)).text).toContain("Expired");
});
test("disabled or unsafe sources and invalid batch inputs cannot enqueue", async () => {
  const offline = { ...e, VERIFICATION_SOURCE: undefined };
  expect(await enqueue(offline, [a], "abc")).toBe(0);
  await reconcile(offline);
  expect(
    await enqueue({ ...e, VERIFICATION_SOURCE: "HOM-ES" }, [a], "abc"),
  ).toBe(0);
  await expect(enqueue(e, [a], "bad:batch")).rejects.toThrow(/batch/);
  await expect(enqueue(e, [{ ...a, page: "wrong" }], "abc")).rejects.toThrow(
    /lead/,
  );
});

test("50 leads fit one transaction, submission is bounded and rate limits defer work", async () => {
  const { rows, flags } = mock();
  const leads = Array.from({ length: 50 }, (_, index) => ({
    page: index.toString(16).padStart(32, "0"),
    listing: "example:" + index,
  }));
  expect(await enqueue(e, leads, "full")).toBe(50);
  flags.rateLimited = true;
  await expect(reconcile(e)).rejects.toThrow("HTTP 429");
  flags.rateLimited = false;
  await reconcile(e);
  expect(rows).toHaveLength(3);
  expect(new Set(rows.map((r) => r.id)).size).toBe(3);
  expect(rows[0].listing).toBe("example:0");
  expect((await progress(e)).queued).toBe(50);
});

test("a terminal state without evidence waits for a nonempty result", async () => {
  const { rows, summaries, flags } = mock();
  await enqueue(e, [a], "proof");
  await Promise.all([reconcile(e), reconcile(e)]);
  expect(rows).toHaveLength(1);
  rows[0].state = "Done";
  flags.result = "  ";
  await reconcile(e);
  expect(summaries).toHaveLength(0);
  expect((await progress(e)).queued).toBe(1);
  flags.result = "Confirmed";
  await reconcile(e);
  expect(summaries).toHaveLength(1);
  expect((await progress(e)).queued).toBe(0);
});

test("bold headings use Telegram UTF-16 offsets after emoji and untrusted text", async () => {
  const { emphasis } = await import("../src/transport.ts");
  const text =
    "1/2 · 🔒 Source inaccessible\n\n🏠 Listing details\n• €1200 👋 <b>\n\n👉 Next step\n• Confirm";
  expect(
    emphasis(text).map(({ offset, length }) =>
      text.slice(offset, offset + length),
    ),
  ).toEqual([
    "1/2 · 🔒 Source inaccessible",
    "🏠 Listing details",
    "👉 Next step",
  ]);
});

test("RS2 and repeated machine markers remain hidden on Telegram results", async () => {
  const { rows, flags, summaries } = mock();
  await enqueue(e, [a], "marker");
  await reconcile(e);
  rows[0].state = "Done";
  flags.result =
    'Facts: Example evidence\nRS2:{"r":[],"original":{"rent":1150,"parking":0}}';
  await reconcile(e);
  const detail = await results(e, "marker", 0);
  expect(detail.text).toContain("Example evidence");
  expect(detail.text).not.toContain("RS2");
  expect(detail.text).not.toContain("1150");
  flags.result += '\nRS2:{"r":["availability"]}';
  expect(await results(e, "marker", 0)).toEqual(detail);
  expect(summaries).toHaveLength(1);
});

test("late synchronization never takes over stale Working or replays a completed batch", async () => {
  const { rows, summaries } = mock();
  await reconcile(e);
  expect(summaries).toEqual([]);
  await enqueue(e, [a], "handoff");
  await reconcile(e);
  const record = rows.pop()!;
  await reconcile(e);
  rows.push({ ...record, state: "Working" });
  await e.DB.prepare("UPDATE verification_batches SET created=?")
    .bind(Date.now() - 2 * 86400000)
    .run();
  await Promise.all([reconcile(e), reconcile(e)]);
  expect((await progress(e)).stalled).toBe(1);
  expect(rows).toEqual([{ ...record, state: "Working" }]);
  expect(summaries).toEqual([]);
  rows[0].state = "Done";
  await Promise.all([reconcile(e), reconcile(e)]);
  expect(await enqueue(e, [a], "handoff")).toBe(0);
  await reconcile(e);
  expect(rows).toHaveLength(1);
  expect(summaries).toHaveLength(1);
});

test("only an active row with the original batch and source may complete or display a verification", async () => {
  const { rows, flags, summaries } = mock();
  await enqueue(e, [a], "right");
  await reconcile(e);
  rows[0].state = "Done";
  flags.batchOverride = "wrong";
  await reconcile(e);
  expect((await progress(e)).queued).toBe(1);
  flags.batchOverride = undefined;
  flags.source = "another";
  await reconcile(e);
  flags.source = "queue";
  flags.archived = true;
  await reconcile(e);
  flags.archived = false;
  flags.cursor = "unexpected";
  await expect(reconcile(e)).rejects.toThrow(/Ambiguous/);
  expect(summaries).toHaveLength(0);
  expect((await progress(e)).queued).toBe(1);
  flags.cursor = null;
  await reconcile(e);
  expect(summaries).toHaveLength(1);
  expect((await results(e, "right", 0)).text).toContain(flags.result);
  flags.batchOverride = "wrong";
  expect((await results(e, "right", 0)).text).not.toContain(flags.result);
  expect(rows).toHaveLength(1);
});
