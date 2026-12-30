import { clients, type WriterFence } from "../scripts/writer-fence.ts";
import { env as bindings } from "cloudflare:workers";
import { vi, test, expect } from "vitest";
import schema from "../schema.sql?raw";
import {
  activate,
  hold,
  preflight,
  restore,
  rollbackPosition,
} from "../scripts/catalog-handoff.ts";
import { backfill } from "../scripts/catalog-shadow.ts";
import { workerStore } from "../src/catalog-runtime.ts";
import { catalogCall, type Grant } from "../src/catalog-client.ts";
import {
  blockers,
  control,
  persist,
  readPage,
  transition,
  type SourcePage,
  type Catalog,
} from "../src/catalog.ts";

const db = (bindings as { DB: D1Database }).DB;
const page = "a".repeat(32),
  listing = "demo:1",
  stamp = "2026-03-02T10:00:00.000Z";
const checks = Object.fromEntries(blockers({}).map((k) => [k, true]));
const e = {
  DB: db,
  NOTION: "fake",
  NOTION_SOURCE: "homes",
  VERIFICATION_SOURCE: "queue",
  TOKEN: "fake",
  CHAT: "-4",
  OWNER_ID: "11",
  HOOK: "test",
  GROUP_SIZE: "2",
  START: "2026-01-01",
};
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const home = (id: string, key: string): SourcePage => ({
  id,
  url: "https://notion.so/" + id,
  created_time: stamp,
  last_edited_time: stamp,
  properties: {
    Apartment: { title: [{ plain_text: "Example block" }] },
    Stage: { select: { name: "New" } },
    Check: { select: { name: "Verified" } },
    "Listing ID": rich(key),
    URL: { url: "https://example.test/flat/" + id },
    "First seen": { date: { start: "2026-03-01" } },
    Rent: { number: 1200 },
    Beds: { number: 2 },
    Score: { number: 90 },
  },
});
const confirmed = { "Office car": { number: 19 }, "Beach car": { number: 13 } };
const vote = (message_id: number) =>
  new Request("https://example.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": e.HOOK },
    body: JSON.stringify({
      update_id: 10,
      callback_query: {
        id: "example",
        from: { id: 11 },
        message: { chat: { id: -4 }, message_id },
        data: page + ":5",
      },
    }),
  });
const runtime = (catalog: Catalog) => workerStore(e, { catalog, mode: "d1" });

async function fixture(workspace: string) {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(stamp));
  await db.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await db.exec(
    [
      "DELETE FROM availability_claim",
      "DELETE FROM availability_watch",
      "DELETE FROM promising_alerts",
      "DELETE FROM verification_requests",
      "DELETE FROM verification_batches",
      "DELETE FROM votes",
      "DELETE FROM alerts",
      "DELETE FROM rental_backup_parts",
      "DELETE FROM rental_backups",
      "DELETE FROM rental_journal",
      "DELETE FROM catalog_cursor",
      "DELETE FROM catalog_events",
      "DELETE FROM catalog_reviews",
      "DELETE FROM catalog_listings",
      "DELETE FROM catalog_control",
    ].join(";\n"),
  );
  await db
    .prepare("INSERT INTO catalog_control(workspace) VALUES(?)")
    .bind(workspace)
    .run();
  const c = { db, workspace, epoch: 1 };
  const messages: string[] = [];
  const state = { timeout: false, beforeClaim: async () => {} };
  vi.stubGlobal("fetch", async (url: string, opts: { body: string }) => {
    if (url.includes("api.notion.com"))
      throw Error("Notion access during isolated run");
    if (url.endsWith("/getChatMemberCount"))
      return Response.json({ ok: true, result: 2 });
    if (url.endsWith("/getChat")) {
      await state.beforeClaim();
      return Response.json({ ok: true, result: { type: "group", id: -4 } });
    }
    if (!url.endsWith("/sendMessage")) throw Error("Unexpected call");
    messages.push(opts.body);
    if (state.timeout) throw Error("timeout");
    return Response.json({ ok: true, result: { message_id: messages.length } });
  });
  const shadow = await transition(c, "notion", "shadow");
  const seed = {
    started: Date.now(),
    inventory: [home(page, listing), home("b".repeat(32), "demo:2")],
    reviews: [],
  };
  await backfill(shadow, seed, "isolated-shadow");
  return { messages, state, seed, shadow };
}

