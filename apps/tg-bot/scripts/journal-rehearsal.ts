import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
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
if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    requireValid(args.length === 0 && !process.stdin.isTTY);
    const input = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(input) <= 16 * 1024 * 1024);
    console.log(JSON.stringify(await rehearse(JSON.parse(input).rows)));
  } catch {
    console.error(
      "Local journal rehearsal failed. Verify the private export and local runtime.",
    );
    process.exitCode = 1;
  }
}
