import { env } from "cloudflare:workers";
import { expect, vi, test } from "vitest";
import { alertFor, defaultPolicy } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import { promising, trial } from "@rentswoop/housing/promising";
import { observeOpening, openings } from "../src/availability.ts";
import { quotaDay } from "../src/promising.ts";
import { snapshot as catalogSnapshot } from "../src/catalog-read.ts";
import { sample } from "./catalog-capacity.ts";
import {
  backfill,
  shadowSnapshot,
  compareReport,
} from "../scripts/catalog-shadow.ts";
import migration from "../migrations/0001_catalog.sql?raw";
import watermark from "../migrations/0003_catalog_watermark.sql?raw";
import config from "../wrangler.json";

const db = (env as { DB: D1Database }).DB;
// Collect every local statement, including batches and first() reads that
// ordinarily discard metadata. No mock results or simulated D1 billing counters.
function meter() {
  const usage = { read: 0, written: 0, calls: 0, statements: 0, bytes: 0 };
  const bindings = new Map<D1PreparedStatement, D1PreparedStatement>();
  function record(results: D1Result[]) {
    usage.calls++;
    for (const { meta } of results) {
      usage.statements++;
      usage.read += meta.rows_read;
      usage.written += meta.rows_written;
      usage.bytes = meta.size_after;
    }
  }
  function wrap(s: D1PreparedStatement): D1PreparedStatement {
    const one = async () => {
      const r = await s.all();
      record([r]);
      return r;
    };
    const stmt = {
      bind: (...values: unknown[]) => wrap(s.bind(...values)),
      first: async () => (await one()).results[0] ?? null,
      run: one,
      all: one,
    } as D1PreparedStatement;
    bindings.set(stmt, s);
    return stmt;
  }
  const measured = {
    prepare: (q: string) => wrap(db.prepare(q)),
    batch: async (statements: D1PreparedStatement[]) => {
      const result = await db.batch(statements.map((s) => bindings.get(s)!));
      record(result);
      return result;
    },
  } as D1Database;
  return { measured, usage };
}
test.each([32, 1000])(
  "catalog capacity and parity at %i homes",
  async (size) => {
    const workspace = "budget" + size;
    await db.exec(
      migration.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
    );
    await db.exec(watermark);
    await db.exec(watermark);
    const plan = await db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT MAX(seq) FROM catalog_events WHERE workspace=?",
      )
      .bind(workspace)
      .all();
    expect(JSON.stringify(plan.results)).toContain("catalog_watermark");
    const initial = await db
      .prepare("INSERT INTO catalog_control(workspace,mode) VALUES(?,'shadow')")
      .bind(workspace)
      .run();
    const snapshot = sample(size, Date.now());
    const network = vi.fn<typeof fetch>(() => {
      throw Error("Unexpected network");
    });
    vi.stubGlobal("fetch", network);
    const costs: ReturnType<typeof meter>["usage"][] = [];
    const duration = Date.now();
    for (
      let pass = 0;
      pass <= Math.ceil((size + snapshot.reviews.length) / 8);
      pass++
    ) {
      const { measured, usage } = meter();
      const result = await backfill(
        { workspace, db: measured, epoch: 1 },
        snapshot,
        "isolated-shadow",
      );
      costs.push(usage);
      if (result.ready) break;
      if (result.inventory.unresolved || result.reviews.unresolved)
        throw Error("Unresolved fixture");
    }
    const migrationMs = Date.now() - duration;
    const { measured, usage } = meter();
    const read = await shadowSnapshot({ workspace, db: measured, epoch: 1 });
    expect(usage.read).toBeLessThan(size + snapshot.reviews.length + 8);
    await expect(shadowSnapshot({ workspace, db, epoch: 2 })).rejects.toThrow(
      "Incomplete shadow",
    );
    const now = Date.now();
    const report = compareReport(
      snapshot,
      read,
      defaultPolicy,
      now,
      now - 7 * 86400000,
      new Set(["idealista:1002"]),
    );
    expect(report.status).toBe("equal");
    expect(report.source?.held).toBe(2);
    expect(report.source?.promising).toBeGreaterThan(0);
    expect(usage).toMatchObject({ written: 0, calls: 1, statements: 3 });
    expect(network).not.toHaveBeenCalled();
    expect(config.triggers.crons).toEqual(["*/5 * * * *"]);
    const scans = 288;
    const sourceRequests =
      2 + Math.ceil(size / 100) + Math.ceil(snapshot.reviews.length / 100);
    const total = (key: "read" | "written" | "calls" | "statements") =>
      costs.reduce((sum, c) => sum + c[key], 0);
    const peak = (key: "read" | "written" | "calls" | "statements") =>
      Math.max(...costs.map((c) => c[key]));
    const overlap = costs.at(-1)!;
    expect(overlap.written).toBeLessThan(6);
    expect(peak("calls")).toBeLessThan(50);
    const aggregate = {
      size,
      report,
      scan: usage,
      scans,
      backfill: {
        passes: costs.length,
        read: total("read"),
        written: total("written"),
        calls: total("calls"),
        statements: total("statements"),
        growth: usage.bytes - initial.meta.size_after,
        migrationMs,
        peak: {
          read: peak("read"),
          written: peak("written"),
          calls: peak("calls"),
          statements: peak("statements"),
        },
      },
      overlap,
      dailyIncludingBackfillAndOneExtraOverlap: {
        read: scans * usage.read + total("read") + overlap.read,
        written: total("written") + overlap.written,
        calls: scans * usage.calls + total("calls") + overlap.calls,
        statements:
          scans * usage.statements + total("statements") + overlap.statements,
      },
      sourceRequestsPerCapture: sourceRequests,
      sourceRequestsPerDay: (scans + 1) * sourceRequests,
      hostedCPU: null,
      otherAccountUsage: null,
      decision: "hold",
    };
    console.info("Local shadow report", JSON.stringify(aggregate));
  },
  60000,
);