async function start(shadow: Catalog, seed: Parameters<typeof backfill>[1]) {
  await backfill(shadow, seed, "isolated-shadow");
  const pause = await transition(shadow, "shadow", "paused");
  const next = await activate(pause, checks, async () => true);
  if (next.status !== "active") throw Error("Not active");
  return next.store;
}

test("isolated Worker handoff, restart, duplicate digest, one owner, one summary, one card and rollback", async () => {
  const { messages, seed, shadow } = await fixture("journey");
  const old = workerStore(e, { mode: "shadow", catalog: shadow });
  expect((await workerStore(e).diagnostics()).source).toBe("notion");
  expect((await old.diagnostics()).source).toBe("notion");
  await backfill(shadow, seed, "isolated-shadow");
  const pause = await transition(shadow, "shadow", "paused");
  await expect(old.scan()).rejects.toThrow("Fenced");
  await expect(runtime(pause).diagnostics()).rejects.toThrow("Fenced");
  await expect(
    activate(pause, { ...checks, actors: false }, async () => true),
  ).rejects.toThrow("Hold");
  await hold(pause, "late");
  await hold(pause, "late");
  await expect(activate(pause, checks, async () => false)).rejects.toThrow(
    "Unconfirmed intake",
  );
  const receipts: string[] = [];
  const activated = await activate(pause, checks, async (event) => {
    receipts.push(event);
    return true;
  });
  expect(receipts).toEqual(["late"]);
  if (activated.status !== "active") throw Error("Unexpected activation");
  const c = activated.store;
  const app = runtime(c);
  const { epoch, workspace } = c;
  const auth = async (actor: string): Promise<Grant> => ({
    workspace,
    actor,
    operations: new Set(["claim", "complete", "intake"]),
  });
  const digest = {
    op: "intake" as const,
    epoch,
    workspace,
    expected: 1,
    replay: "digest",
    page,
    listing,
    source: {
      ...home(page, listing),
      last_edited_time: "2026-03-02T10:00:01.000Z",
    },
  };
  digest.source.properties["First seen"] = { date: { start: "2026-03-02" } };
  await catalogCall(c, auth, "importer", digest);
  const first = (await app.picks()).find((x) => x.id === listing)!;
  expect(first.row.properties["First seen"].date?.start).toBe("2026-03-01");
  expect(await app.request("batch", page, listing)).toBe(true);
  expect(await app.request("again", page, listing)).toBe(false);
  expect((await app.diagnostics()).ledger.queued).toBe(1);
  expect((await app.scan()).regular.claimed).toBe(0);
  const review = await db
    .prepare("SELECT page FROM catalog_reviews WHERE workspace=?")
    .bind(workspace)
    .first<string>("page");
  if (!review) throw Error("Missing request");
  const claim = {
    epoch,
    workspace,
    op: "claim" as const,
    page: review,
    listing,
    expected: 1,
    replay: "job",
  };
  const race = await Promise.allSettled(
    ["first", "second"].map((w) => catalogCall(c, auth, w, claim)),
  );
  expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const reviewer = (await readPage(c, review, true))!.owner!;
  await catalogCall(c, auth, reviewer, {
    ...claim,
    op: "complete",
    expected: 2,
    replay: "result",
    result:
      'Published\nRS2:{"o":[15,20],"b":[10,15],"r":["availability"],"original":{"rent":1200}}',
  });
  await Promise.all([app.reconcile(), runtime(c).reconcile()]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("r:batch:0");
  expect(messages[0]).not.toContain("RS2:");
  const after = (await app.picks()).find((x) => x.id === listing)!;
  expect(after.score).toBeGreaterThan(first.score);
  expect(after.row).toEqual(first.row);
  await app.scan();
  expect(messages).toHaveLength(1);
  const verified = {
    ...after.row,
    created_time: stamp,
    last_edited_time: stamp,
    properties: { ...after.row.properties, ...confirmed },
  };
  await persist(
    c,
    { expected: 2, actor: "assessor", replay: "independent", row: verified },
    false,
    "d1",
  );
  await Promise.all([app.scan(), runtime(c).scan()]);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toContain(page + ":5");
  expect(await app.vote(vote(1))).toBe(false);
  expect(await app.vote(vote(2))).toBe(true);
  expect(await runtime(c).vote(vote(2))).toBe(false);
  expect((await readPage(c, page))!.row.properties).toEqual({
    ...verified.properties,
    Rating: { number: 5 },
  });
  await catalogCall(c, auth, "importer", digest);
  await runtime(c).scan();
  await runtime(c).reconcile();
  expect(messages).toHaveLength(2);
  const stopped = await transition(c, "d1", "paused");
  await expect(app.picks()).rejects.toThrow("Fenced");
  await expect(app.vote(vote(2))).rejects.toThrow("Fenced");
  await expect(app.request("late", page, listing)).rejects.toThrow("Fenced");
  const checkpoint = await rollbackPosition(stopped);
  expect(checkpoint).toBe(activated.checkpoint);
  const copied = new Map<string, SourcePage>();
  const adapter = {
    apply: async ({ row }: { row: SourcePage }) => {
      copied.set(row.id, row);
      return true;
    },
    drain: async () => true,
  };
  await expect(
    restore(stopped, checkpoint + 1, checks, adapter),
  ).rejects.toThrow("Invalid checkpoint");
  const result = await restore(stopped, checkpoint, checks, adapter);
  expect(result.status).toBe("restored");
  expect(copied.get(page)?.properties.Rating.number).toBe(5);
  expect(copied.get(review)?.properties.State.select?.name).toBe("Done");
  expect((await control(c))?.mode).toBe("notion");
  expect((await workerStore(e).diagnostics()).ledger.queued).toBe(0);
  expect(
    await db
      .prepare("SELECT page,listing,message FROM alerts")
      .all()
      .then((r) => r.results),
  ).toEqual([{ page, listing, message: 2 }]);
  expect(
    await db
      .prepare(
        "SELECT message FROM verification_batches WHERE completed IS NOT NULL",
      )
      .first("message"),
  ).toBe(1);
});

test("segmented journal freeze is mandatory, including a late revision after drain", async () => {
  const { backup, commitOperations } = await import("../src/operations.ts");
  const { shadow, seed } = await fixture("journal-freeze");
  await backfill(shadow, seed, "isolated-shadow");
  const pause = await transition(shadow, "shadow", "paused");
  const workspace = "e".repeat(32);
  const first = await commitOperations(
    db,
    workspace,
    await backup({ workspace, rows: [], queue: [] }, true),
  );
  const pinned = {
    ...checks,
    journal: { workspace, digest: first.digest, revision: first.revision },
  };
  expect(await preflight(pause, checks)).toContain("restore");
  expect(await preflight(pause, pinned)).toEqual([]);
  await hold(pause, "preserved");
  const Observed = stamp;
  await expect(
    activate(pause, pinned, async () => {
      await commitOperations(
        db,
        workspace,
        await backup(
          {
            workspace,
            rows: [
              {
                Kind: "Home",
                Event: "H/demo:1/" + Observed,
                Subject: "demo:1",
                Detail: '{"rent":1200}',
                Basis: "Live",
                Observed,
              },
            ],
            queue: [],
          },
          true,
        ),
      );
      return true;
    }),
  ).rejects.toThrow("Hold");
  await expect(transition(pause, "paused", "d1", pinned, 2)).rejects.toThrow(
    "Fenced",
  );
  const { latest } = await import("../src/operations.ts");
  const current = await latest(db, workspace);
  const next = {
    ...checks,
    journal: {
      workspace,
      digest: current!.digest,
      revision: current!.revision,
    },
  };
  expect(await preflight(pause, next)).toEqual([]);
  await db
    .prepare("UPDATE rental_journal SET detail=?")
    .bind('{"rent":1500}')
    .run();
  expect(await preflight(pause, next)).toContain("restore");
  expect((await control(pause))?.mode).toBe("paused");
});

test("late drift and elapsed reconciliation stop activation after external drain", async () => {
  const { shadow, seed } = await fixture("late-drift");
  await backfill(shadow, seed, "isolated-shadow");
  const pause = await transition(shadow, "shadow", "paused");
  await hold(pause, "arrival");
  await expect(
    activate(pause, checks, async () => {
      vi.spyOn(Date, "now").mockReturnValue(Date.parse(stamp) + 900001);
      return true;
    }),
  ).rejects.toThrow("Reconciliation changed");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(stamp));
  await hold(pause, "second");
  await expect(
    activate(pause, checks, async () => {
      await db.exec("UPDATE catalog_listings SET payload='{}'");
      return true;
    }),
  ).rejects.toThrow("Hold");
  expect((await control(pause))?.mode).toBe("paused");
});
test("rollback rechecks revoked actor approval and the journal of catalog changes", async () => {
  const { shadow, seed } = await fixture("rollback-drift");
  const c = await start(shadow, seed);
  const paused = await transition(c, "d1", "paused");
  const checkpoint = await rollbackPosition(paused);
  await hold(paused, "arrival");
  const gates = { ...checks };
  await expect(
    restore(paused, checkpoint, gates, {
      apply: async () => true,
      drain: async () => {
        gates.actors = false;
        return true;
      },
    }),
  ).rejects.toThrow("Hold");
  expect((await control(paused))?.mode).toBe("paused");
  await expect(
    transition(paused, "paused", "notion", checks, checkpoint + 1),
  ).rejects.toThrow("Fenced");
});
test("a missing intermediate event cannot be hidden behind a current head", async () => {
  const { shadow, seed } = await fixture("lost-event");
  const c = await start(shadow, seed);
  for (const expected of [1, 2]) {
    const row = home(page, listing);
    row.properties.Notes = rich(String(expected));
    await persist(
      c,
      { expected, actor: "operator", replay: "write" + expected, row },
      false,
      "d1",
    );
  }
  await db.exec("DELETE FROM catalog_events WHERE version=2");
  expect(await preflight(c, checks)).toContain("mapping");
});

