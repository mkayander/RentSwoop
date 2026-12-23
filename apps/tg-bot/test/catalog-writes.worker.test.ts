import { env } from "cloudflare:workers";
import { expect, vi, test, beforeEach } from "vitest";
import schema from "../schema.sql?raw";
import { catalogCall, type Grant } from "../src/catalog-client.ts";
import { claimCatalog, enqueueCatalog, settle } from "../src/catalog-ledger.ts";
import { catalogVote } from "../src/catalog-votes.ts";
import {
  readPage,
  fingerprint,
  transition,
  type SourcePage,
} from "../src/catalog.ts";
import { collect } from "../src/evidence.ts";
import type { Env } from "../src/transport.ts";
const db = (env as { DB: D1Database }).DB;
const scope = { workspace: "private", epoch: 1 },
  c = { db, ...scope };
const page = "1".repeat(32),
  listing = "idealista:100";
const e: Env = {
  DB: db,
  CHAT: "-4",
  OWNER_ID: "11",
  HOOK: "dummy",
  GROUP_SIZE: "2",
  START: "2020-01-01",
  NOTION: "dummy",
  NOTION_SOURCE: "homes",
  TOKEN: "dummy",
  VERIFICATION_SOURCE: "queue",
};
const text = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const row: SourcePage = {
  id: page,
  url: "",
  created_time: "2026-01-01",
  last_edited_time: "2026-01-01",
  properties: {
    URL: { url: "https://www.idealista.com/inmueble/100/" },
    Apartment: { title: [{ plain_text: "Example" }] },
    "Listing ID": text(listing),
    "First seen": { date: { start: "2026-01-01" } },
    Rent: { number: 1200 },
    Parking: { number: null },
    Rating: { number: 5 },
    Score: { number: 90 },
    "Office car": { number: 20 },
    Stage: { select: { name: "History" } },
  },
};
const authorize = async (actor: string): Promise<Grant> => ({
  actor,
  workspace: c.workspace,
  operations: new Set([
    "claim",
    "recover",
    "complete",
    "intake",
    "notes",
    "photo",
    "stage",
    "rate",
  ]),
});
const base = { ...scope, page, listing };
const call = (input: Parameters<typeof catalogCall>[3], actor = "operator") =>
  catalogCall(c, authorize, actor, input);
