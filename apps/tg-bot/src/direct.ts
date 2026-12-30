import { bounded, TooLarge } from "./bounded.ts";
import {
  ordered,
  requireValid,
  stamp,
  type Decision,
  type Entry,
} from "../lib/journal.ts";
import { backup, commitOperations, latest, unpack } from "./operations.ts";
import type { Env } from "./transport.ts";

export const journalPath = "/api/rental/v1";
const algorithm = { name: "ECDSA", namedCurve: "P-256" };
function decode(input: string) {
  requireValid(/^[A-Za-z0-9_-]+$/.test(input));
  return Uint8Array.from(
    atob(input.replaceAll("-", "+").replaceAll("_", "/")),
    (x) => x.charCodeAt(0),
  );
}
async function key(client: string) {
  requireValid(client.length === 87);
  return crypto.subtle.importKey("raw", decode(client), algorithm, false, [
    "verify",
  ]);
}
export type Access = { client: string; mode: "probe" | "merge" | "direct" };
export async function provision(
  db: D1Database,
  workspace: string,
  access: Access | null,
  now: number,
) {
  if (!access) {
    if (
      await db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE name='rental_access' AND type='table'",
        )
        .first()
    )
      await db
        .prepare("DELETE FROM rental_access WHERE workspace=?")
        .bind(workspace)
        .run();
    return;
  }
  await key(access.client);
  await db.batch(accessSchema.map((sql) => db.prepare(sql)));
  await db.batch([
    db.prepare("DELETE FROM rental_nonces WHERE expires<?").bind(now),
    db
      .prepare(
        "INSERT INTO rental_access(workspace,client,mode,expires) VALUES (?,?,?,?) ON CONFLICT(workspace) DO UPDATE SET client=excluded.client,mode=excluded.mode,expires=excluded.expires WHERE rental_access.expires<=excluded.expires",
      )
      .bind(workspace, access.client, access.mode, now + 15 * 60000),
  ]);
}
const headers = { "Cache-Control": "no-store" };
const fail = (status: number) => new Response(null, { status, headers });
const json = (value: unknown) => Response.json(value, { headers });
const encoder = new TextEncoder();
type Command = {
  action: "status" | "read" | "append";
  revision?: number;
  offset?: number;
  subject?: string;
  rows?: Entry[];
};
const plain = (r: Entry) => {
  const { Event, Kind, Basis, Observed, Subject, Detail } = r;
  return { Event, Kind, Basis, Observed, Subject, Detail };
};
export function mergeRows(current: Entry[], incoming: Entry[], now: number) {
  const rows = ordered(current),
    keys = new Set(rows.map((r) => r.Event));
  const proposed = ordered(incoming);
  requireValid(proposed.length === incoming.length);
  // Check exact event collisions before semantic deduplication.
  ordered([...rows, ...proposed]);
  for (const r of proposed) {
    if (keys.has(r.Event)) continue;
    requireValid(r.Basis !== "Baseline" && stamp(r.Observed) <= now + 60000);
    const prior = rows.filter(
      (x) => x.Kind === r.Kind && x.Subject === r.Subject,
    );
    if (r.Kind === "Mail") {
      const d: Decision = JSON.parse(r.Detail);
      const older = prior.findLast(
        (x) => JSON.parse(x.Detail).position === d.position,
      );
      if (older) {
        const old: Decision = JSON.parse(older.Detail);
        requireValid(
          (!old.id || old.id === d.id) &&
            (!old.unit || old.unit === d.unit) &&
            (!old.expectedCards || old.expectedCards === d.expectedCards),
        );
        if (
          older.Detail === r.Detail ||
          (old.outcome === "imported" &&
            d.outcome === "duplicate" &&
            d.reason === "repeat")
        )
          continue;
        requireValid(
          older.Observed < r.Observed &&
            !["imported", "duplicate", "rejected"].includes(old.outcome),
        );
      }
    } else {
      const last = prior.at(-1);
      if (
        last?.Detail === r.Detail &&
        (last.Observed.slice(0, 10) === r.Observed.slice(0, 10) ||
          JSON.parse(r.Detail).check !== "Verified")
      )
        continue;
      requireValid(!last || last.Observed < r.Observed);
    }
    rows.push(plain(r));
  }
  return ordered(rows);
}
async function run(
  db: D1Database,
  workspace: string,
  access: Access,
  cmd: Command,
  now: number,
  chunked: boolean,
  trial: boolean,
) {
  const prior = await latest(db, workspace);
  requireValid(prior);
  const snapshot = await unpack(workspace, prior);
  const receipt = {
    mode: access.mode,
    revision: prior.revision,
    digest: prior.digest,
    events: snapshot.rows.length,
  };
  if (cmd.action === "status") return json(receipt);
  if (access.mode === "probe") return fail(403);
  if (cmd.revision !== prior.revision) return fail(409);
  if (cmd.action === "read") {
    const offset = cmd.offset ?? 0;
    requireValid(
      Number.isSafeInteger(offset) &&
        offset >= 0 &&
        (!cmd.subject || typeof cmd.subject === "string"),
    );
    const list = snapshot.rows.filter(
      (r) => !cmd.subject || r.Subject === cmd.subject,
    );
    return json({
      ...receipt,
      rows: list.slice(offset, offset + 50),
      next: offset + 50 < list.length ? offset + 50 : null,
    });
  }
  requireValid(
    cmd.action === "append" &&
      Array.isArray(cmd.rows) &&
      cmd.rows.length > 0 &&
      cmd.rows.length <= 25,
  );
  if (trial) {
    const [candidate] = cmd.rows;
    const saved = snapshot.rows.find((r) => r.Event === candidate?.Event);
    if (
      cmd.rows.length !== 1 ||
      !candidate ||
      Object.keys(candidate).length !== 6 ||
      saved?.Basis !== "Live" ||
      JSON.stringify(plain(candidate)) !== JSON.stringify(plain(saved))
    )
      return fail(403);
    return json({ ...receipt, added: 0 });
  }
  const rows = mergeRows(snapshot.rows, cmd.rows, now);
  const result = await commitOperations(
    db,
    workspace,
    await backup({ ...snapshot, rows }, chunked),
    false,
    prior.revision,
    access,
  );
  return json({ ...result, mode: access.mode });
}
export async function direct(req: Request, e: Env, now = Date.now()) {
  const workspace = e.NOTION_SOURCE.replaceAll("-", "").toLowerCase();
  const url = new URL(req.url);
  if (
    req.method !== "POST" ||
    url.pathname !== journalPath ||
    url.search ||
    url.protocol !== "https:" ||
    !e.ATLAS_ORIGIN ||
    url.origin !== e.ATLAS_ORIGIN ||
    req.headers.get("content-type") !== "application/json"
  )
    return fail(404);
  const nonce = req.headers.get("x-rs-nonce") ?? "",
    time = req.headers.get("x-rs-time") ?? "",
    signature = req.headers.get("x-rs-signature") ?? "";
  if (
    !/^[a-f0-9]{32}$/.test(nonce) ||
    !/^\d{13}$/.test(time) ||
    Math.abs(+time - now) > 60000 ||
    signature.length !== 86
  )
    return fail(401);
  if (Number(req.headers.get("content-length")) > 65536) return fail(413);
  let trial = false;
  let access: Access | null, raw: string;
  try {
    raw = await bounded(req);
    access = await e.DB.prepare(
      "SELECT client,mode FROM rental_access WHERE workspace=? AND expires>?",
    )
      .bind(workspace, now)
      .first<Access>();
    requireValid(access && ["probe", "merge", "direct"].includes(access.mode));
    const message = [
      "RentSwoop/1",
      "POST",
      url.href,
      workspace,
      time,
      nonce,
      raw,
    ].join("\n");
    const verify = async (client: string) =>
      crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        await key(client),
        decode(signature),
        encoder.encode(message),
      );
    if (!(await verify(access.client))) {
      const pair = e.JOURNAL_TRIAL?.split(":");
      if (
        access.mode !== "direct" ||
        pair?.length !== 2 ||
        pair[0] !== access.client ||
        !pair[1] ||
        !(await verify(pair[1]))
      )
        return fail(401);
      trial = true;
    }
    const claim = await e.DB.prepare(
      "INSERT OR IGNORE INTO rental_nonces(workspace,nonce,expires) SELECT workspace,?,? FROM rental_access WHERE workspace=? AND client=? AND mode=? AND expires>?",
    )
      .bind(nonce, now + 125000, workspace, access.client, access.mode, now)
      .run();
    if (!claim.meta.changes) return fail(409);
  } catch (error) {
    return fail(error instanceof TooLarge ? 413 : 401);
  }
  try {
    return await run(
      e.DB,
      workspace,
      access,
      JSON.parse(raw),
      now,
      e.JOURNAL_CHECKPOINTS === "parts-v2",
      trial,
    );
  } catch {
    return fail(409);
  }
}
export const accessSchema = [
  "CREATE TABLE IF NOT EXISTS rental_access ( workspace TEXT PRIMARY KEY, client TEXT NOT NULL, mode TEXT NOT NULL, expires INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS rental_nonces ( workspace TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(workspace,nonce) )",
  "CREATE INDEX IF NOT EXISTS rental_nonce_expiry ON rental_nonces(expires)",
];