test("incomplete backfill and stale writer block cutover even with positive attestations", async () => {
  const { shadow } = await fixture("gaps");
  const stopped = await transition(shadow, "shadow", "paused");
  expect(await preflight(shadow, checks)).toContain("fenced");
  await expect(activate(stopped, checks, async () => true)).rejects.toThrow(
    "Incomplete reconciliation",
  );
  await expect(runtime(stopped).scan()).rejects.toThrow("Fenced");
});

test("a review arriving during the group check invalidates the scan and holds the next scan", async () => {
  const { shadow, seed, state, messages } = await fixture("warning");
  const c = await start(shadow, seed);
  const row = home(page, listing);
  Object.assign(row.properties, confirmed);
  await persist(
    c,
    { expected: 1, actor: "operator", replay: "verify", row },
    false,
    "d1",
  );
  state.beforeClaim = async () => {
    const review = {
      ...row,
      id: "d".repeat(32),
      properties: {
        Request: { title: [{ plain_text: "warn:" + page }] },
        "Listing ID": rich(listing),
        Batch: rich("warn"),
        Apartment: rich(page),
        State: { select: { name: "Manual" } },
        Result: rich(
          'Safety warning: unsafe\nRS2:{"r":["availability","conflict"]}',
        ),
      },
    };
    await persist(
      c,
      { expected: 0, actor: "staff", replay: "new", row: review },
      true,
      "d1",
    );
  };
  expect((await runtime(c).scan()).regular.claimed).toBe(0);
  expect((await runtime(c).scan()).regular.deferred).toBe(1);
  expect(messages).toEqual([]);
});

