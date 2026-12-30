import {
  manifest,
  split,
  combine,
  selectParts,
  maxBytes,
} from "./checkpoint-parts.ts";
import {
  ordered,
  requireValid,
  listing,
  sameEntry,
  type Entry,
  type Decision,
} from "../lib/journal.ts";
import { journalStore } from "../scripts/journal-store.ts";
import { isReviewState } from "@rentswoop/housing/review";

export type Work = {
  request: string;
  listing: string;
  state: string;
  result: string;
  attempts: number;
  requested: string;
};
export type Snapshot = { workspace: string; rows: Entry[]; queue: Work[] };
export type Backup = { payload: string; digest: string; chunked?: true };
const active = (s: string) => s === "Queued" || s === "Working";
function normalize(input: Snapshot) {
  const { workspace, queue } = input;
  requireValid(/^[a-f0-9]{32}$/.test(workspace) && Array.isArray(queue));
  const rows = ordered(input.rows);
  requireValid(rows.length === input.rows.length);
  const totals = new Map<string, number>(),
    identities = new Map<string, string>();
  for (const row of rows)
    if (row.Kind === "Mail") {
      const d: Decision = JSON.parse(row.Detail);
      if (d.expectedCards !== undefined) {
        const n = totals.get(row.Subject);
        requireValid(n === undefined || n === d.expectedCards);
        totals.set(row.Subject, d.expectedCards);
      }
      const k = row.Subject + "/" + d.position;
      if (identities.has(k)) requireValid(identities.get(k) === d.id);
      if (d.id) identities.set(k, d.id);
    }
  for (const row of rows)
    if (row.Kind === "Mail") {
      const d: Decision = JSON.parse(row.Detail);
      requireValid(d.position < (totals.get(row.Subject) ?? 100));
    }
  const seen = new Set<string>();
  const work = queue
    .map(({ request, listing: id, state, result, attempts, requested }) => {
      requireValid(
        typeof request === "string" &&
          /^[a-zA-Z0-9]{1,48}:[a-f0-9]{32}$/.test(request) &&
          !seen.has(request) &&
          listing(id),
      );
      requireValid(
        typeof result === "string" &&
          result.length <= 16000 &&
          (active(state)
            ? !result.trim()
            : isReviewState(state) && result.trim()) &&
          Number.isInteger(attempts) &&
          attempts >= 0 &&
          typeof requested === "string" &&
          Number.isFinite(Date.parse(requested)),
      );
      seen.add(request);
      return { request, listing: id, state, result, attempts, requested };
    })
    .sort((a, b) => (a.request < b.request ? -1 : 1));
  return { version: 1, workspace, rows, queue: work };
}
export async function backup(
  snapshot: Snapshot,
  chunked = false,
): Promise<Backup> {
  const payload = JSON.stringify(normalize(snapshot)),
    bytes = new TextEncoder().encode(payload);
  requireValid(bytes.length < (chunked ? maxBytes : 1750000));
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
  return chunked ? { digest, payload, chunked: true } : { digest, payload };
}
export async function unpack(workspace: string, b: Backup): Promise<Snapshot> {
  const data = JSON.parse(b.payload);
  const checked = await backup(data, b.chunked);
  requireValid(
    data.workspace === workspace &&
      checked.digest === b.digest &&
      checked.payload === b.payload,
  );
  return data;
}
export async function latest(db: D1Database, workspace: string) {
  const b = await db
    .prepare(
      "SELECT revision,digest,payload FROM rental_backups WHERE workspace=? ORDER BY revision DESC LIMIT 1",
    )
    .bind(workspace)
    .first<Backup & { revision: number }>();
  if (!b) return null;
  const m = manifest(b.payload);
  if (!m) return b;
  const parts = await db
    .prepare(selectParts)
    .bind(workspace, JSON.stringify(m.parts))
    .all<{ digest: string; part: ArrayBuffer }>();
  requireValid(parts.success);
  return {
    ...b,
    payload: await combine(m, parts.results),
    chunked: true as const,
  };
}
export async function prepareOperations(db: D1Database) {
  await db.batch(schema.map((sql) => db.prepare(sql)));
}
export function extendsSnapshot(old: Snapshot, next: Snapshot) {
  const rows = new Map(next.rows.map((r) => [r.Event, r]));
  requireValid(old.rows.every((r) => sameEntry(r, rows.get(r.Event))));
  const work = new Map(next.queue.map((r) => [r.request, r]));
  for (const prior of old.queue) {
    const row = work.get(prior.request);
    requireValid(
      row &&
        row.listing === prior.listing &&
        row.requested === prior.requested &&
        row.attempts >= prior.attempts,
    );
    if (!active(prior.state))
      requireValid(row.state === prior.state && row.result === prior.result);
  }
}
// Atomic insert and checkpoint. A racing writer loses the unique revision and
// rolls back the entire batch. Never enqueue historical work during restore.
export async function commitOperations(
  db: D1Database,
  workspace: string,
  b: Backup,
  restore = false,
  expectedRevision?: number,
  grant?: { client: string; mode: string },
) {
  const next = await unpack(workspace, b),
    previous = await latest(db, workspace);
  if (expectedRevision !== undefined)
    requireValid(previous?.revision === expectedRevision);
  const store = journalStore(db, workspace);
  const before = await store.read();
  requireValid(before.complete);
  if (previous) {
    const old = await unpack(workspace, previous);
    requireValid(!restore || previous.digest === b.digest);
    extendsSnapshot(old, next);
    requireValid(before.rows.length === old.rows.length);
  }
  extendsSnapshot({ workspace, rows: before.rows, queue: [] }, next);
  const seen = new Set(before.rows.map((r) => r.Event));
  const missing = next.rows.filter((r) => !seen.has(r.Event));
  const changed = previous?.digest !== b.digest;
  const revision = (previous?.revision ?? 0) + Number(changed);
  if (changed) {
    const blocks = b.chunked ? await split(b.payload) : undefined;
    const statements = [
      db
        .prepare(
          // A rotated grant must abort the whole journal batch, including in-flight writes.
          "INSERT INTO rental_backups(workspace,revision,created,digest,payload) VALUES(?,?,?,?," +
            (grant
              ? "CASE WHEN EXISTS (SELECT 1 FROM rental_access WHERE workspace=? AND client=? AND mode=? AND expires>unixepoch('subsec')*1000) THEN ? END"
              : "?") +
            ")",
        )
        .bind(
          workspace,
          revision,
          Date.now(),
          b.digest,
          ...(grant ? [workspace, grant.client, grant.mode] : []),
          blocks?.payload ?? b.payload,
        ),
    ];
    if (blocks)
      for (const [digest, part] of blocks.unique)
        statements.push(
          db
            .prepare(
              "INSERT INTO rental_backup_parts(workspace,digest,part) VALUES(?,?,?) ON CONFLICT(workspace,digest) DO UPDATE SET part=NULL WHERE part<>excluded.part",
            )
            .bind(workspace, digest, part.buffer),
        );
    const batchSize = blocks ? 40 : Math.max(1, missing.length);
    for (let i = 0; i < missing.length; i += batchSize)
      statements.push(
        db
          .prepare(
            `INSERT INTO rental_journal(workspace,event,kind,subject,observed,basis,detail)
 SELECT ?,json_extract(value,'$.Event'),json_extract(value,'$.Kind'),json_extract(value,'$.Subject'),json_extract(value,'$.Observed'),json_extract(value,'$.Basis'),json_extract(value,'$.Detail') FROM json_each(?)`,
          )
          .bind(workspace, JSON.stringify(missing.slice(i, i + batchSize))),
      );
    const results = await db.batch(statements);
    requireValid(results.every((r) => r.success));
  }
  const after = await store.read(),
    saved = await latest(db, workspace);
  requireValid(
    after.complete &&
      saved &&
      saved.revision === revision &&
      saved.digest === b.digest &&
      saved.payload === b.payload &&
      after.rows.length === next.rows.length,
  );
  extendsSnapshot(next, { ...next, rows: after.rows });
  return {
    revision,
    added: missing.length,
    events: after.rows.length,
    requests: next.queue.length,
    digest: b.digest,
  };
}
export const schema = [
  "CREATE TABLE IF NOT EXISTS rental_journal ( workspace TEXT NOT NULL, event TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('Mail','Home')), subject TEXT NOT NULL, observed TEXT NOT NULL, basis TEXT NOT NULL CHECK (basis IN ('Live','Baseline','Review')), detail TEXT NOT NULL CHECK (json_valid(detail)), PRIMARY KEY (workspace, event) )",
  "CREATE INDEX IF NOT EXISTS rental_journal_history ON rental_journal (workspace, kind, subject, observed)",
  "CREATE TABLE IF NOT EXISTS rental_backups ( workspace TEXT NOT NULL, revision INTEGER NOT NULL, created INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(workspace,revision) )",
];
