import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { portable } from "./checkpoints.ts";
import { request as readWork } from "../src/operations-sync.ts";
import { integrity } from "./catalog-integrity.ts";
import { URL } from "node:url";
import {
  identity,
  type SourcePage,
  fingerprint,
  type JournalFence,
} from "../src/catalog.ts";
import { requireValid } from "../lib/journal.ts";
import { unpack, type Snapshot } from "../src/operations.ts";

type Freeze = {
  image: string;
  frozenAt: number;
  journal: JournalFence;
  catalog: {
    workspace: string;
    epoch: number;
    watermark: number;
    listings: number;
    reviews: number;
  };
  siteGeneration: number;
  policy: string;
  cursor: string | null;
};
type Current = {
  siteGeneration: number;
  policy: string;
  epoch: number;
  workspace: string;
};
const sha = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;

// Only the checked-in bootstrap runs, only in memory. Treat the archive as data.
// Require canonical core DDL, including uniqueness and partial-index predicates.
function checkSchema(db: DatabaseSync) {
  const expected = new DatabaseSync(":memory:");
  try {
    expected.exec(
      readFileSync(new URL("../schema.sql", import.meta.url), "utf8"),
    );
    const schema = (connection: DatabaseSync) =>
      connection
        .prepare(
          `SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND
           (tbl_name GLOB 'catalog_*' OR tbl_name GLOB 'verification_*'
           OR tbl_name IN ('alerts','promising_alerts','votes'))
           ORDER BY type,name`,
        )
        .all()
        .map((row) => String(row.sql).replace(/\s+/g, " "));
    const actual = schema(db),
      required = schema(expected);
    requireValid(
      actual.length === required.length &&
        required.every((sql, i) => sql === actual[i]),
    );
  } finally {
    expected.close();
  }
}

function checkCatalog(db: DatabaseSync, workspace: string, snapshot: Snapshot) {
  requireValid(
    db.prepare(integrity.schema).get()?.version === 1 &&
      db.prepare(integrity.drift).get(workspace, workspace, workspace)
        ?.drift === 0 &&
      db.prepare(integrity.active).get(workspace)?.n === 0 &&
      db.prepare(integrity.pending).get()?.n === 0,
  );
  requireValid(
    !db
      .prepare(
        `SELECT 1 FROM catalog_listings l LEFT JOIN catalog_listings a
      ON a.workspace=l.workspace AND a.page=l.home AND a.home=a.page
      WHERE l.workspace=? AND a.page IS NULL LIMIT 1`,
      )
      .get(workspace),
  );
  const pages = new Map<string, string>();
  for (const row of db
    .prepare("SELECT * FROM catalog_listings WHERE workspace=?")
    .iterate(workspace)) {
    const source = JSON.parse(String(row.payload)) as SourcePage;
    const { page, listing } = identity(source, false);
    requireValid(
      page === row.page &&
        listing === row.listing &&
        row.stage === (source.properties.Stage?.select?.name ?? "") &&
        row.first_seen ===
          (source.properties["First seen"]?.date?.start ?? null),
    );
    pages.set(page, listing);
  }
  for (const row of db.prepare("SELECT DISTINCT page FROM votes").iterate())
    requireValid(pages.has(String(row.page)));
  const claims = new Map(snapshot.queue.map((q) => [q.request, q]));
  const matched = new Set<string>();
  for (const row of db
    .prepare("SELECT * FROM catalog_reviews WHERE workspace=?")
    .iterate(workspace)) {
    const source = JSON.parse(String(row.payload)) as SourcePage;
    const { page, listing, request, state, target } = identity(source, true);
    const work = readWork(source);
    const claim = claims.get(work.request);
    requireValid(
      page === row.page &&
        !pages.has(page) &&
        claim?.state === work.state &&
        claim.listing === work.listing &&
        claim.result === work.result &&
        claim.requested === work.requested &&
        claim.attempts === work.attempts &&
        listing === row.listing &&
        request === row.request &&
        state === row.state &&
        !!target &&
        pages.get(target) === listing,
    );
    matched.add(work.request);
  }
  requireValid(matched.size === claims.size);
  for (const row of db
    .prepare(
      "SELECT page,listing FROM alerts UNION ALL SELECT page,listing FROM promising_alerts",
    )
    .iterate())
    requireValid(pages.get(String(row.page)) === row.listing);
  for (const row of db
    .prepare(
      `SELECT r.batch,r.page,r.listing,r.terminal,b.completed
      FROM verification_requests r LEFT JOIN verification_batches b ON b.batch=r.batch`,
    )
    .iterate()) {
    const entry = claims.get(String(row.batch) + ":" + String(row.page));
    requireValid(
      row.completed != null &&
        pages.get(String(row.page)) === row.listing &&
        entry?.listing === row.listing &&
        entry?.state === row.terminal,
    );
  }
  return pages;
}