test("uncertain delivery remains claimed on restart", async () => {
  const { shadow, seed, state, messages } = await fixture("timeout");
  const c = await start(shadow, seed);
  const row = home(page, listing);
  Object.assign(row.properties, confirmed);
  await persist(
    c,
    { expected: 1, actor: "operator", replay: "verify", row },
    false,
    "d1",
  );
  state.timeout = true;
  await expect(runtime(c).scan()).rejects.toThrow("Delivery needs review");
  expect((await runtime(c).scan()).regular.suppressed).toBe(1);
  expect(messages).toHaveLength(1);
  expect(await db.prepare("SELECT state FROM alerts").first("state")).toBe(
    "review",
  );
});

test("rollback restarts at the last durable chunk and cannot skip a delta or discard paused intake", async () => {
  const { shadow, seed } = await fixture("restart");
  const c = await start(shadow, seed);
  await expect(
    workerStore(
      { ...e, AVAILABILITY: "on" },
      { catalog: c, mode: "d1" },
    ).scan(),
  ).rejects.toThrow("Unsupported catalog channel");
  for (let i = 1; i <= 21; i++) {
    const row = home(page, listing);
    row.properties.Notes = rich(String(i));
    await persist(
      c,
      { expected: i, actor: "operator", replay: "notes" + i, row },
      false,
      "d1",
    );
  }
  const stopped = await transition(c, "d1", "paused");
  await hold(stopped, "event");
  const initial = await rollbackPosition(stopped);
  const copied = new Set<number>();
  let accept = false;
  const adapter = {
    apply: async ({ seq }: { seq: number }) => {
      copied.add(seq);
      return true;
    },
    drain: async () => accept,
  };
  const chunk = await restore(stopped, initial, checks, adapter);
  expect(chunk.status).toBe("more");
  expect(copied.size).toBe(20);
  expect(await rollbackPosition(stopped)).toBe(chunk.last);
  await expect(restore(stopped, initial, checks, adapter)).rejects.toThrow(
    "Invalid checkpoint",
  );
  await expect(restore(stopped, chunk.last, checks, adapter)).rejects.toThrow(
    "Unconfirmed intake",
  );
  expect((await control(stopped))?.mode).toBe("paused");
  accept = true;
  expect(
    (await restore(stopped, await rollbackPosition(stopped), checks, adapter))
      .status,
  ).toBe("restored");
  expect(copied.size).toBe(21);
});

