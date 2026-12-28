import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import {
  backup,
  commitOperations,
  prepareOperations,
  unpack,
  schema,
  latest,
  type Snapshot,
} from "../src/operations.ts";
import journal from "../migrations/0005_rental_journal.sql?raw";
import backups from "../migrations/0006_rental_backups.sql?raw";
const db = (env as { DB: D1Database }).DB;
const workspace = "e".repeat(32),
  Observed = "2026-03-01T10:01:00.000Z";
const row = {
  Kind: "Home" as const,
  Event: "H/demo:1/" + Observed,
  Subject: "demo:1",
  Detail: '{"rent":1200}',
  Basis: "Live" as const,
  Observed,
};
const pending = {
  request: "batch:" + "f".repeat(32),
  listing: "demo:1",
  result: "",
  state: "Working",
  attempts: 1,
  requested: Observed,
};
const initial: Snapshot = { workspace, rows: [row], queue: [pending] };
test("D1 migration, immutable restore, drift and replay", async () => {
  expect(schema).toEqual(
    (journal + backups)
      .split(";")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean),
  );
  await prepareOperations(db);
  await prepareOperations(db);
  const b = await backup(initial);
  expect(await commitOperations(db, workspace, b, true)).toMatchObject({
    revision: 1,
    added: 1,
  });
  expect(await commitOperations(db, workspace, b, true)).toMatchObject({
    revision: 1,
    added: 0,
  });
  await expect(unpack("a".repeat(32), b)).rejects.toThrow(/Invalid/);
  await expect(
    unpack(workspace, { ...b, payload: b.payload.replace("1200", "1500") }),
  ).rejects.toThrow(/Invalid/);
  const done = { ...pending, state: "Done", result: "confirmed" };
  const next = await backup({ ...initial, queue: [done] });
  expect(await commitOperations(db, workspace, next)).toMatchObject({
    revision: 2,
    added: 0,
  });
  for (const stale of [
    b,
    await backup({ ...initial, queue: [] }),
    await backup({ ...initial, rows: [], queue: [done] }),
    await backup({
      ...initial,
      rows: [{ ...row, Detail: '{"rent":1000}' }],
      queue: [done],
    }),
  ]) {
    await expect(commitOperations(db, workspace, stale)).rejects.toThrow(
      /Invalid/,
    );
  }
  await expect(commitOperations(db, workspace, b, true)).rejects.toThrow(
    /Invalid/,
  );
  await expect(
    backup({ ...initial, queue: [pending, pending] }),
  ).rejects.toThrow(/Invalid/);
  expect((await latest(db, workspace))?.digest).toBe(next.digest);
  await db
    .prepare("DELETE FROM rental_journal WHERE workspace=?")
    .bind(workspace)
    .run();
  await expect(commitOperations(db, workspace, next)).rejects.toThrow(
    /Invalid/,
  );
});
