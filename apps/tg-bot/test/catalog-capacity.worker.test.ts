import { env } from "cloudflare:workers";
import { expect, vi, test } from "vitest";
import { defaultPolicy } from "@rentswoop/housing";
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