test("store errors abort the scan without fallback and keep summary claims fenced during pause", async () => {
  const { shadow, seed, state, messages } = await fixture("stale");
  const c = await start(shadow, seed);
  const store = runtime(c);
  await db
    .prepare("UPDATE catalog_listings SET listing='demo:wrong' WHERE page=?")
    .bind(page)
    .run();
  await expect(store.scan()).rejects.toThrow("Catalog mismatch");
  await db
    .prepare("UPDATE catalog_listings SET listing=? WHERE page=?")
    .bind(listing, page)
    .run();
  await db.exec(
    "INSERT INTO verification_batches(batch,created) VALUES('pending',1)",
  );
  await db
    .prepare(
      "INSERT INTO verification_requests(batch,page,listing,terminal) VALUES('pending',?,?,'Done')",
    )
    .bind(page, listing)
    .run();
  expect(await preflight(c, checks)).toContain("drained");
  state.beforeClaim = async () => {
    await transition(c, "d1", "paused");
  };
  expect((await store.reconcile()).summary.claimed).toBe(0);
  expect(messages).toEqual([]);
  expect(
    await db
      .prepare(
        "SELECT completed FROM verification_batches WHERE batch='pending'",
      )
      .first("completed"),
  ).toBeNull();
});

import worker, { type Env } from "../src/worker.ts";
import { selectCatalog } from "../src/catalog-read.ts";
import { enqueue, results } from "../src/verification.ts";
import { sample } from "./catalog-capacity.ts";
import { observeOpening } from "../src/availability.ts";
const selected = (c: Catalog): Env => ({
  ...e,
  CATALOG_SELECTION: { mode: "d1", workspace: c.workspace, epoch: c.epoch },
});
const health = (config: Env) =>
  worker.fetch(new Request("https://example.test/health"), config);
const tick = (config: Env) =>
  worker.scheduled(
    { scheduledTime: Date.now() } as ScheduledController,
    config,
  );
const chat = (text: string, id: number) =>
  new Request("https://example.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": e.HOOK },
    body: JSON.stringify({
      update_id: id,
      message: { chat: { id: -4 }, from: { id: 11 }, text },
    }),
  });
