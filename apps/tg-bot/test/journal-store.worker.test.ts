import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { journalStore } from "../scripts/journal-store.ts";
import migration from "../migrations/0005_rental_journal.sql?raw";
const db = (env as { DB: D1Database }).DB;
test("isolated D1 journal survives pagination, restart, duplicate writes and a repeated migration", async () => {
  const sql = migration
    .replace(/^--.*$/gm, "")
    .replace(/\s+/g, " ")
    .replaceAll("; ", ";\n")
    .trim();
  await db.exec(sql);
  const store = journalStore(db, "alpha");
  const Observed = "2026-01-01T00:00:00.000Z";
  const rows = Array.from({ length: 105 }, (_, i) => ({
    Event: "H/demo:" + i + "/" + Observed,
    Kind: "Home" as const,
    Subject: "demo:" + i,
    Observed,
    Basis: "Live" as const,
    Detail: '{"rent":900}',
  }));
  await store.append(rows);
  await db.exec(sql);
  await store.append([{ ...rows[0], Detail: '{"rent":600}' }]);
  const check = await journalStore(db, "alpha").read();
  expect(check.complete).toBe(true);
  expect(check.rows).toHaveLength(105);
  expect(check.rows[0]).toEqual(rows[0]);
  expect((await journalStore(db, "beta").read()).rows).toEqual([]);
});