import schema from "../schema.sql?raw";
import reviewIndex from "../migrations/0010_catalog_review_listing.sql?raw";
import worker from "../src/worker.ts";
import { scanWindow } from "../src/catalog-delta.ts";
import { persist } from "../src/catalog.ts";
import type { Env } from "../src/transport.ts";
test.each([32, 1000, 1600])(
  "regular scan delta versus audit at %i homes",
  async (size) => {
    await db.exec(
      schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
    );
    await db.exec(reviewIndex);
    // Each scheduled Worker owns one isolated catalog and Telegram ledger.
    await db.exec(
      [
        "availability_claim",
        "availability_watch",
        "catalog_cursor",
        "catalog_events",
        "catalog_reviews",
        "catalog_listings",
        "catalog_control",
        "alerts",
        "promising_alerts",
        "scan_history",
      ]
        .map((table) => "DELETE FROM " + table)
        .join(";\n"),
    );
    const workspace = "delta" + size;
    const now = Date.parse("2026-03-03T22:57:00Z");
    const source = sample(size, now);
    await db
      .prepare("INSERT INTO catalog_control(workspace,mode) VALUES(?,'d1')")
      .bind(workspace)
      .run();
    // Fixture initialization outside the measured region.
    for (const [kind, rows] of [
      ["listing", source.inventory],
      ["review", source.reviews],
    ] as const) {
      for (let i = 0; i < rows.length; i += 40) {
        const data = rows.slice(i, i + 40).map((r) => ({
          page: r.id,
          listing: r.properties["Listing ID"].rich_text![0].plain_text,
          stage: r.properties.Stage?.select?.name,
          seen: r.properties["First seen"]?.date?.start ?? null,
          request: r.properties.Request?.title?.[0].plain_text,
          state: r.properties.State?.select?.name,
          payload: JSON.stringify(r),
        }));
        await db
          .prepare(
            kind === "listing"
              ? `INSERT INTO catalog_listings SELECT ?,value->>'listing',value->>'page',value->>'page',1,value->>'stage',value->>'seen',value->>'payload' FROM json_each(?)`
              : `INSERT INTO catalog_reviews SELECT ?,value->>'request',value->>'page',value->>'listing',1,NULL,value->>'state',value->>'payload' FROM json_each(?)`,
          )
          .bind(workspace, JSON.stringify(data))
          .run();
      }
    }
    await db
      .prepare(
        "INSERT INTO catalog_events(workspace,epoch,actor,replay,command,page,version,home,ingested,snapshot) SELECT workspace,1,'seed',page,'seed',page,1,home,?,payload FROM catalog_listings WHERE workspace=?",
      )
      .bind(now, workspace)
      .run();
    const c = { workspace, db, epoch: 1 };
    const config = { START: "2020-01-01", CHAT: "-4" } as Env;
    const series: Record<string, ReturnType<typeof meter>["usage"]> = {};
    async function run(label: string, pending: string[] = [], time = now) {
      const { measured, usage } = meter();
      const result = await scanWindow(
        { ...c, db: measured },
        { ...config, DB: measured },
        time,
      );
      await result.finish?.(pending);
      series[label] = usage;
      return result.data;
    }
    const keys = (data: Awaited<ReturnType<typeof run>>) =>
      data.rows
        .filter(
          (r) => alertFor(r, now - 7 * 86400000) && !data.evidence.held(r),
        )
        .map((r) => r.id);
    const full = await run("audit");
    expect(full.rows).toHaveLength(size);
    expect((await run("idle")).rows).toHaveLength(0);
    expect(series.idle.written).toBe(0);
    const burst = source.inventory.slice(0, 8);
    for (const row of burst) {
      row.properties.Rent.number = 1000;
      await persist(
        c,
        { expected: 1, actor: "seed", replay: "edit" + row.id, row },
        false,
        "d1",
      );
    }
    const pending = burst.map((r) => r.id);
    const delta = await run("burst", pending);
    expect(delta.rows).toHaveLength(8);
    expect(keys(delta)).toEqual(
      keys(full).filter((id) => pending.includes(id)),
    );
    expect(keys(await run("backlog"))).toEqual(keys(delta));
    await db
      .prepare("UPDATE catalog_cursor SET detail='invalid' WHERE workspace=?")
      .bind(workspace)
      .run();
    expect(keys(await run("recovery"))).toEqual(keys(full));
    expect((await run("hourly", [], now + 3600000)).rows).toHaveLength(size);
    // Cross-epoch restores must discard progress, even with no later events.
    await db
      .prepare("UPDATE catalog_control SET epoch=2 WHERE workspace=?")
      .bind(workspace)
      .run();
    c.epoch = 2;
    const time = now + 3600001;
    expect((await run("epoch", [], time)).rows).toHaveLength(size);
    expect((await run("restarted", [], time)).rows).toHaveLength(0);
    Object.assign(config, {
      PROMISING: "on",
      PROMISING_CAP: "1",
      PROMISING_ZONE: "UTC",
      AVAILABILITY: "on",
      WATCH_WORKSPACE: workspace,
      WATCH_RECONCILED: "yes",
      CHAT: "channel" + size,
      RATING_PROPERTY: "Owner",
    });
    const scored = (data: typeof full, at: number) => {
      const active = data.rows.filter(
        (r) => r.properties.Stage.select?.name !== "History",
      );
      return promising(
        rank(active, defaultPolicy, at, "Owner", data.evidence.reviews),
        defaultPolicy,
        at,
        at - 7 * 86400000,
        trial(1, 1),
        true,
      )
        .filter((d) => d.status === "eligible")
        .map((d) => [d.x.id, d.x.score, d.x.learned]);
    };
    const baseline = await run("channels", [], time);
    const candidates = await run("ranked", [], time + 1);
    expect(candidates.rows.length).toBeLessThan(size);
    expect(scored(candidates, time + 1)).toEqual(scored(baseline, time + 1));
    expect(scored(candidates, time + 1).length).toBeGreaterThan(0);
    // Regular leads also teach the ranker. Include an older owner rating.
    for (const i of [8, 9, 10, 13]) {
      const row = source.inventory[i];
      row.properties.Owner = { number: i < 10 ? 5 : 1 };
      row.properties.Rent.number = i < 10 ? 700 : 1500;
      await persist(
        c,
        { expected: 1, actor: "seed", replay: "rated" + row.id, row },
        false,
        "d1",
      );
    }
    await run("feedbackChange", [], time + 2);
    const learned = await run("feedback", [], time + 3);
    expect(learned.rows.filter((r) => r.properties.Owner)).toHaveLength(4);
    expect(scored(learned, time + 3)).toEqual(
      scored(await catalogSnapshot(c, time + 3), time + 3),
    );
    const fading = source.inventory[11];
    const fact = fading.properties["Housing facts"].rich_text![0];
    fact.plain_text = JSON.stringify({
      ...JSON.parse(fact.plain_text),
      observed: new Date(time - 30 * 86400000 + 10).toISOString(),
    });
    await persist(
      c,
      { expected: 1, actor: "seed", replay: "expiring", row: fading },
      false,
      "d1",
    );
    const fresh = await run("fresh", [], time + 4);
    const expired = await run("expired", [], time + 11);
    expect(scored(fresh, time + 4)).toHaveLength(
      scored(expired, time + 11).length + 1,
    );
    expect(scored(expired, time + 11)).toEqual(
      scored(await catalogSnapshot(c, time + 11), time + 11),
    );
    // Day quota exhaustion and the next local midnight before hourly audit.
    await db
      .prepare(
        "INSERT INTO promising_alerts(listing,page,state,created,room,day) VALUES(?,?,'review',?,?,?)",
      )
      .bind(
        "demo:" + size,
        "channel" + size,
        time,
        config.CHAT,
        quotaDay(time, "UTC"),
      )
      .run();
    await run("quotaChange", [], time + 12);
    expect((await run("quota", [], time + 13)).rows).toHaveLength(0);
    expect(series.quota.read).toBeLessThan(25);
    expect((await run("newDay", [], time + 240000)).rows).toHaveLength(size);
    const watched = source.inventory[5];
    const watch = {
      watch: "one",
      provider: watched.properties["Listing ID"].rich_text![0].plain_text,
      home: watched.id,
      url: watched.properties.URL.url!,
      proof: "primary",
      building: "Demo",
      unit: "3A",
      observed: time - 1,
      status: "unavailable",
    } as const;
    await observeOpening(c, watch, "seed", time);
    await observeOpening(
      c,
      { ...watch, status: "available", observed: time },
      "observe",
      time,
    );
    const idle = await catalogSnapshot(c, time, []);
    const { measured, usage } = meter();
    expect(
      (
        await openings(
          {
            ...config,
            AVAILABILITY: "dry",
            DB: measured,
            catalog: { ...c, db: measured, read: async () => idle },
          },
          time,
        )
      ).eligible,
    ).toBe(1);
    series.watch = usage;
    expect(usage.read).toBeLessThan(80);

    // Exercise the scheduled entry with both optional flags, a watch,
    // a one-card quota, and historical regular deliveries. Do not send
    // to providers. Count the calls including reconciliation and metrics.
    vi.spyOn(Date, "now").mockReturnValue(time + 240000);
    const network = vi.fn<(url: string) => Promise<Response>>(async (url) => {
      if (!url.startsWith("https://api.telegram.org/"))
        throw Error("Unexpected provider");
      if (url.endsWith("/getChatMemberCount"))
        return Response.json({ ok: true, result: 2 });
      if (url.endsWith("/getChat"))
        return Response.json({ ok: true, result: { id: -4, type: "group" } });
      if (url.endsWith("/sendMessage"))
        return Response.json({ ok: true, result: { message_id: 1 } });
      throw Error("Unexpected call");
    });
    vi.stubGlobal("fetch", network);
    const historical = keys(await catalogSnapshot(c, time + 240000));
    await db
      .prepare(
        `INSERT INTO alerts(listing,page,state,created)
 SELECT listing,page,'sent',? FROM catalog_listings WHERE workspace=? AND page IN(SELECT value FROM json_each(?))`,
      )
      .bind(time, workspace, JSON.stringify(historical))
      .run();
    const scheduled = async (label: string) => {
      const { measured, usage } = meter();
      await worker.scheduled(
        { scheduledTime: Date.now() } as ScheduledController,
        {
          ...config,
          DB: measured,
          CHAT: "-4",
          TOKEN: "test",
          GROUP_SIZE: "2",
          VERIFICATION_SOURCE: "queue",
          PROMISING_FLOOR: "1",
          CATALOG_SELECTION: { workspace, mode: "d1", epoch: c.epoch },
        },
      );
      series[label] = usage;
    };
    await scheduled("joint");
    await scheduled("jointQuota");
    await scheduled("jointIdle");
    expect(
      network.mock.calls.filter(([url]) => url.endsWith("/sendMessage")),
    ).toHaveLength(1);
    expect(series.joint.calls).toBeLessThan(50);
    expect(series.jointIdle.calls).toBeLessThan(40);
    expect(series.jointIdle.read).toBeLessThan(230);
    expect(
      await db
        .prepare("SELECT listing FROM promising_alerts WHERE room='-4'")
        .first("listing"),
    ).toBe(
      scored(await catalogSnapshot(c, time + 240000), time + 240000)[0][0],
    );

    // Reassigning an existing page can release a suppression on the
    // previous home. Re-evaluate the entire alias set at the same time.
    const at = time + 240000;
    const row = source.inventory[30];
    const audit = async (label: string) => {
      const rebuilt = await run(label, [], at);
      expect(rebuilt.rows).toHaveLength(size);
      expect(keys(rebuilt)).toEqual(keys(await catalogSnapshot(c, at)));
      expect((await run(label + "Idle", [], at)).rows.length).toBeLessThan(
        size,
      );
    };
    // Restore the benchmark policy after the production entry point.
    await run("policy", [], at);
    await persist(
      c,
      {
        row,
        home: source.inventory[31].id,
        actor: "seed",
        expected: 1,
        replay: "alias",
      },
      false,
      "d1",
    );
    await audit("alias");
    await persist(
      c,
      {
        row,
        actor: "seed",
        expected: 2,
        replay: "aliasEdit",
        home: source.inventory[31].id,
      },
      false,
      "d1",
    );
    await db
      .prepare(
        "UPDATE catalog_events SET seq=seq+1 WHERE workspace=? AND replay='aliasEdit'",
      )
      .bind(workspace)
      .run();
    await audit("gap");
    // A 65-event burst cannot be accepted as a partial page of 64.
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<65)
 INSERT INTO catalog_events(workspace,epoch,actor,replay,command,page,version,home,ingested,snapshot)
 SELECT workspace,2,'seed','burst'||i,'seed',page,version+i,home,?,payload FROM catalog_listings CROSS JOIN n WHERE workspace=? AND page=?`,
      )
      .bind(at, workspace, row.id)
      .run();
    await db
      .prepare(
        "UPDATE catalog_listings SET version=version+65 WHERE workspace=? AND page=?",
      )
      .bind(workspace, row.id)
      .run();
    await audit("overflow");
    // Force a new audit with 2,001 listings. Reject the capture before
    // decoding even the first page, preserving the last good cursor.
    const position = () =>
      db
        .prepare("SELECT position FROM catalog_cursor WHERE workspace=?")
        .bind(workspace)
        .first("position");
    const before = await position();
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
 INSERT INTO catalog_listings SELECT ?,'extra:'||i,'extra'||i,'extra'||i,1,'New',NULL,'{}' FROM n`,
      )
      .bind(2001 - size, workspace)
      .run();
    await expect(run("truncated", [], at + 3600000)).rejects.toThrow(
      "Incomplete catalog",
    );
    expect(await position()).toBe(before);
    console.info("Delta measurements", JSON.stringify({ size, series }));
    expect(series.idle.read).toBeLessThan(20);
    expect(series.burst.read).toBeLessThan(160);
  },
  30000,
);
