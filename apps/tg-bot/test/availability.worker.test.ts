import { env } from "cloudflare:workers";
import { expect, vi, test } from "vitest";
import schema from "../schema.sql?raw";
import migration from "../migrations/0002_availability.sql?raw";
import { openings, observeOpening } from "../src/availability.ts";
import { claimRegular } from "../src/promising.ts";
import {
  type Opening,
  availabilityCard,
  validOpening,
} from "@rentswoop/housing/verified";
import { defaultPolicy } from "@rentswoop/housing";
import { snapshot } from "../src/catalog-read.ts";
import { persist } from "../src/catalog.ts";
const db = (env as { DB: D1Database }).DB;
const run = (sql: string) =>
  db.exec(sql.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
const now = Date.parse("2026-03-07"),
  home = "a".repeat(32);
const sample: Opening = {
  watch: "one",
  provider: "demo:unit",
  home,
  building: "Main",
  unit: "3A",
  proof: "primary",
  observed: now,
  url: "https://example.test/1",
  status: "available",
  rent: 1000,
  fees: 30,
  parking: 10,
  pets: "yes",
  beds: 2,
};
async function fixture(workspace: string) {
  await run(schema);
  await run(migration);
  await db
    .prepare("INSERT INTO catalog_control(workspace,mode) VALUES(?,'d1')")
    .bind(workspace)
    .run();
  const c = { workspace, db, epoch: 1 };
  const row = {
    id: home,
    url: "",
    created_time: "2025-01-01",
    last_edited_time: "2025-01-02",
    properties: {
      "Listing ID": { rich_text: [{ plain_text: sample.provider }] },
      URL: { url: sample.url },
      Stage: { select: { name: "History" } },
      Check: { select: { name: "Verified" } },
      "First seen": { date: { start: "2025-01-01" } },
    },
  };
  await persist(
    c,
    { row, actor: "seed", expected: 0, replay: "demo" },
    false,
    "d1",
  );
  const e = {
    TOKEN: "dummy",
    NOTION: "demo",
    NOTION_SOURCE: "homes",
    CHAT: "-4",
    DB: db,
    GROUP_SIZE: "2",
    HOOK: "abc",
    START: "2020-01-01",
    WATCH_WORKSPACE: workspace,
    AVAILABILITY: "on",
    WATCH_RECONCILED: "yes",
  } as const;
  const sends: string[] = [];
  const state = { timeout: false, beforeClaim: async () => {} };
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (url.endsWith("/getChatMemberCount"))
      return Response.json({ ok: true, result: 2 });
    if (url.endsWith("/getChat")) {
      await state.beforeClaim();
      return Response.json({ ok: true, result: { type: "group", id: -4 } });
    }
    if (!url.endsWith("/sendMessage")) throw Error("unexpected");
    sends.push(JSON.parse(init.body).text);
    if (state.timeout) throw Error("timeout");
    return Response.json({ ok: true, result: { message_id: 7 } });
  });
  return { e, c, row, sends, state };
}
test("a previous regular card does not hide a reopening and competing scans share one period", async () => {
  const { c, e, row, sends } = await fixture("reopen");
  await db
    .prepare("INSERT OR REPLACE INTO alerts VALUES(?,?,'sent',1,5)")
    .bind(sample.provider, home)
    .run();
  await observeOpening(
    c,
    { ...sample, status: "unavailable", observed: now - 1 },
    "seed",
    now,
  );
  expect(await observeOpening(c, sample, "observe", now)).toBe(true);
  expect((await openings({ ...e, AVAILABILITY: "dry" }, now)).eligible).toBe(1);
  expect(
    (await openings({ ...e, WATCH_RECONCILED: undefined }, now)).eligible,
  ).toBe(0);
  expect(sends).toHaveLength(0);
  await Promise.all([openings(e, now), openings(e, now)]);
  expect(sends).toHaveLength(1);
  expect(sends[0]).toContain("€1040");
  await db
    .prepare("DELETE FROM alerts WHERE listing=?")
    .bind(sample.provider)
    .run();
  expect(await claimRegular(e, row, sample.provider)).toBe(false);
  expect(
    await observeOpening(
      c,
      { ...sample, status: "unavailable", observed: now - 2 },
      "observe",
      now,
    ),
  ).toBe(false);
  await observeOpening(c, { ...sample, observed: now + 1 }, "observe", now + 1);
  await openings(e, now + 1);
  expect(sends).toHaveLength(1);
  await observeOpening(
    c,
    { ...sample, status: "unavailable", observed: now + 2 },
    "observe",
    now + 2,
  );
  await observeOpening(c, { ...sample, observed: now + 3 }, "observe", now + 3);
  await openings(e, now + 3);
  expect(sends).toHaveLength(2);
});
test("seed suppresses history, type resolution retains its claim after timeout and restart", async () => {
  const { c, e, sends, state } = await fixture("type");
  const type = {
    ...sample,
    home: undefined,
    from: "2026-04-10",
    rent: undefined,
  };
  await observeOpening(c, type, "seed", now);
  await openings(e, now);
  expect(sends).toHaveLength(0);
  await observeOpening(
    c,
    { ...type, status: "unavailable", observed: now + 1 },
    "observe",
    now + 1,
  );
  await observeOpening(c, { ...type, observed: now + 2 }, "observe", now + 2);
  state.timeout = true;
  expect((await openings(e, now + 2)).review).toBe(1);
  expect(sends[0]).toContain("unit unconfirmed");
  expect(sends[0]).toContain("From 2026-04-10");
  await observeOpening(c, { ...sample, observed: now + 3 }, "observe", now + 3);
  await run(migration);
  await openings(e, now + 3);
  expect(sends).toHaveLength(1);
});
test("new unit, exclusion, stale, malformed and Russian presentation", async () => {
  const { c, e, sends } = await fixture("new");
  await expect(
    observeOpening(c, { ...sample, observed: now - 86400001 }, "new", now),
  ).rejects.toThrow("Invalid opening");
  expect(
    validOpening({ ...sample, url: "https://user@example.test/1" }, now),
  ).toBe(false);
  expect(await observeOpening(c, sample, "new", now)).toBe(false);
  await observeOpening(
    c,
    { ...sample, watch: "type", home: undefined, status: "unavailable" },
    "seed",
    now,
  );
  await observeOpening(c, sample, "new", now);
  expect(
    (
      await openings(
        { ...e, SEARCH_POLICY: { ...defaultPolicy, budget: 900 } },
        now,
      )
    ).deferred,
  ).toBe(1);
  await openings(
    { ...e, SEARCH_POLICY: { ...defaultPolicy, language: "ru" } },
    now,
  );
  expect(sends[0]).toContain("Доступно сейчас");
  expect(
    availabilityCard(
      {
        ...sample,
        pets: "no",
        beds: undefined,
        fees: undefined,
        parking: undefined,
      },
      false,
      now,
    ),
  ).toContain("1000+");
});
test("two units in one building have independent claims and aliases share the canonical reservation", async () => {
  const { c, e, row, sends } = await fixture("aliases");
  const second = "b".repeat(32);
  const alias = "c".repeat(32);
  for (const id of [second, alias]) {
    const listing = "demo:" + id;
    await persist(
      c,
      {
        row: {
          ...row,
          id,
          properties: {
            ...row.properties,
            "Listing ID": { rich_text: [{ plain_text: listing }] },
          },
        },
        expected: 0,
        actor: "seed",
        replay: id,
        home: id === second ? second : home,
      },
      false,
      "d1",
    );
  }
  await observeOpening(
    c,
    { ...sample, status: "unavailable", observed: now - 1 },
    "seed",
    now,
  );
  await observeOpening(c, sample, "observe", now);
  await observeOpening(
    c,
    {
      ...sample,
      watch: "two",
      unit: "3B",
      provider: "demo:" + second,
      home: second,
    },
    "new",
    now,
  );
  expect(
    await observeOpening(
      c,
      { ...sample, watch: "alias", provider: "demo:" + alias },
      "new",
      now,
    ),
  ).toBe(false);
  expect(await claimRegular(e, { ...row, id: alias }, "demo:" + alias)).toBe(
    false,
  );
  await openings(e, now);
  expect(sends).toHaveLength(2);
});
test("an idle delta still checks watched aliases and fences a rating arriving during the group check", async () => {
  const { c, e, row, sends, state } = await fixture("watchDelta");
  const alias = "d".repeat(32);
  const other = {
    ...row,
    id: alias,
    properties: {
      ...row.properties,
      "Listing ID": { rich_text: [{ plain_text: "demo:alias" }] },
      Rating: { number: 4 },
    },
  };
  await persist(
    c,
    { row: other, actor: "seed", expected: 0, replay: "alias", home },
    false,
    "d1",
  );
  await observeOpening(
    c,
    { ...sample, status: "unavailable", observed: now - 1 },
    "seed",
    now,
  );
  await observeOpening(c, sample, "observe", now);
  const idle = await snapshot(c, now, []);
  const bound = { ...e, catalog: { ...c, read: async () => idle } };
  state.beforeClaim = async () => {
    other.properties.Rating.number = 1;
    await persist(
      c,
      { row: other, actor: "operator", expected: 1, replay: "reject", home },
      false,
      "d1",
    );
  };
  expect((await openings(bound, now)).eligible).toBe(1);
  expect(sends).toHaveLength(0);
  await expect(openings(bound, now)).rejects.toThrow("Fenced");
  expect(
    (
      await openings(
        { ...e, catalog: { ...c, read: () => snapshot(c, now, []) } },
        now,
      )
    ).deferred,
  ).toBe(1);
  expect(sends).toHaveLength(0);
});