// The original receipt and current external state must come from independent,
// private sources. A successful comparison never changes authority.
export async function restorePair(
  original: string,
  copy: string,
  freeze: Freeze,
  current: Current,
  now = Date.now(),
) {
  const {
    catalog: c,
    journal: j,
    image,
    policy,
    frozenAt,
    siteGeneration,
    cursor,
  } = freeze;
  requireValid(
    sha(image) &&
      sha(policy) &&
      sha(j.digest) &&
      natural(frozenAt) &&
      now >= frozenAt &&
      now - frozenAt <= 900000 &&
      natural(siteGeneration) &&
      siteGeneration === current.siteGeneration &&
      policy === current.policy &&
      c.workspace === current.workspace &&
      typeof c.workspace === "string" &&
      c.workspace.length > 0 &&
      natural(c.epoch) &&
      c.epoch > 0 &&
      c.epoch === current.epoch &&
      natural(j.revision) &&
      j.revision > 0 &&
      [c.watermark, c.listings, c.reviews].every(natural) &&
      c.listings <= 2000 &&
      c.reviews <= 2000 &&
      (cursor === null || sha(cursor)),
  );
  const a = statSync(original, { bigint: true }),
    b = statSync(copy, { bigint: true });
  requireValid(
    a.isFile() && b.isFile() && (a.dev !== b.dev || a.ino !== b.ino),
  );
  const source = await portable(original, image);
  requireValid(source.digest === j.digest);
  const restored = await portable(copy, image);
  const snapshot = await unpack(j.workspace, restored);
  requireValid(
    restored.digest === source.digest &&
      snapshot.queue.every(
        (q) => q.state !== "Working" && q.state !== "Queued",
      ),
  );
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    checkSchema(db);
    const head = db
      .prepare("SELECT workspace,epoch,mode FROM catalog_control")
      .all();
    requireValid(
      head.length === 1 &&
        head[0].workspace === c.workspace &&
        head[0].epoch === c.epoch &&
        head[0].mode === "paused",
    );
    const marker = db
      .prepare(
        "SELECT revision,workspace FROM rental_backups ORDER BY revision DESC LIMIT 1",
      )
      .get();
    requireValid(
      marker?.revision === j.revision && marker.workspace === j.workspace,
    );
    const counts = db
      .prepare(
        "SELECT (SELECT coalesce(max(seq),0) FROM catalog_events WHERE workspace=?) AS watermark,(SELECT count(*) FROM catalog_listings WHERE workspace=?) AS listings,(SELECT count(*) FROM catalog_reviews WHERE workspace=?) AS reviews",
      )
      .get(c.workspace, c.workspace, c.workspace);
    requireValid(
      counts?.watermark === c.watermark &&
        counts.listings === c.listings &&
        counts.reviews === c.reviews,
    );
    const pages = checkCatalog(db, c.workspace, snapshot);
    const row = db
      .prepare(
        "SELECT position,detail FROM catalog_cursor WHERE workspace=? AND stream='worker-regular-v1'",
      )
      .get(c.workspace);
    if (row) {
      const data = JSON.parse(String(row.detail));
      requireValid(
        cursor !== null &&
          row.position === cursor &&
          (await fingerprint(data)) === cursor &&
          data.epoch === c.epoch - 1 &&
          data.policy === policy &&
          data.seq === c.watermark &&
          data.inventory === c.listings &&
          data.reviews === c.reviews &&
          natural(data.audited) &&
          data.audited <= frozenAt &&
          frozenAt - data.audited < 3600000 &&
          Array.isArray(data.ranking) &&
          data.ranking.length <= 256 &&
          new Set(data.ranking).size === data.ranking.length &&
          data.ranking.every(
            (id: unknown) => typeof id === "string" && pages.has(id),
          ) &&
          Array.isArray(data.pending) &&
          data.pending.length === 0,
      );
    } else requireValid(cursor === null);
    return {
      paired: true,
      events: snapshot.rows.length,
      requests: snapshot.queue.length,
      scan: row ? "matched" : "full capture required",
      authority: "paused",
    };
  } finally {
    db.close();
  }
}
if (import.meta.main) {
  try {
    const [original, copy, ...extra] = process.argv.slice(2);
    requireValid(original && copy && !extra.length && !process.stdin.isTTY);
    const { freeze, current } = JSON.parse(readFileSync(0, "utf8"));
    console.log(
      JSON.stringify(await restorePair(original, copy, freeze, current)),
    );
  } catch {
    console.error(
      "Hold. Reconcile the sealed restore, source positions and Site generation.",
    );
    process.exitCode = 2;
  }
}