beforeEach(async () => {
  await db.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await db.batch(
    [
      "catalog_reviews",
      "catalog_listings",
      "catalog_events",
      "catalog_control",
      "votes",
      "alerts",
      "promising_alerts",
      "command_messages",
      "verification_batches",
      "verification_requests",
    ].map((table) => db.prepare("DELETE FROM " + table)),
  );
  await db
    .prepare("INSERT INTO catalog_control(workspace,mode) VALUES(?,'d1')")
    .bind(c.workspace)
    .run();
  await call({
    ...base,
    expected: 0,
    op: "intake",
    source: row,
    replay: "discover",
  });
});
function callback(
  update_id: number,
  data = page + ":3",
  message_id = 7,
  owner = 11,
  room = -4,
  hook = "dummy",
) {
  return new Request("https://example.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": hook },
    body: JSON.stringify({
      update_id,
      callback_query: {
        id: "callback",
        from: { id: owner },
        message: { message_id, chat: { id: room } },
        data,
      },
    }),
  });
}
test("import retries preserve decisions, age, known amounts and unknown components", async () => {
  const source = {
    ...row,
    last_edited_time: "2026-01-03",
    properties: {
      ...row.properties,
      Rent: { number: null },
      "First seen": { date: { start: "2026-01-03" } },
    },
  };
  await call({
    ...base,
    expected: 1,
    op: "notes",
    notes: "Keep",
    replay: "note",
  });
  await call({
    ...base,
    expected: 2,
    op: "stage",
    stage: "Review",
    replay: "move",
  });
  await call({ ...base, expected: 3, op: "rate", rating: 2, replay: "owner" });
  const request = {
    ...base,
    expected: 4,
    op: "intake" as const,
    source,
    replay: "second",
  };
  expect(await call(request)).toBe(5);
  expect(await call(request)).toBe(5);
  const fields = (await readPage(c, page))!.row.properties;
  expect(fields).toMatchObject({
    Rating: { number: 2 },
    Notes: text("Keep"),
    Stage: { select: { name: "Review" } },
    Rent: { number: 1200 },
    "First seen": row.properties["First seen"],
  });
  expect(fields.Parking?.number ?? null).toBeNull();
  expect(fields.Score).toBeUndefined();
  expect(fields["Office car"]).toBeUndefined();
  await expect(
    call({ ...request, replay: "later", expected: 5 }),
  ).rejects.toThrow("Stale source");
  const photo = {
    ...base,
    op: "photo" as const,
    replay: "cover",
    expected: 5,
    url: "https://img1.idealista.com/blur/example.jpg",
  };
  expect(await call(photo)).toBe(6);
  await expect(call({ ...photo, replay: "new", expected: 6 })).rejects.toThrow(
    "Photo conflict",
  );
});
test("preserves pre-cutover deliveries and consumes each update once under races", async () => {
  await db
    .prepare("INSERT INTO alerts VALUES(?,?,'sent',0,7)")
    .bind(listing, page)
    .run();
  for (const req of [
    callback(1, page + ":3", 8),
    callback(1, page + ":3", 7, 20),
    callback(1, page + ":3", 7, 11, -8),
    callback(1, page + ":3", 7, 11, -4, "invalid"),
    callback(1, "a".repeat(32) + ":3"),
  ]) {
    expect(await catalogVote(c, e, req)).toBe(false);
  }
  expect(
    await catalogVote(c, { ...e, RATING_PROPERTY: "Rent" }, callback(2)),
  ).toBe(false);
  const race = await Promise.all([
    catalogVote(c, e, callback(3)),
    catalogVote(c, e, callback(3)),
  ]);
  expect(race.filter(Boolean)).toHaveLength(1);
  expect(await catalogVote(c, e, callback(2))).toBe(false);
  expect(await catalogVote(c, e, callback(3, page + ":4"))).toBe(false);
  expect((await readPage(c, page))?.row.properties.Rating.number).toBe(3);
  expect(
    await db
      .prepare("SELECT count(*) FROM votes WHERE done=1")
      .first("count(*)"),
  ).toBe(1);
  await transition(c, "d1", "paused");
  expect(await catalogVote(c, e, callback(4))).toBe(false);
});
test("only exact promising and unexpired recommendation buttons remain usable", async () => {
  await db
    .prepare(
      "INSERT INTO promising_alerts VALUES(?,?,'sent',0,8,'-4','example')",
    )
    .bind(listing, page)
    .run();
  expect(await catalogVote(c, e, callback(5, page + ":2", 8))).toBe(false);
  expect(
    await catalogVote(
      c,
      { ...e, PROMISING: "on" },
      callback(5, page + ":2", 8),
    ),
  ).toBe(true);
  const data =
    "123|rate:" + (await fingerprint([[page, listing]])).slice(0, 24) + ":5";
  await db
    .prepare("INSERT INTO command_messages VALUES(9,?,?)")
    .bind(JSON.stringify([data]), Date.now())
    .run();
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({
      ok: true,
      result: url.endsWith("getChat") ? { id: -4, type: "group" } : 2,
    }),
  );
  expect(await catalogVote(c, e, callback(6, data, 9))).toBe(true);
  expect((await readPage(c, page))?.row.properties.Rating.number).toBe(5);
  await db.exec("UPDATE command_messages SET created=0");
  expect(await catalogVote(c, e, callback(7, data, 9))).toBe(false);
});
test.each(["Done", "Manual", "Blocked", "Failed", "Expired"] as const)(
  "one durable %s, no replay, original timestamp and exact owner",
  async (state) => {
    const start = Date.now();
    const id = await enqueueCatalog(c, "initial", page, listing);
    expect(id).toBeTruthy();
    expect(await enqueueCatalog(c, "duplicate", page, listing)).toBeNull();
    const target = { ...base, page: id! };
    expect(
      await call(
        { ...target, op: "claim", replay: "work", expected: 1 },
        "first",
      ),
    ).toBe(2);
    await expect(
      call({
        ...target,
        op: "recover",
        owner: "other",
        replay: "reclaim",
        expected: 2,
      }),
    ).rejects.toThrow("Recovery conflict");
    expect(
      await call({
        ...target,
        op: "recover",
        owner: "first",
        replay: "reclaim",
        expected: 2,
      }),
    ).toBe(3);
    expect(
      await call(
        { ...target, op: "claim", replay: "work", expected: 3 },
        "second",
      ),
    ).toBe(4);
    const result =
      state === "Done"
        ? 'Published\nRS2:{"r":[],"o":[20,25]}'
        : "No confirmation";
    const finish = {
      ...target,
      op: "complete" as const,
      state,
      replay: "finish",
      expected: 4,
      result,
    };
    await expect(call(finish, "first")).rejects.toThrow("Invalid completion");
    await expect(call({ ...finish, result: "" }, "second")).rejects.toThrow(
      "Invalid completion",
    );
    expect(await call(finish, "second")).toBe(5);
    expect(await call(finish, "second")).toBe(5);
    const done = await readPage(c, id!, true);
    expect(done?.owner).toBe("second");
    expect(Date.parse(done!.row.created_time)).toBeGreaterThanOrEqual(start);
    expect(await settle(c, done!.row, done!.version)).toBe(true);
    expect(await settle(c, done!.row, done!.version)).toBe(false);
    expect(
      await db
        .prepare("SELECT terminal FROM verification_requests")
        .first("terminal"),
    ).toBe(state);
    expect(await enqueueCatalog(c, "duplicate", page, listing)).toBeNull();
    const reviews = collect([row], [done!.row], Date.now()).reviews;
    expect(reviews.get(page)?.at).toBe(
      ["Failed", "Expired"].includes(state)
        ? undefined
        : Date.parse(done!.row.created_time),
    );
    expect(await claimCatalog(c, page, listing, 1, 1)).toBe(false);
  },
);

