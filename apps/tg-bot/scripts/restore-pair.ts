import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { portable } from "./checkpoints.ts";
import { fingerprint, type JournalFence } from "../src/catalog.ts";
import { requireValid } from "../lib/journal.ts";
import { unpack } from "../src/operations.ts";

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
            (id: unknown) =>
              typeof id === "string" && /^[a-f0-9]{32}$/.test(id),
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