test("real Worker selects once for cron, historical votes, Today, Atlas and a two-home review", async () => {
  const { messages, seed, shadow } = await fixture("selected");
  const c = await start(shadow, seed);
  const config = selected(c);
  const row = home(page, listing);
  Object.assign(row.properties, confirmed);
  await persist(
    c,
    { expected: 1, actor: "staff", replay: "verified", row },
    false,
    "d1",
  );
  expect((await health({ ...config, NOTION: "", NOTION_SOURCE: "" })).ok).toBe(
    true,
  );
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(1);
  expect((await worker.fetch(vote(1), config)).ok).toBe(true);
  expect((await readPage(c, page))?.row.properties.Rating.number).toBe(5);
  const auth = { Authorization: "Basic " + btoa("atlas:" + "x".repeat(32)) };
  const atlas = await worker.fetch(
    new Request("https://example.test/api/atlas", { headers: auth }),
    { ...config, ATLAS_PASSWORD: "x".repeat(32), ATLAS_KEY: "z".repeat(32) },
  );
  expect(atlas.status).toBe(200);
  expect(await atlas.json()).toMatchObject({
    snapshot: {
      coverage: "complete",
      homes: [{ price: 1200, monthly: { fees: null } }, { price: 1200 }],
    },
  });
  const leads = [
    { page, listing },
    { page: "b".repeat(32), listing: "demo:2" },
  ];
  expect(await enqueue(await selectCatalog(config), leads, "multi")).toBe(2);
  expect(await enqueue(await selectCatalog(config), leads, "multi")).toBe(0);
  expect(await enqueue(await selectCatalog(config), leads, "VPnext")).toBe(0);
  const reviews = await db
    .prepare("SELECT page,listing FROM catalog_reviews")
    .all<{ page: string; listing: string }>();
  expect(reviews.results).toHaveLength(2);
  for (const target of reviews.results) {
    const auth = async (): Promise<Grant> => ({
      workspace: c.workspace,
      actor: "reviewer",
      operations: new Set(["claim", "complete"]),
    });
    const base = { ...target, workspace: c.workspace, epoch: c.epoch };
    await catalogCall(c, auth, "", {
      ...base,
      op: "claim",
      expected: 1,
      replay: "claim" + target.page,
    });
    await catalogCall(c, auth, "", {
      ...base,
      op: "complete",
      expected: 2,
      replay: "done" + target.page,
      result: "Reviewed",
    });
  }
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toContain("r:multi:0");
  const detail = await results(await selectCatalog(config), "multi", 0);
  expect(detail.text).toContain("Reviewed");
  expect(detail.media?.listing).toContain("example.test");
  for (const [i, action] of [
    "/today",
    "/pick",
    "/status",
    "/results",
  ].entries()) {
    expect((await worker.fetch(chat(action, i + 100), config)).ok).toBe(true);
    expect(messages.at(-1)).not.toContain("Could not refresh");
  }
  expect(messages).toHaveLength(6);
  expect(
    (
      await health({
        ...config,
        CATALOG_SELECTION: { ...config.CATALOG_SELECTION!, epoch: 99 },
      })
    ).status,
  ).toBe(503);
  await db.exec("INSERT INTO catalog_control(workspace) VALUES('mixed')");
  expect((await health(config)).status).toBe(503);
  await db.exec("DELETE FROM catalog_control WHERE workspace='mixed'");
  await transition(c, "d1", "paused");
  expect((await health(config)).status).toBe(503);
  await expect(tick(config)).rejects.toThrow("Scheduled operation failed");
  expect((await worker.fetch(chat("/pick", 505), config)).status).toBe(503);
  expect(messages).toHaveLength(6);
});
test("optional channels preserve provisional quotas, upgrades and watch period deduplication", async () => {
  const { messages, seed, shadow } = await fixture("channels");
  const c = await start(shadow, seed);
  const row = sample(16, Date.now()).inventory[11];
  const config: Env = {
    ...selected(c),
    PROMISING: "on",
    PROMISING_CAP: "1",
    PROMISING_FLOOR: "1",
    AVAILABILITY: "on",
    WATCH_WORKSPACE: c.workspace,
    WATCH_RECONCILED: "yes",
    EMAIL_REVIEW_UTC: "10:00",
  };
  await persist(
    c,
    { expected: 0, actor: "staff", replay: "pending", row },
    false,
    "d1",
  );
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(1);
  expect(
    await db.prepare("SELECT count(*) n FROM promising_alerts").first("n"),
  ).toBe(1);
  row.properties.Score.number = 90;
  await persist(
    c,
    { expected: 1, actor: "staff", replay: "verified", row },
    false,
    "d1",
  );
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(2);
  const opening = {
    watch: "one",
    provider: listing,
    home: page,
    building: "Main",
    unit: "3A",
    proof: "primary",
    observed: Date.now() - 10000,
    url: home(page, listing).properties.URL.url!,
    status: "unavailable",
    rent: 1000,
    fees: 30,
    parking: 10,
    pets: "yes",
    beds: 2,
  } as const;
  await observeOpening(c, opening, "seed");
  await observeOpening(
    c,
    { ...opening, observed: Date.now(), status: "available" },
    "observe",
  );
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(3);
  expect(
    await db.prepare("SELECT count(*) n FROM availability_claim").first("n"),
  ).toBe(1);
});
test("a watch reservation can lift between scans with no new catalog revision", async () => {
  const { messages, seed, shadow } = await fixture("reservation");
  const c = await start(shadow, seed);
  const row = home(page, listing);
  Object.assign(row.properties, confirmed);
  await persist(
    c,
    { row, expected: 1, actor: "staff", replay: "verified" },
    false,
    "d1",
  );
  const config: Env = {
    ...selected(c),
    AVAILABILITY: "on",
    WATCH_WORKSPACE: c.workspace,
    WATCH_RECONCILED: "yes",
  };
  const opening = {
    watch: "pending",
    home: page,
    provider: listing,
    building: "Main",
    unit: "3A",
    proof: "primary",
    observed: Date.now() - 2,
    url: row.properties.URL.url!,
    status: "unavailable",
    rent: 5000,
    fees: 30,
    parking: 10,
    pets: "yes",
    beds: 2,
  } as const;
  await observeOpening(c, opening, "seed");
  await observeOpening(
    c,
    { ...opening, status: "available", observed: Date.now() - 1 },
    "observe",
  );
  await tick(config);
  expect(messages).toHaveLength(0);
  await observeOpening(c, { ...opening, observed: Date.now() }, "observe");
  await tick(config);
  await tick(config);
  expect(messages).toHaveLength(1);
});

