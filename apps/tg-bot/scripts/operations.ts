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
import { requireValid } from "../lib/journal.ts";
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
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 8 * 1024 * 1024);
    const data = JSON.parse(raw);
    if (mode === "export") {
      requireValid(
        !workspace &&
          !process.stdout.isTTY &&
          data.journalComplete === true &&
          data.queueComplete === true,
      );
      console.log(JSON.stringify(await backup(data as Snapshot)));
    } else {
      requireValid(mode === "restore" && workspace);
      console.log(JSON.stringify(await drill(workspace, data)));
    }
  } catch {
    console.error("Private operational backup or restore failed.");
    process.exitCode = 1;
  }
}
