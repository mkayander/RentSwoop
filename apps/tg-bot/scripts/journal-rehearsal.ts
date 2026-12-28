import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { journalStore } from "./journal-store.ts";
import { ordered, record, requireValid, type Entry } from "./rental-journal.ts";

export async function rehearse(input: Entry[]) {
  const rows = ordered(input);
  requireValid(rows.length === input.length);
  const runtime = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.json", import.meta.url)),
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  try {
    const db = runtime.env.DB;
    const sql = readFileSync(
      new URL("../migrations/0005_rental_journal.sql", import.meta.url),
      "utf8",
    )
      .replace(/^--.*$/gm, "")
      .replace(/\s+/g, " ")
      .replaceAll("; ", ";\n")
      .trim();
    await db.exec(sql);
    const first = await record(journalStore(db, "trial"), rows);
    await db.exec(sql);
    const replay = await record(journalStore(db, "trial"), rows);
    const other = await journalStore(db, "control").read();
    requireValid(
      replay.added === 0 && other.complete && other.rows.length === 0,
    );
    return { local: true, first, replay, isolated: true };
  } finally {
    await runtime.dispose();
  }
}