test("selection rejects unsupported schedules and missing channel tables before sending", async () => {
  const { messages, seed, shadow } = await fixture("dependencies");
  const c = await start(shadow, seed);
  const config = selected(c);
  const watch = {
    ...config,
    AVAILABILITY: "on",
    WATCH_WORKSPACE: c.workspace,
    WATCH_RECONCILED: "yes",
  } as const;
  for (const invalid of [
    { ...config, PROMISING: "on", PROMISING_ZONE: "invalid/timezone" },
    { ...config, PROMISING: "on", PROMISING_CAP: "0" },
    { ...config, EMAIL_REVIEW_UTC: "10:03" },
    { ...config, PROMISING: "on", VERIFICATION_SOURCE: undefined },
    { ...watch, WATCH_WORKSPACE: "other" },
  ] as Env[])
    expect((await health(invalid)).status).toBe(503);
  const row = home(page, listing);
  Object.assign(row.properties, confirmed);
  await persist(
    c,
    { expected: 1, actor: "staff", replay: "verified", row },
    false,
    "d1",
  );
  await db.exec("DROP TABLE availability_claim");
  expect((await health(watch)).status).toBe(503);
  await expect(tick(watch)).rejects.toThrow("Scheduled operation failed");
  expect(messages).toHaveLength(0);
  expect((await health({ ...watch, AVAILABILITY: "off" })).ok).toBe(true);
  await tick({ ...watch, AVAILABILITY: "off" });
  expect(messages).toHaveLength(1);
});

test("email review at the configured minute uses D1 only and seals the batch on replay", async () => {
  const { messages, seed, shadow } = await fixture("scheduledmail");
  const c = await start(shadow, seed);
  const config = { ...selected(c), EMAIL_REVIEW_UTC: "10:00" };
  const row = home("c".repeat(32), "idealista:123456");
  row.properties.URL = { url: "https://www.idealista.com/inmueble/123456/" };
  row.properties.Notes = rich("email-only");
  row.properties.Check = { select: { name: "Pending" } };
  await persist(
    c,
    { expected: 0, actor: "staff", replay: "arrival", row },
    false,
    "d1",
  );
  await tick(config);
  await tick(config);
  expect(
    (await db.prepare("SELECT batch,listing FROM verification_requests").all())
      .results,
  ).toEqual([{ batch: "email20260302", listing: "idealista:123456" }]);
  expect(
    await db.prepare("SELECT COUNT(*) AS n FROM catalog_reviews").first("n"),
  ).toBe(1);
  expect(messages).toHaveLength(0);
});

