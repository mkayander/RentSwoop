import {
  manifest,
  combine,
  selectParts,
  maxBytes,
} from "../src/checkpoint-parts.ts";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  constants,
  createReadStream,
  existsSync,
  linkSync,
  unlinkSync,
} from "node:fs";
import { requireValid, sameEntry, type Entry } from "../lib/journal.ts";
import {
  backup,
  unpack,
  extendsSnapshot,
  type Snapshot,
} from "../src/operations.ts";

const day = 86400000,
  free = 500000000;
async function checksum(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
function standalone(path: string) {
  for (const suffix of ["-wal", "-shm", "-journal"])
    requireValid(!existsSync(path + suffix));
}
function inspect(db: DatabaseSync) {
  const pages = db
    .prepare(
      "SELECT coalesce(s.tbl_name,d.name) AS owner, sum(d.pgsize) AS bytes,sum(CASE WHEN s.type='index' THEN d.pgsize ELSE 0 END) AS indexes FROM dbstat d LEFT JOIN sqlite_schema s ON s.name=d.name GROUP BY owner",
    )
    .all();
  const bytes = (pattern: RegExp) =>
    pages
      .filter((p) => pattern.test(String(p.owner)))
      .reduce((n, p) => n + Number(p.bytes), 0);
  const total = Number(
    db
      .prepare(
        "SELECT page_count*page_size AS n FROM pragma_page_count,pragma_page_size",
      )
      .get()?.n,
  );
  const snapshots = db
    .prepare(
      "SELECT revision,created,length(CAST(payload AS BLOB)) AS stored, json_extract(payload,'$.version') AS version, coalesce(json_extract(payload,'$.bytes'),length(CAST(payload AS BLOB))) AS size FROM rental_backups ORDER BY revision",
    )
    .all();
  requireValid(snapshots.length > 0);
  const first = snapshots[0],
    last = snapshots.at(-1)!;
  const days = (Number(last.created) - Number(first.created)) / day;
  const continuous =
    days > 0 &&
    snapshots.every(
      (s, i) =>
        i === 0 ||
        (Number(s.revision) === Number(snapshots[i - 1].revision) + 1 &&
          Number(s.created) >= Number(snapshots[i - 1].created)),
    );
  const latest = Number(last.size),
    payload = snapshots.reduce((n, s) => n + Number(s.size), 0);
  const cap = last.version === 2 ? maxBytes : 1750000;
  const partsBytes = bytes(/^rental_backup_parts$/);
  const stored = snapshots.reduce((n, s) => n + Number(s.stored), 0);
  const daily = continuous
    ? (stored - Number(first.stored) + partsBytes) / days
    : null;
  const increase = continuous ? (latest - Number(first.size)) / days : null;
  const horizon = (left: number, rate: number | null) =>
    left <= 0 ? 0 : rate && rate > 0 ? left / rate : null;
  const storageDays = horizon(free - total, daily),
    payloadDays = horizon(cap - latest, increase);
  const earliestKnownDays =
    [storageDays, payloadDays]
      .filter((x) => x !== null)
      .sort((a, b) => a - b)[0] ?? null;
  return {
    total,
    remaining: free - total,
    backupBytes: bytes(/^rental_backups$/),
    backupIndexes: Number(
      pages.find((p) => p.owner === "rental_backups")?.indexes,
    ),
    journalBytes: bytes(/^rental_journal$/),
    catalogBytes: bytes(/^catalog_/),
    deliveryBytes: bytes(
      /^(alerts$|votes$|verification_|availability_|promising_alerts$)/,
    ),
    reusableBytes: Number(
      db
        .prepare(
          "SELECT freelist_count*page_size AS n FROM pragma_freelist_count,pragma_page_size",
        )
        .get()?.n,
    ),
    otherBytes: bytes(
      /^(?!catalog_|rental_journal$|rental_backups$|rental_backup_parts$|alerts$|votes$|verification_|availability_|promising_alerts$)/,
    ),
    payload,
    partsBytes,
    stored,
    latest,
    count: snapshots.length,
    perDay: continuous ? (snapshots.length - 1) / days : null,
    daily,
    increase,
    storageDays,
    payloadDays,
    earliestKnownDays,
    accountRemaining: null,
    warning:
      latest >= cap * 0.8 ||
      total >= free * 0.8 ||
      (earliestKnownDays !== null && earliestKnownDays <= 30),
    oversized: latest >= cap,
  };
}
async function verify(db: DatabaseSync, previous = 0) {
  requireValid(
    db.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok" &&
      !db.prepare("PRAGMA foreign_key_check").get(),
  );
  requireValid(
    !db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND lower(tbl_name) IN ('rental_backups','rental_backup_parts')",
      )
      .get(),
  );
  let prior: Snapshot | undefined,
    revision = previous;
  for (const row of db
    .prepare("SELECT * FROM rental_backups ORDER BY revision")
    .iterate()) {
    const m = manifest(String(row.payload));
    const current = await unpack(String(row.workspace), {
      chunked: m ? true : undefined,
      digest: String(row.digest),
      payload: m
        ? await combine(
            m,
            db
              .prepare(selectParts)
              .all(String(row.workspace), JSON.stringify(m.parts)) as {
              digest: string;
              part: Uint8Array;
            }[],
          )
        : String(row.payload),
    });
    requireValid(Number(row.revision) === ++revision);
    if (prior) {
      requireValid(current.workspace === prior.workspace);
      extendsSnapshot(prior, current);
    }
    prior = current;
  }
  requireValid(prior);
  const events = new Map(prior.rows.map((r) => [r.Event, r]));
  for (const r of db
    .prepare(
      "SELECT workspace,event AS Event, kind AS Kind, subject AS Subject, observed AS Observed,basis AS Basis,detail AS Detail FROM rental_journal",
    )
    .iterate()) {
    requireValid(
      r.workspace === prior.workspace &&
        events.has(String(r.Event)) &&
        sameEntry(events.get(String(r.Event))!, r as unknown as Entry),
    );
    events.delete(String(r.Event));
  }
  requireValid(events.size === 0);
  return { revision, prior };
}
export async function portable(path: string, receipt: string) {
  standalone(path);
  requireValid((await checksum(path)) === receipt);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { prior, revision } = await verify(db);
    const row = db
      .prepare("SELECT digest,payload FROM rental_backups WHERE revision=?")
      .get(revision);
    const head = await backup(prior, !!manifest(String(row?.payload)));
    requireValid(
      head.digest === row?.digest && (await checksum(path)) === receipt,
    );
    standalone(path);
    return head;
  } finally {
    db.close();
  }
}
// The archived file is never opened writable. Publish only a new disposable copy.
export async function checkpoints(
  path: string,
  restore?: { target: string; receipt: string; keep?: number },
) {
  standalone(path);
  const db = new DatabaseSync(path, { readOnly: true });
  let inventory;
  try {
    requireValid(
      db
        .prepare("SELECT count(DISTINCT workspace) AS n FROM rental_backups")
        .get()?.n === 1,
    );
    inventory = inspect(db);
  } finally {
    db.close();
  }
  if (!restore) return inventory;
  const { target, receipt, keep } = restore;
  requireValid(
    !existsSync(target) &&
      (keep === undefined || (Number.isSafeInteger(keep) && keep >= 2)),
  );
  standalone(target);
  const tmp = target + "." + randomUUID();
  copyFileSync(path, tmp, constants.COPYFILE_EXCL);
  try {
    chmodSync(tmp, 0o600);
    requireValid((await checksum(tmp)) === receipt);
    const copy = new DatabaseSync(tmp);
    try {
      const { revision: head } = await verify(copy);
      if (keep !== undefined && head > keep) {
        // Only the backup table can change. Reject foreign keys that could cascade.
        requireValid(
          !copy
            .prepare(
              "SELECT 1 FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f WHERE s.type='table' AND lower(f.[table]) IN ('rental_backups','rental_backup_parts')",
            )
            .get(),
        );
        copy.exec("PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE");
        copy
          .prepare("DELETE FROM rental_backups WHERE revision<=?")
          .run(head - keep);
        requireValid(
          copy.prepare("SELECT count(*) AS n FROM rental_backups").get()?.n ===
            keep,
        );
        if (inventory.partsBytes)
          copy.exec(
            "DELETE FROM rental_backup_parts WHERE digest NOT IN (SELECT p.value FROM rental_backups b,json_each(b.payload,'$.parts') p WHERE json_extract(b.payload,'$.version')=2) AND workspace=(SELECT workspace FROM rental_backups LIMIT 1)",
          );
        requireValid((await verify(copy, head - keep)).revision === head);
        copy.exec("COMMIT");
      }
      requireValid(
        copy.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok",
      );
    } finally {
      copy.close();
    }
    standalone(tmp);
    standalone(path);
    requireValid((await checksum(path)) === receipt);
    standalone(target);
    linkSync(tmp, target);
    return inventory;
  } finally {
    unlinkSync(tmp);
  }
}
if (import.meta.main) {
  try {
    process.umask(0o077);
    const [mode, path, target, count, ...extra] = process.argv.slice(2);
    requireValid(path && !extra.length);
    if (mode === "inventory" && !target && !count)
      console.log(JSON.stringify(await checkpoints(path)));
    else if (mode === "portable" && target && !count) {
      const { readFileSync, writeFileSync } = await import("node:fs");
      const head = await portable(path, readFileSync(0, "utf8").trim());
      writeFileSync(target, JSON.stringify(head), { flag: "wx", mode: 0o600 });
    } else {
      requireValid(
        target &&
          ((mode === "restore" && !count) || (mode === "rehearse" && count)),
      );
      const { readFileSync } = await import("node:fs");
      await checkpoints(path, {
        target,
        receipt: readFileSync(0, "utf8").trim(),
        keep: count ? Number(count) : undefined,
      });
      console.log("Disposable copy verified.");
    }
  } catch {
    console.error("Checkpoint held. Verify the frozen archive and receipt.");
    process.exitCode = 1;
  }
}