test("failed vote ledger insert rolls back rating and event, then a retry commits once", async () => {
  await db
    .prepare("INSERT INTO alerts VALUES(?,?,'sent',0,7)")
    .bind(listing, page)
    .run();
  await db
    .prepare(
      "CREATE TRIGGER reject_vote BEFORE INSERT ON votes BEGIN SELECT RAISE(ABORT,'outage'); END",
    )
    .run();
  const custom = {
    ...e,
    RATING_PROPERTY: "Owner vote",
    OWNER_ID: undefined,
    MAX: "11",
  };
  try {
    await expect(catalogVote(c, custom, callback(40))).rejects.toThrow(
      "outage",
    );
  } finally {
    await db.exec("DROP TRIGGER reject_vote");
  }
  expect((await readPage(c, page))?.version).toBe(1);
  expect(await catalogVote(c, custom, callback(40))).toBe(true);
  expect(await catalogVote(c, custom, callback(40))).toBe(false);
  expect((await readPage(c, page))?.row.properties["Owner vote"]).toEqual({
    number: 3,
  });
});
test("rejects replaced, uncertain and ambiguous delivery identities", async () => {
  await db
    .prepare("INSERT INTO alerts VALUES('other:1',?,'sent',0,7)")
    .bind(page)
    .run();
  expect(await catalogVote(c, e, callback(40))).toBe(false);
  await db
    .prepare("UPDATE alerts SET state='review',listing=?")
    .bind(listing)
    .run();
  expect(await catalogVote(c, e, callback(40))).toBe(false);
  await db.exec("UPDATE alerts SET state='sent'");
  await db
    .prepare(
      "INSERT INTO promising_alerts VALUES('test:2',?,'sent',0,7,'-4','example')",
    )
    .bind("a".repeat(32))
    .run();
  expect(await catalogVote(c, { ...e, PROMISING: "on" }, callback(40))).toBe(
    false,
  );
  expect((await readPage(c, page))?.version).toBe(1);
});