test("coordinated external pause guards activation, unconfirmed arrivals and restart after the first D1 edit", async () => {
  const { messages, shadow, seed } = await fixture("coordinated");
  await backfill(shadow, seed, "isolated-shadow");
  const pause = await transition(shadow, "shadow", "paused");
  const cohort = clients.map((client, i) => ({
    client,
    position: i.toString(16).padStart(64, "0"),
    status: client === "projection" ? ("absent" as const) : ("paused" as const),
    denied: true,
    inFlight: 0,
  }));
  const scope = {
    workspace: pause.workspace,
    epoch: pause.epoch,
    generation: 1,
  };
  const positions = Object.fromEntries(
    cohort.map((r) => [r.client, r.position]),
  ) as WriterFence["positions"];
  const report = {
    ...scope,
    complete: true,
    observedAt: Date.now(),
    clients: cohort,
  };
  const pin: WriterFence = {
    ...scope,
    frozenAt: Date.now(),
    positions,
    inspect: async () => report,
  };
  await hold(pause, "gmail1");
  const retained = new Set<string>();
  const drain = async (id: string) => {
    retained.add(id);
    return true;
  };
  const gate = () => activate(pause, checks, drain, pin);
  await expect(
    activate(pause, checks, drain, { ...pin, frozenAt: Date.now() + 1 }),
  ).rejects.toThrow("External fence");
  const mail = cohort.find((r) => r.client === "gmail")!;
  const old = mail.position;
  mail.denied = false;
  await expect(gate()).rejects.toThrow("External fence");
  mail.denied = true;
  mail.inFlight = 1;
  await expect(gate()).rejects.toThrow("External fence");
  mail.inFlight = 0;
  mail.position = "f".repeat(64);
  await expect(gate()).rejects.toThrow("External fence");
  mail.position = old;
  report.clients = [...cohort.slice(1), mail];
  await expect(gate()).rejects.toThrow("External fence");
  report.clients = cohort;
  expect(retained.size).toBe(0);
  await expect(
    activate(
      pause,
      checks,
      async (id) => {
        report.generation++;
        return drain(id);
      },
      pin,
    ),
  ).rejects.toThrow("External fence");
  expect((await control(pause))?.mode).toBe("paused");
  expect(
    await db
      .prepare(
        "SELECT COUNT(*) AS n FROM catalog_cursor WHERE stream='hold:gmail1'",
      )
      .first("n"),
  ).toBe(1);
  report.generation = 1;
  const activated = await gate();
  if (activated.status !== "active") throw Error("Unexpected activation");
  expect([...retained]).toEqual(["gmail1"]);
  const row = home(page, listing);
  row.properties.Rating = { number: 4 };
  await persist(
    activated.store,
    { expected: 1, actor: "operator", replay: "first", row },
    false,
    "d1",
  );
  const stopped = await transition(activated.store, "d1", "paused");
  await hold(stopped, "gmail2");
  const rollback = { ...pin, epoch: stopped.epoch, generation: 2 };
  const copied = new Map<number, SourcePage>();
  const adapter = {
    drain,
    apply: async (event: { seq: number; row: SourcePage }) => {
      if (!copied.has(event.seq)) {
        copied.set(event.seq, event.row);
        throw Error("Lost response");
      }
      return (
        JSON.stringify(copied.get(event.seq)) === JSON.stringify(event.row)
      );
    },
  };
  const resume = () =>
    restore(stopped, activated.checkpoint, checks, adapter, rollback);
  await expect(resume()).rejects.toThrow("External fence");
  report.epoch = stopped.epoch;
  report.generation = 2;
  await db
    .prepare("UPDATE catalog_cursor SET detail='0' WHERE stream='handoff'")
    .run();
  await expect(resume()).rejects.toThrow("Invalid checkpoint");
  await db
    .prepare("UPDATE catalog_cursor SET detail=? WHERE stream='handoff'")
    .bind(String(stopped.epoch - 1))
    .run();
  await expect(resume()).rejects.toThrow("Lost response");
  expect((await control(stopped))?.mode).toBe("paused");
  expect(await rollbackPosition(stopped)).toBe(activated.checkpoint);
  expect([...retained]).toEqual(["gmail1"]);
  report.observedAt -= 61000;
  await expect(resume()).rejects.toThrow("External fence");
  report.observedAt = Date.now();
  expect((await resume()).status).toBe("restored");
  expect(copied.size).toBe(1);
  expect([...copied.values()][0].properties.Rating.number).toBe(4);
  expect([...retained]).toEqual(["gmail1", "gmail2"]);
  expect((await control(stopped))?.mode).toBe("notion");
  expect(messages).toEqual([]);
});
