import { expect, vi, test } from "vitest";
import { env as bindings } from "cloudflare:workers";
import schema from "../schema.sql?raw";
import { scan } from "../src/worker.ts";
import { failureCategory } from "../src/transport.ts";
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const home = (key: string) => ({
  id: key.repeat(32),
  url: "https://example.test/page",
  properties: {
    Apartment: { title: [{ plain_text: "Demo" }] },
    URL: { url: "https://example.test/demo" },
    "Listing ID": rich("demo:" + key),
    "First seen": { date: { start: new Date().toISOString().slice(0, 10) } },
    Stage: { select: { name: "New" } },
    Check: { select: { name: "Verified" } },
    Rent: { number: 1200 },
    Score: { number: 90 },
    "Office car": { number: 15 },
    "Beach car": { number: 20 },
  },
});
const withdrawal =
  'Facts: Removed\nRS2:{"r":[],"original":{"rent":1200,"available":false}}';
const resolved =
  'Facts: Confirmed\nRS2:{"r":[],"original":{"rent":1200,"available":true}}';
const now = Date.now();
function record(
  batch: string,
  result = withdrawal,
  state = "Done",
  page = "a",
) {
  const id = home(page).id;
  return {
    created_time: new Date(now - (10 - Number(batch)) * 10000).toISOString(),
    properties: {
      Request: { title: [{ plain_text: batch + ":" + id }] },
      Batch: rich(batch),
      Apartment: rich(id),
      "Listing ID": rich("demo:a"),
      Result: rich(result),
      State: { select: { name: state } },
    },
  };
}
async function setup(
  records: ReturnType<typeof record>[],
  options: {
    more?: boolean;
    broken?: boolean;
    overlap?: boolean;
    control?: boolean;
  } = {},
) {
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await DB.exec("DELETE FROM alerts");
  const env = {
    TOKEN: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "homes",
    DB,
    OWNER_ID: "10",
    GROUP_SIZE: "2",
    CHAT: "-4",
    HOOK: "abc",
    START: "2020-01-01",
    WITHDRAWAL_GUARD: "on",
    VERIFICATION_SOURCE: "queue",
  };
  const calls: string[] = [];
  let release: () => void;
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { body: string; method: string }) => {
      expect(init.method).toBe("POST");
      const cursor = JSON.parse(init.body).start_cursor;
      if (url.includes("/homes/query?")) {
        calls.push("homes");
        return Response.json({
          results: cursor
            ? ["b", "c", "d", "e", "f"].map(home)
            : options.control
              ? [home("a"), home("b")]
              : [home("a")],
          next_cursor: options.more && !cursor ? "next" : null,
        });
      }
      if (url.includes("/queue/query?")) {
        calls.push("queue");
        if (cursor) return Response.json({}, { status: 503 });
        return Response.json({
          results: records,
          has_more: !!options.broken,
          next_cursor: options.broken ? "next" : null,
        });
      }
      const method = url.split("/").pop()!;
      calls.push(method);
      if (method === "getChatMemberCount")
        return Response.json({ ok: true, result: 2 });
      if (method === "getChat") {
        if (options.overlap) {
          if (calls.filter((c) => c === method).length === 2) release();
          await both;
        }
        return Response.json({ ok: true, result: { type: "group", id: -4 } });
      }
      if (method !== "sendMessage") throw Error("unexpected call");
      return Response.json({ ok: true, result: { message_id: 7 } });
    },
  );
  return {
    env,
    calls,
    claims: async () =>
      (
        await DB.prepare(
          "SELECT listing,state FROM alerts ORDER BY listing",
        ).all()
      ).results,
  };
}
const normal = [
  "homes",
  "queue",
  "getChatMemberCount",
  "getChat",
  "sendMessage",
];
test.each([
  ...[
    "Safety warning",
    "Предупреждение об опасности",
    "Alerta de seguridad",
  ].map(
    (label) =>
      [
        label,
        [
          record(
            "1",
            label + ': stop\nRS2:{"r":["availability","conflict"]}',
            "Manual",
          ),
          record("2", resolved),
        ],
      ] as const,
  ),
  ["withdrawal", [record("1")]],
  ["later blocked", [record("1"), record("2", "Unknown", "Blocked")]],
  ["malformed", [record("1"), record("2", resolved + "\nRS2:{}")]],
  [
    "price mismatch",
    [record("1"), record("2", resolved.replace("1200", "1300"))],
  ],
  [
    "duplicate resolution",
    [record("1"), record("2", resolved), record("2", resolved)],
  ],
  [
    "tied resolutions",
    [
      record("1"),
      record("2", resolved),
      { ...record("3", resolved), created_time: record("2").created_time },
    ],
  ],
  [
    "stale resolution",
    [
      { ...record("1"), created_time: "2020-01-01" },
      {
        ...record("2", resolved),
        created_time: "2020-01-02",
        last_edited_time: new Date(now).toISOString(),
      },
    ],
  ],
] as const)("holds without claims after %s", async (_, records) => {
  const { env, calls, claims } = await setup([...records]);
  await scan(env);
  expect(calls).toEqual(["homes", "queue"]);
  expect(await claims()).toEqual([]);
});
test.each([
  ["empty", []],
  ["duplicate request", [record("1"), record("1")]],
  ["reused provider ID", [record("1", withdrawal, "Done", "b")]],
  ["fresh resolution", [record("1"), record("2", resolved)]],
  ["blocked", [record("1", withdrawal, "Blocked")]],
  ["copy", [record("1", "Public copy\n" + withdrawal)]],
  ["redirect", [record("1", "propertyNotFound\n" + withdrawal)]],
  ["unknown", [record("1", 'Unknown\nRS2:{"o":[10,20],"r":["availability"]}')]],
] as const)("regular alert after %s", async (_, records) => {
  const { env, calls, claims } = await setup([...records]);
  await scan(env);
  expect(calls).toEqual(normal);
  expect(await claims()).toEqual([{ listing: "demo:a", state: "sent" }]);
});
test("one snapshot across inventory pages leaves four slots after a hold", async () => {
  const { env, calls, claims } = await setup([record("1")], { more: true });
  await scan(env);
  expect(calls).toEqual([
    "homes",
    "queue",
    "homes",
    ...normal.slice(2),
    "sendMessage",
    "sendMessage",
    "sendMessage",
  ]);
  expect(await claims()).toEqual(
    ["b", "c", "d", "e"].map((k) => ({ listing: "demo:" + k, state: "sent" })),
  );
});
test("failed queue pagination defers eligible delivery, disabling guard restores the original path", async () => {
  const { env, calls, claims } = await setup([], { broken: true });
  await expect(
    scan(env).catch((e) => {
      throw Error(failureCategory(e));
    }),
  ).rejects.toThrow("verification queue");
  expect(calls).toEqual(["homes", "queue", "queue"]);
  expect(await claims()).toEqual([]);
  calls.length = 0;
  await scan({ ...env, WITHDRAWAL_GUARD: undefined });
  expect(calls).toEqual(normal.filter((c) => c !== "queue"));
});
test("overlapping guarded scans race for one claim", async () => {
  const { env, calls, claims } = await setup([], { overlap: true });
  await Promise.all([scan(env), scan(env)]);
  expect(calls.sort()).toEqual([...normal, ...normal.slice(0, -1)].sort());
  expect(await claims()).toEqual([{ listing: "demo:a", state: "sent" }]);
});
test("no retry or queue lookup on uncertain prior delivery", async () => {
  const { env, calls, claims } = await setup([]);
  await env.DB.prepare(
    "INSERT INTO alerts(listing,page,state,created) VALUES('demo:a',?,'review',0)",
  )
    .bind(home("a").id)
    .run();
  await scan(env);
  expect(calls).toEqual(["homes"]);
  expect(await claims()).toEqual([{ listing: "demo:a", state: "review" }]);
});
test("overlap skips an unpriced provider warning and sends only the control", async () => {
  const { env, calls, claims } = await setup(
    [
      record(
        "1",
        'Safety warning: Do not contact. No rent.\nRS2:{"r":["conflict","availability"]}',
        "Manual",
      ),
    ],
    { overlap: true, control: true },
  );
  await Promise.all([scan(env), scan(env)]);
  expect(calls.filter((c) => c === "sendMessage")).toHaveLength(1);
  expect(await claims()).toEqual([{ listing: "demo:b", state: "sent" }]);
});
