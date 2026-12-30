import { env } from "cloudflare:workers";
import { vi, expect, test } from "vitest";
import schema from "../schema.sql?raw";
import migration from "../migrations/0001_catalog.sql?raw";
import {
  control,
  persist,
  readPage,
  transition,
  blockers,
  type SourcePage,
} from "../src/catalog.ts";
import { catalogCall, type Grant } from "../src/catalog-client.ts";
import {
  backfill,
  shadowSnapshot,
  compare,
  sourceSnapshot,
} from "../scripts/catalog-shadow.ts";
import { defaultPolicy } from "@rentswoop/housing";
import { history, project } from "../scripts/catalog-view.ts";
import { claimCatalog, crossPosts, settle } from "../src/catalog-ledger.ts";
import { scanProperties } from "../src/notion-schema.ts";
import { preflight, hold, restore } from "../scripts/catalog-handoff.ts";

const db = (env as { DB: D1Database }).DB;
const run = (sql: string) =>
  db.exec(sql.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
const page = "a".repeat(32),
  when = "2026-01-01";
const text = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const flat: SourcePage = {
  id: page,
  url: "",
  created_time: when,
  last_edited_time: when,
  properties: {
    Apartment: { title: [{ plain_text: "Example" }] },
    URL: { url: "https://www.idealista.com/inmueble/123/" },
    "Listing ID": text("idealista:123"),
    Stage: { select: { name: "New" } },
    "First seen": { date: { start: when } },
    Rent: { number: 1200 },
    Parking: { number: null },
    Rating: { number: 4 },
  },
};
const review: SourcePage = {
  ...flat,
  id: "b".repeat(32),
  properties: {
    "Listing ID": text("idealista:123"),
    Request: { title: [{ plain_text: "run:" + page }] },
    Batch: text("run"),
    Apartment: text(page),
    State: { select: { name: "Queued" } },
    Result: text(""),
  },
};
async function setup(workspace: string) {
  await run(migration);
  await db
    .prepare("INSERT INTO catalog_control(workspace) VALUES(?)")
    .bind(workspace)
    .run();
  return transition({ db, workspace, epoch: 1 }, "notion", "shadow");
}
const checks = Object.fromEntries(blockers({}).map((k) => [k, true]));
test("upgrade and interrupted migration preserve ledger keys and indexed scans", async () => {
  expect(schema).toContain(migration);
  await run(schema.split(migration)[0]);
  await run(
    "INSERT INTO alerts VALUES('z','p','unknown',1,5); INSERT INTO verification_requests VALUES('q','p','z',1,NULL,NULL); INSERT INTO votes VALUES(1,'p','u',4,1);",
  );
  await run(migration.split("CREATE TABLE IF NOT EXISTS catalog_reviews")[0]);
  const c = await setup("upgrade");
  await run(migration);
  for (const table of ["alerts", "votes", "verification_requests"])
    expect(
      await db
        .prepare("SELECT page FROM " + table + " WHERE page='p'")
        .first("page"),
    ).toBe("p");
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<500)
 INSERT INTO catalog_listings SELECT 'upgrade',i,i,i,1,'New','2026-01-01','{}' FROM n`,
    )
    .run();
  const plan = await db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT page FROM catalog_listings WHERE workspace=? AND stage=? AND first_seen>=? ORDER BY first_seen,page LIMIT 10",
    )
    .bind(c.workspace, "New", when)
    .first("detail");
  expect(plan).toContain("catalog_stage");
});
test("atomic snapshot, immutable identity, fencing and delayed replay", async () => {
  const c = await setup("snapshot");
  expect(await control(c)).toMatchObject({ mode: "shadow", epoch: 2 });
  const m = { row: flat, expected: 0, actor: "seed", replay: "1" };
  expect(await persist(c, m)).toBe(1);
  expect(await persist(c, m)).toBe(1);
  await expect(persist(c, { ...m, replay: "2" })).rejects.toThrow("Conflict");
  await expect(
    persist(c, {
      ...m,
      replay: "3",
      expected: 1,
      row: {
        ...flat,
        properties: {
          ...flat.properties,
          "First seen": { date: { start: "2027-01-01" } },
        },
      },
    }),
  ).rejects.toThrow(/constraint/i);
  expect(await readPage(c, page)).toMatchObject({ row: flat, version: 1 });
  expect(await persist(c, { ...m, row: review, replay: "4" }, true)).toBe(1);
  const paused = await transition(c, "shadow", "paused");
  await expect(transition(c, "shadow", "paused")).rejects.toThrow("Fenced");
  await expect(transition(paused, "paused", "d1")).rejects.toThrow("Hold");
  const live = await transition(paused, "paused", "d1", checks);
  await expect(persist(c, { ...m, replay: "5", expected: 1 })).rejects.toThrow(
    "Conflict",
  );
  expect(
    await persist(live, { ...m, replay: "6", expected: 1 }, false, "d1"),
  ).toBe(2);
  expect(
    (
      await transition(
        await transition(live, "d1", "paused"),
        "paused",
        "notion",
        checks,
      )
    ).epoch,
  ).toBe(6);
});

test("read-only plan, bounded checkpoint, replay, overlap and incomplete collection", async () => {
  const c = await setup("overlap");
  const started = Date.now();
  const snapshot = { started, inventory: [flat], reviews: [review] };
  expect((await backfill(c, snapshot)).inventory.pending).toBe(1);
  expect(
    (await backfill(c, snapshot, "isolated-shadow", 1)).reviews.pending,
  ).toBe(1);
  expect(
    (await backfill(c, snapshot, "isolated-shadow")).reviews.imported,
  ).toBe(1);
  for (let i = 0; i < 2; i++)
    expect((await backfill(c, snapshot, "isolated-shadow")).ready).toBe(true);
  const check = async () =>
    compare(
      snapshot,
      await shadowSnapshot(c),
      defaultPolicy,
      Date.now(),
      0,
      new Set(),
    );
  expect(await check()).toBe("equal");
  snapshot.inventory = [
    {
      ...flat,
      last_edited_time: "2026-01-03",
      properties: { ...flat.properties, Rent: { number: 4100 } },
    },
  ];
  expect(await check()).toBe("mismatch");
  expect(
    (await backfill(c, snapshot, "isolated-shadow")).inventory.imported,
  ).toBe(1);
  snapshot.inventory = [];
  expect((await backfill(c, snapshot)).inventory.mismatched).toBe(1);
  expect(await check()).toBe("incomplete");
  snapshot.inventory = [flat, flat, { ...flat, id: "bad" }];
  expect((await backfill(c, snapshot)).inventory.unresolved).toBe(3);
  await expect(backfill(c, { ...snapshot, started: 0 })).rejects.toThrow(
    "Hold",
  );
});
test("scoped interface, lost responses, competing and abandoned review, alias reversal", async () => {
  const workspace = "actors";
  const shadow = await setup(workspace);
  await backfill(
    shadow,
    { started: Date.now(), inventory: [flat], reviews: [review] },
    "isolated-shadow",
  );
  const c = await transition(
    await transition(shadow, "shadow", "paused"),
    "paused",
    "d1",
    checks,
  );
  const target = { workspace, epoch: c.epoch };
  const auth = async (actor: string): Promise<Grant | null> =>
    actor === "revoked"
      ? null
      : {
          actor,
          workspace,
          inventory: "operator",
          operations: new Set([
            "read",
            "queue",
            "rate",
            "notes",
            "stage",
            "alias",
            "claim",
            "recover",
            "complete",
            "photo",
            "intake",
          ]),
        };
  const call = (input: Parameters<typeof catalogCall>[3], actor = "first") =>
    catalogCall(c, auth, actor, input);
  const read = { ...target, op: "read" as const, after: "" };
  await expect(call(read, "revoked")).rejects.toThrow("Denied");
  await expect(call({ ...read, workspace: "other" })).rejects.toThrow("Denied");
  await expect(call({ ...read, epoch: 1 })).rejects.toThrow("Fenced");
  expect(await call(read)).toMatchObject({
    after: null,
    items: [{ row: flat }],
  });
  expect(await call({ ...read, op: "queue" })).toMatchObject({
    after: null,
    items: [{ row: review }],
  });
  const attemptedOverride = { ...read, inventory: "operator" };
  const limited = (inventory: Grant["inventory"]) =>
    catalogCall(
      c,
      async () => ({
        workspace,
        actor: "limited",
        inventory,
        operations: new Set(["read"]),
      }),
      "credential",
      attemptedOverride,
    );
  await expect(limited(undefined)).rejects.toThrow("Denied");
  for (const scope of ["photo", "intake", "review"] as const) {
    const data = await limited(scope);
    if (typeof data === "number") throw Error("Expected read");
    const fields = data.items[0].row.properties;
    expect(fields["Listing ID"]).toEqual(flat.properties["Listing ID"]);
    expect(fields.Rating).toBeUndefined();
    expect(fields.Rent).toEqual(
      scope === "photo" ? undefined : flat.properties.Rent,
    );
    expect(fields.Stage).toEqual(
      scope === "review" ? flat.properties.Stage : undefined,
    );
  }
  const listing = "idealista:123";
  const claim = {
    ...target,
    listing,
    page: review.id,
    op: "claim" as const,
    expected: 1,
    replay: "claim",
  };
  const race = await Promise.allSettled([call(claim), call(claim, "second")]);
  expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(
    await call({
      ...claim,
      op: "recover",
      owner: race[0].status === "fulfilled" ? "first" : "second",
      expected: 2,
      replay: "recover",
    }),
  ).toBe(3);
  expect(await call({ ...claim, expected: 3, replay: "again" }, "third")).toBe(
    4,
  );
  const done = {
    ...claim,
    op: "complete" as const,
    expected: 4,
    replay: "result",
    result: "Check lease",
  };
  await expect(call(done)).rejects.toThrow("Invalid completion");
  expect(await call(done, "third")).toBe(5);
  expect(await call(done, "third")).toBe(5);
  await expect(call({ ...done, result: "different" }, "third")).rejects.toThrow(
    "Replay conflict",
  );
  await expect(call({ ...claim, expected: 5, replay: "late" })).rejects.toThrow(
    "Claimed",
  );
  const base = { ...target, listing, page, expected: 1, replay: "rate" };
  await expect(call({ ...base, op: "rate", rating: 0 })).rejects.toThrow(
    "Invalid rating",
  );
  await expect(call({ ...base, op: "stage", stage: "bad" })).rejects.toThrow(
    "Invalid stage",
  );
  await expect(
    call({ ...base, op: "notes", notes: "x".repeat(2001) }),
  ).rejects.toThrow("Invalid notes");
  await expect(
    call({ ...base, op: "photo", url: "https://evil.invalid" }),
  ).rejects.toThrow("Invalid media");
  await expect(
    call({
      ...base,
      op: "alias",
      home: "e".repeat(32),
      proof: "confirmed-unit",
    }),
  ).rejects.toThrow("Unconfirmed unit");
  await expect(call({ ...base, op: "intake", source: flat })).rejects.toThrow(
    "Stale source",
  );
  await expect(call({ ...base, op: "photo", url: "" })).rejects.toThrow(
    "Photo conflict",
  );
  await expect(
    call({ ...base, op: "rate", rating: 5, replay: "r".repeat(121) }),
  ).rejects.toThrow("Invalid operation");
  expect(await call({ ...base, op: "rate", rating: 5 })).toBe(2);
  await expect(
    call({ ...base, replay: "other", op: "rate", rating: 3 }),
  ).rejects.toThrow("Conflict");
  expect(
    await call({
      ...base,
      op: "notes",
      notes: "OK",
      replay: "notes",
      expected: 2,
    }),
  ).toBe(3);
  expect(
    await call({
      ...base,
      op: "stage",
      stage: "Review",
      replay: "stage",
      expected: 3,
    }),
  ).toBe(4);
  expect(
    await call({
      ...base,
      op: "photo",
      url: "https://img1.idealista.com/blur/a.jpg",
      replay: "photo",
      expected: 4,
    }),
  ).toBe(5);
  expect(
    await call({
      ...base,
      op: "intake",
      source: { ...flat, last_edited_time: "2026-01-05" },
      replay: "intake",
      expected: 5,
    }),
  ).toBe(6);
  expect((await readPage(c, page))?.row.properties).toMatchObject({
    Rating: { number: 5 },
    Notes: text("OK"),
    Stage: { select: { name: "Review" } },
  });
  const other = "c".repeat(32);
  const alt = { ...base, page: other, listing: "fotocasa:123" };
  const source = {
    ...flat,
    id: other,
    properties: {
      ...flat.properties,
      "Listing ID": text(alt.listing),
      URL: { url: "https://www.fotocasa.es/es/alquiler/piso/123/d" },
    },
  };
  expect(
    await call({
      ...alt,
      op: "intake",
      source,
      replay: "crosspost",
      expected: 0,
    }),
  ).toBe(1);
  expect(
    await call({
      ...alt,
      op: "alias",
      home: page,
      proof: "confirmed-unit",
      replay: "merge",
    }),
  ).toBe(2);
  expect((await readPage(c, other))?.home).toBe(page);
  expect(
    await call({
      ...alt,
      op: "alias",
      home: other,
      proof: "confirmed-unit",
      replay: "reverse",
      expected: 2,
    }),
  ).toBe(3);
});

test("projection reconciles lost receipts, stops on drift and keeps unknown deliveries", async () => {
  const s = await setup("view");
  await backfill(
    s,
    { started: Date.now(), inventory: [flat], reviews: [] },
    "isolated-shadow",
  );
  await db
    .prepare("INSERT INTO alerts VALUES(?,?,'unknown',0,NULL)")
    .bind("idealista:123", page)
    .run();
  expect((await history(s)).held.has(page)).toBe(true);
  let count = 0;
  const remote = structuredClone(flat);
  const adapter = {
    read: async () => remote,
    conditionalPatch: async (
      _: string,
      _old: SourcePage["properties"],
      fields: SourcePage["properties"],
    ) => {
      count++;
      Object.assign(remote.properties, fields);
      throw Error("Lost");
    },
  };
  expect((await project(s)).state).toBe("disabled");
  await expect(project(s, adapter)).rejects.toThrow("Fenced");
  const c = await transition(
    await transition(s, "shadow", "paused"),
    "paused",
    "d1",
    checks,
  );
  const rating = async (expected: number, n: number) =>
    persist(
      c,
      {
        actor: "user",
        expected,
        replay: String(n),
        row: {
          ...flat,
          properties: { ...flat.properties, Rating: { number: n } },
        },
      },
      false,
      "d1",
    );
  await rating(1, 2);
  expect((await project(c, adapter)).state).toBe("ok");
  expect((await project(c, adapter)).state).toBe("ok");
  expect(count).toBe(1);
  await rating(2, 1);
  remote.properties.Rating = { number: 5 };
  expect((await project(c, adapter)).state).toBe("conflict");
  remote.properties.Rating = { number: 2 };
  expect(
    (
      await project(c, {
        ...adapter,
        read: async () => {
          throw Error("403");
        },
      })
    ).state,
  ).toBe("unavailable");
  expect(
    (
      await project(c, {
        ...adapter,
        conditionalPatch: async () => {
          throw Error("429");
        },
      })
    ).state,
  ).toBe("unconfirmed");
  expect((await project(c, adapter)).state).toBe("ok");
  expect(count).toBe(2);
});

test("concurrent alias claims and terminal review synchronization respect the ledger across rollback", async () => {
  const s = await setup("ledger");
  const primary = "d".repeat(32),
    other = "e".repeat(32),
    listing = "idealista:456",
    second = "fotocasa:456";
  const first = {
    ...flat,
    id: primary,
    properties: {
      ...flat.properties,
      URL: { url: "https://www.idealista.com/inmueble/456/" },
      Pets: { select: { name: "No" } },
      "Listing ID": text(listing),
    },
  };
  const alt = {
    ...flat,
    id: other,
    properties: {
      ...flat.properties,
      URL: { url: "https://www.fotocasa.es/es/alquiler/piso/456/d" },
      Pets: { select: { name: "Allowed" } },
      "Listing ID": text(second),
    },
  };
  expect(crossPosts([first, alt], new Map())).toEqual([]);
  const ref = { building: "Example", unit: "3A" };
  expect(
    crossPosts(
      [first, alt],
      new Map([
        [primary, ref],
        [other, ref],
      ]),
    ),
  ).toEqual([{ pages: [primary, other], conflicts: ["Pets"] }]);
  const result = {
    ...review,
    id: "f".repeat(32),
    properties: {
      ...review.properties,
      "Listing ID": text(listing),
      Apartment: text(primary),
      Request: { title: [{ plain_text: "run:" + primary }] },
      State: { select: { name: "Done" } },
      Result: text("Needs checks"),
    },
  };
  await backfill(
    s,
    { started: Date.now(), inventory: [first, alt], reviews: [result] },
    "isolated-shadow",
  );
  await db
    .prepare("INSERT INTO verification_requests VALUES('run',?,?,1,NULL,NULL)")
    .bind(primary, listing)
    .run();
  expect(await settle(s, review, 1)).toBe(false);
  expect(await settle(s, result, 1)).toBe(false);
  const c = await transition(
    await transition(s, "shadow", "paused"),
    "paused",
    "d1",
    checks,
  );
  await persist(
    c,
    { actor: "operator", home: primary, row: alt, replay: "link", expected: 1 },
    false,
    "d1",
  );
  const a = () => claimCatalog(c, primary, listing, 1),
    b = () => claimCatalog(c, other, second, 2);
  expect((await Promise.all([a(), b()])).filter(Boolean)).toHaveLength(1);
  expect(await a()).toBe(false);
  expect(await b()).toBe(false);
  expect(await settle(c, result, 1)).toBe(true);
  expect(await settle(c, result, 1)).toBe(false);
  const paused = await transition(c, "d1", "paused");
  expect(await b()).toBe(false);
  await transition(paused, "paused", "notion", checks);
  expect((await history(c)).held.has(primary)).toBe(true);
});

test("unfiltered shadow plan requires both schemas and complete pagination, never changes Notion", async () => {
  const e = {
    NOTION: "test",
    NOTION_SOURCE: "inventory",
    VERIFICATION_SOURCE: "queue",
  };
  let truncated = false,
    duplicate = false,
    broken = false,
    revoked = false;
  const fake = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url: string, init: RequestInit) => {
      const queue = url.includes("/queue");
      if (revoked) return new Response(null, { status: 403 });
      if (init.method === "GET")
        return Response.json({
          properties: Object.fromEntries(
            Object.entries(
              queue
                ? {
                    Request: "title",
                    Batch: "rich_text",
                    Apartment: "rich_text",
                    "Listing ID": "rich_text",
                    State: "select",
                    Result: "rich_text",
                  }
                : {
                    ...scanProperties,
                    Rating: "number",
                    "Location evidence": "rich_text",
                    "Rental evidence": "rich_text",
                  },
            ).map(([k, type]) => [k, { type }]),
          ),
        });
      if (init.method !== "POST" || !url.includes("/query"))
        throw Error("Unexpected mutation");
      if (typeof init.body !== "string") throw Error("Body");
      const body = JSON.parse(init.body);
      if (body.filter) throw Error("Filtered");
      if (!body.start_cursor || broken)
        return Response.json({
          results: [],
          has_more: true,
          next_cursor: "cursor",
        });
      return Response.json({
        results: [
          ...(duplicate && queue ? [review, review] : []),
          queue
            ? review
            : {
                ...flat,
                properties: {
                  ...Object.fromEntries(
                    Object.keys(scanProperties).map((k) => [k, {}]),
                  ),
                  ...flat.properties,
                  "Location evidence": text("area"),
                  "Rental evidence": text("terms"),
                  Stage: { select: { name: "History" } },
                },
              },
        ],
        request_status: { type: truncated ? "incomplete" : "complete" },
        has_more: false,
        next_cursor: null,
      });
    },
  );
  vi.stubGlobal("fetch", fake);
  const snapshot = await sourceSnapshot(e);
  expect(snapshot.inventory[0].properties.Stage.select?.name).toBe("History");
  expect(snapshot.reviews).toHaveLength(1);
  expect(fake).toHaveBeenCalledTimes(6);
  expect(
    fake.mock.calls.some(
      ([url]) =>
        url.includes("Location%20evidence") &&
        url.includes("Rental%20evidence"),
    ),
  ).toBe(true);
  truncated = true;
  await expect(sourceSnapshot(e)).rejects.toThrow("Incomplete source");
  truncated = false;
  duplicate = true;
  await expect(sourceSnapshot(e)).rejects.toThrow("Incomplete source");
  duplicate = false;
  broken = true;
  await expect(sourceSnapshot(e)).rejects.toThrow("Incomplete source");
  revoked = true;
  await expect(sourceSnapshot(e)).rejects.toThrow("HTTP 403");
});
test.each([32, 1000])("aggregate D1 profile at %i rows", async (size) => {
  const c = await setup("profile" + size);
  const query = db
    .prepare(
      "SELECT payload FROM catalog_listings WHERE workspace=? ORDER BY page LIMIT 2001",
    )
    .bind(c.workspace);
  const before = await query.all();
  const insert = await db
    .prepare(
      `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
 INSERT INTO catalog_listings SELECT ?, 'example:'||i,printf('%032x',i),printf('%032x',i),1,'New','2026-01-01',json_set(?,'$.id',printf('%032x',i),'$.properties."Listing ID".rich_text[0].plain_text','example:'||i) FROM n`,
    )
    .bind(size, c.workspace, JSON.stringify(flat))
    .run();
  const after = await query.all();
  expect(after.results).toHaveLength(size);
  const usage = {
    size,
    rowsRead: after.meta.rows_read,
    rowsWritten: insert.meta.rows_written,
    growth: after.meta.size_after - before.meta.size_after,
  };
  expect(usage.rowsRead).toBeGreaterThanOrEqual(size);
  console.info("Local catalog profile", JSON.stringify(usage));
});

test("failure before and after D1-only writes fences stale clients and reconciles deltas before rollback", async () => {
  await run(schema);
  for (const name of [
    "catalog_cursor",
    "catalog_reviews",
    "catalog_listings",
    "catalog_events",
    "catalog_control",
    "alerts",
    "promising_alerts",
    "verification_requests",
    "verification_batches",
    "votes",
  ])
    await db.exec("DELETE FROM " + name);
  const s = await setup("rollback");
  expect(await preflight(s, {})).toContain("actors");
  const adapter = { apply: async () => true, drain: async () => true };
  const before = await transition(s, "shadow", "paused");
  const rolled = await restore(before, 0, checks, adapter);
  if (rolled.status !== "restored") throw Error("Rollback");
  const shadow = await transition(rolled.store, "notion", "shadow");
  await backfill(
    shadow,
    { started: Date.now(), inventory: [flat], reviews: [review] },
    "isolated-shadow",
  );
  expect(await preflight(shadow, checks)).toContain("drained");
  const c = await transition(
    await transition(shadow, "shadow", "paused"),
    "paused",
    "d1",
    checks,
  );
  const rated = {
    ...flat,
    properties: { ...flat.properties, Rating: { number: 1 } },
  };
  const done = {
    ...review,
    properties: {
      ...review.properties,
      State: { select: { name: "Done" } },
      Result: text("Lease"),
    },
  };
  await persist(
    c,
    { row: rated, expected: 1, actor: "user", replay: "vote" },
    false,
    "d1",
  );
  await persist(
    c,
    { row: done, expected: 1, actor: "staff", replay: "review" },
    true,
    "d1",
  );
  const pause = await transition(c, "d1", "paused");
  await hold(pause, "source-event");
  await hold(pause, "source-event");
  await expect(transition(pause, "paused", "notion", checks)).rejects.toThrow(
    "Fenced",
  );
  await expect(
    restore(pause, 0, checks, { ...adapter, apply: async () => false }),
  ).rejects.toThrow("Unconfirmed rollback");
  const changes = new Map<number, SourcePage>();
  const events: string[] = [];
  const result = await restore(pause, 0, checks, {
    apply: async ({ seq, row }) => {
      changes.set(seq, row);
      return true;
    },
    drain: async (id) => {
      events.push(id);
      return true;
    },
  });
  expect(result.status).toBe("restored");
  expect([...changes.values()]).toEqual([rated, done]);
  expect(events).toEqual(["source-event"]);
  await expect(hold(pause, "late")).rejects.toThrow("Fenced");
});
test("shadow comparison rejects stale inputs, malformed reviews and unsafe changes", async () => {
  const started = Date.now(),
    stamp = new Date(started).toISOString();
  const inventory = [
    {
      ...flat,
      properties: {
        ...flat.properties,
        Rent: { number: null },
        "First seen": { date: null },
      },
    },
  ];
  const snapshot = (result: string) => ({
    inventory,
    started,
    reviews: [
      {
        ...review,
        last_edited_time: stamp,
        properties: {
          ...review.properties,
          State: { select: { name: "Done" } },
          Result: text(result),
        },
      },
    ],
  });
  const hold = snapshot(
    'Facts: Removed\nRS2:{"r":[],"original":{"available":false,"rent":1200}}',
  );
  const check = (s: ReturnType<typeof snapshot>) =>
    compare(hold, s, defaultPolicy, started, 0, new Set(["idealista:123"]));
  expect(check(hold)).toBe("equal");
  for (const change of [
    { Notes: text("updated") },
    { Rating: { number: 2 } },
    { "Location evidence": text("revised") },
  ]) {
    const changed = structuredClone(hold);
    Object.assign(changed.inventory[0].properties, change);
    expect(check(changed)).toBe("mismatch");
  }
  const reordered = structuredClone(hold);
  Object.assign(reordered.inventory[0], {
    properties: Object.fromEntries(
      Object.entries(inventory[0].properties).reverse(),
    ),
  });
  expect(check(reordered)).toBe("equal");
  expect(check({ ...hold, started: 0 })).toBe("stale");
  expect(check(snapshot("RS2:{"))).toBe("invalid");
  expect(check(snapshot("Updated notes"))).toBe("mismatch");
  const c = await setup("invalid");
  await expect(
    persist(c, { expected: 0, actor: "seed", row: flat, replay: "" }),
  ).rejects.toThrow("Invalid command");
  expect(
    (
      await backfill(c, {
        ...hold,
        reviews: [
          {
            ...review,
            properties: { ...review.properties, Apartment: text("bad") },
          },
        ],
      })
    ).reviews.unresolved,
  ).toBe(1);
});

async function scopedClients(workspace: string) {
  const c = await transition(
    await transition(await setup(workspace), "shadow", "paused"),
    "paused",
    "d1",
    checks,
  );
  const target = { workspace, epoch: c.epoch };
  const grants = new Map<string, Grant>([
    [
      "mail",
      {
        workspace,
        actor: "mail",
        inventory: "intake",
        operations: new Set(["read", "intake"]),
      },
    ],
    [
      "photo",
      {
        workspace,
        actor: "photo",
        inventory: "photo",
        operations: new Set(["read", "photo"]),
      },
    ],
    [
      "review",
      {
        workspace,
        actor: "review",
        inventory: "review",
        operations: new Set(["read", "queue", "claim", "complete"]),
      },
    ],
  ]);
  const call = (credential: string, input: Parameters<typeof catalogCall>[3]) =>
    catalogCall(c, async (key) => grants.get(key) ?? null, credential, input);
  const intake = (id: number) => ({
    ...target,
    page: id.toString(16).padStart(32, "0"),
    listing: "idealista:" + id,
    expected: 0,
    op: "intake" as const,
    replay: "mail-" + id,
    source: {
      ...flat,
      id: id.toString(16).padStart(32, "0"),
      properties: {
        ...flat.properties,
        URL: { url: "https://www.idealista.com/inmueble/" + id + "/" },
        "Listing ID": text("idealista:" + id),
      },
    },
  });
  return { c, target, grants, call, intake };
}

test("scheduled and event grants page through intake and reauthorize lost responses", async () => {
  const { target, grants, call, intake } = await scopedClients("trial");
  const commands = Array.from({ length: 21 }, (_, i) => intake(100 + i));
  for (const command of commands) await call("mail", command);
  const last = commands[20];
  const read = { ...target, op: "read" as const, after: "" };
  const first = await call("photo", read);
  if (typeof first === "number" || !first.after) throw Error("Missing cursor");
  expect(first.items.map((x) => x.row.id)).toEqual(
    commands.slice(0, 20).map((x) => x.page),
  );
  expect(await call("photo", { ...read, after: first.after })).toMatchObject({
    after: null,
    items: [{ version: 1, row: { id: last.page } }],
  });
  const queue = { ...read, op: "queue" as const };
  expect(await call("review", queue)).toMatchObject({
    items: [],
    after: null,
    total: 0,
  });
  await expect(call("photo", queue)).rejects.toThrow("Denied");
  await expect(call("review", last)).rejects.toThrow("Denied");
  await expect(call("mail", { ...last, workspace: "other" })).rejects.toThrow(
    "Denied",
  );
  expect(await call("mail", structuredClone(last))).toBe(1);
  grants.delete("mail");
  await expect(call("mail", last)).rejects.toThrow("Denied");
  await expect(call("mail", read)).rejects.toThrow("Denied");
});

test("scheduled photo and review clients read back their own writes after event intake", async () => {
  const { c, target, grants, call, intake } = await scopedClients("handoff");
  const home = intake(123);
  const { page, listing } = home;
  const read = { ...target, op: "read" as const, after: "" };
  expect(await call("mail", home)).toBe(1);
  const photo = {
    ...target,
    page,
    listing,
    expected: 1,
    op: "photo" as const,
    url: "https://img1.idealista.com/blur/a.jpg",
    replay: "cover",
  };
  await expect(call("mail", photo)).rejects.toThrow("Denied");
  expect(await call("photo", photo)).toBe(2);
  expect(await call("photo", structuredClone(photo))).toBe(2);
  expect(await call("photo", read)).toMatchObject({
    items: [
      {
        version: 2,
        row: { id: page, properties: { "Photo URL": { url: photo.url } } },
      },
    ],
  });
  // Seed the Worker-owned request without giving any client enqueue authority.
  const reviewId = review.id;
  const queued = {
    ...review,
    properties: {
      ...review.properties,
      Apartment: text(page),
      Request: { title: [{ plain_text: "run:" + page }] },
    },
  };
  await persist(
    c,
    { row: queued, actor: "seed", expected: 0, replay: "request" },
    true,
    "d1",
  );
  const queue = { ...read, op: "queue" as const };
  const claim = {
    ...target,
    page: reviewId,
    listing,
    expected: 1,
    op: "claim" as const,
    replay: "claim",
  };
  await expect(call("photo", claim)).rejects.toThrow("Denied");
  expect(await call("review", claim)).toBe(2);
  expect(await call("review", queue)).toMatchObject({
    items: [
      {
        version: 2,
        row: {
          id: reviewId,
          properties: {
            Apartment: text(page),
            State: { select: { name: "Working" } },
          },
        },
      },
    ],
  });
  const complete = {
    ...claim,
    op: "complete" as const,
    expected: 2,
    replay: "result",
    result: 'Example\nRS2:{"o":[15,20],"b":[10,15],"r":["availability"]}',
  };
  expect(await call("review", complete)).toBe(3);
  expect(await call("review", structuredClone(complete))).toBe(3);
  expect(await call("review", queue)).toMatchObject({
    items: [
      {
        version: 3,
        row: {
          id: reviewId,
          properties: {
            State: { select: { name: "Done" } },
            Result: text(complete.result),
          },
        },
      },
    ],
  });
  expect(await call("review", read)).toMatchObject({
    items: [{ version: 2, row: { id: page } }],
  });
  grants.delete("review");
  await expect(call("review", complete)).rejects.toThrow("Denied");
  await expect(call("review", queue)).rejects.toThrow("Denied");
});
