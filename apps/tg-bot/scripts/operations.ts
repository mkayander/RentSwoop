import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { getPlatformProxy } from "wrangler";
import {
  backup,
  commitOperations,
  prepareOperations,
  type Backup,
  type Snapshot,
} from "../src/operations.ts";
import { parseRow, requireValid, stamp } from "../lib/journal.ts";
// Match the exact representation persisted by operations-sync. Only use
// this for connector exports, never rewrite an existing D1 backup.
export function notionSnapshot(input: Snapshot): Snapshot {
  return {
    workspace: input.workspace,
    rows: input.rows.map((row) => {
      const { Event, Kind, Basis, Observed, Subject, Detail } = parseRow(row);
      return { Event, Kind, Basis, Observed, Subject, Detail };
    }),
    queue: input.queue.map((q) => ({
      ...q,
      requested: new Date(
        Math.floor(stamp(q.requested) / 60000) * 60000,
      ).toISOString(),
    })),
  };
}
async function drill(workspace: string, input: Backup) {
  const runtime = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.json", import.meta.url)),
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  try {
    const db = runtime.env.DB;
    await prepareOperations(db);
    if (input.chunked)
      await db
        .prepare(
          readFileSync(
            new URL("../migrations/0011_checkpoint_parts.sql", import.meta.url),
            "utf8",
          ),
        )
        .run();
    const first = await commitOperations(db, workspace, input, true);
    const replay = await commitOperations(db, workspace, input, true);
    requireValid(!replay.added && first.revision === replay.revision);
    return {
      local: true,
      events: first.events,
      requests: first.requests,
      replay: replay.added,
    };
  } finally {
    await runtime.dispose();
  }
}
if (import.meta.main) {
  try {
    const [mode, workspace, ...extra] = process.argv.slice(2);
    requireValid(!extra.length && !process.stdin.isTTY);
    // Pipes can pause between chunks. Never parse an incomplete receipt.
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      requireValid(bytes <= 8 * 1024 * 1024);
      chunks.push(chunk);
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
    const data = JSON.parse(raw);
    if (mode === "export" || mode === "export-notion") {
      requireValid(
        !workspace &&
          !process.stdout.isTTY &&
          data.journalComplete === true &&
          data.queueComplete === true,
      );
      console.log(
        JSON.stringify(
          await backup(
            mode === "export-notion"
              ? notionSnapshot(data)
              : (data as Snapshot),
          ),
        ),
      );
    } else {
      requireValid(mode === "restore" && workspace);
      console.log(JSON.stringify(await drill(workspace, data)));
    }
  } catch {
    console.error("Private operational backup or restore failed.");
    process.exitCode = 1;
  }
}
