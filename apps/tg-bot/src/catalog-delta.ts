import { eligibilityBlockers, type Apartment } from "@rentswoop/housing";
import { scanCutoff } from "./scan-query.ts";
import { hasPromisingQuota } from "./promising.ts";
import { version } from "../package.json";
import { fingerprint, type Catalog } from "./catalog.ts";
import { snapshot } from "./catalog-read.ts";
import type { Env } from "./transport.ts";

type Cursor = {
  policy: string;
  epoch: number;
  seq: number;
  audited: number;
  pending: string[];
  ranking: string[];
  inventory: number;
  reviews: number;
};
const stream = "worker-regular-v1";
const limit = 64;
const rankingLimit = 256;
function validPages(pages: string[], max: number) {
  return (
    Array.isArray(pages) &&
    pages.length <= max &&
    pages.every((p) => typeof p === "string" && /^[a-f0-9]{32}$/.test(p))
  );
}
function parse(raw: string): Cursor | undefined {
  try {
    const x = JSON.parse(raw) as Cursor;
    if (
      Number.isSafeInteger(x.seq) &&
      x.seq >= 0 &&
      Number.isSafeInteger(x.audited) &&
      [x.inventory, x.reviews].every(
        (n) => Number.isSafeInteger(n) && n >= 0 && n <= 2000,
      ) &&
      validPages(x.pending, limit) &&
      validPages(x.ranking, rankingLimit)
    )
      return x;
  } catch {
    /* Corrupt progress forces a fresh audit. */
  }
}

// Regular eligibility can age out but cannot age in without an edit, except
// for evidence holds. Carry those targets and all unsent work on every tick.
// A ranked home can change score on evidence expiry. Keep every active
// source of owner feedback (even outside the window), and every active,
// current non-regular home. Only an edit can make a regular home provisional
// before it ages out. Never persist an old score or a derived delivery key.
export function needsRanking(
  row: Apartment,
  e: Pick<Env, "RATING_PROPERTY" | "SEARCH_POLICY">,
  since: number,
) {
  const blockers = eligibilityBlockers(row, since, e.SEARCH_POLICY);
  if (blockers.includes("inactive")) return false;
  const rated = row.properties[e.RATING_PROPERTY || "Rating"]?.number != null;
  return (
    rated ||
    (blockers.length > 0 &&
      !blockers.includes("too_old") &&
      !blockers.includes("invalid_first_seen"))
  );
}

export async function scanWindow(c: Catalog, e: Env, now: number) {
  const full = () => snapshot(c, now);
  const rankPromising =
    e.PROMISING === "on" && (await hasPromisingQuota(e, now));
  const policy = await fingerprint([
    version,
    c.epoch,
    e.START,
    e.SEARCH_POLICY,
    e.PROMISING,
    rankPromising,
    e.PROMISING_ZONE,
    e.PROMISING_CAP,
    e.PROMISING_FLOOR,
    e.RATING_PROPERTY,
    e.AVAILABILITY,
    e.CHAT,
  ]);
  const previous = await c.db
    .prepare(
      "SELECT position,detail FROM catalog_cursor WHERE workspace=? AND stream=?",
    )
    .bind(c.workspace, stream)
    .first<{ position: string; detail: string }>();
  const saved = previous && parse(previous.detail);
  let next: Cursor | undefined;
  let data: Awaited<ReturnType<typeof snapshot>> | undefined;
  if (
    saved &&
    saved.epoch === c.epoch &&
    saved.policy === policy &&
    saved.audited <= now &&
    now - saved.audited < 3600000 &&
    previous?.position === (await fingerprint(saved))
  ) {
    const [head, delta] = await c.db.batch([
      c.db
        .prepare(
          "SELECT COALESCE(MAX(seq),0) AS seq FROM catalog_events WHERE workspace=?",
        )
        .bind(c.workspace),
      c.db
        .prepare(
          `SELECT d.seq,d.epoch,d.version,d.home,d.page,
 (SELECT p.home FROM catalog_events p WHERE p.workspace=d.workspace AND p.page=d.page AND p.version=d.version-1) AS prior,
 r.request FROM catalog_events d LEFT JOIN catalog_reviews r ON r.workspace=d.workspace AND r.page=d.page
 WHERE d.workspace=? AND d.seq>? ORDER BY d.seq LIMIT 65`,
        )
        .bind(c.workspace, saved.seq),
    ]);
    if (!head.success || !delta.success)
      throw Error("Incomplete catalog delta");
    const events = delta.results as {
      seq: number;
      epoch: number;
      version: number;
      home: string;
      page: string;
      prior: string | null;
      request: string | null;
    }[];
    const last = (head.results[0] as { seq: number }).seq;
    const changed = [
      ...new Set([
        ...saved.pending,
        ...events.map((r) => (r.request ? r.request.split(":")[1] : r.page)),
      ]),
    ];
    const pages = [...new Set([...changed, ...saved.ranking])];
    const inventory =
      saved.inventory +
      events.filter((r) => r.version === 1 && !r.request).length;
    const reviews =
      saved.reviews + events.filter((r) => r.version === 1 && r.request).length;
    if (
      last === saved.seq + events.length &&
      events.length <= limit &&
      changed.length <= limit &&
      inventory <= 2000 &&
      reviews <= 2000 &&
      events.every(
        (r, i) =>
          r.seq === saved.seq + i + 1 &&
          r.epoch === c.epoch &&
          (r.version === 1 || r.prior === r.home),
      )
    ) {
      const part = await snapshot(c, now, pages);
      if (part.watermark === last && part.rows.length === pages.length) {
        data = part;
        next = { ...saved, seq: last, inventory, reviews };
      }
    }
  }
  if (!data || !next) {
    data = await full();
    next = {
      seq: data.watermark,
      epoch: c.epoch,
      policy,
      audited: now,
      pending: [],
      ranking: [],
      inventory: data.rows.length,
      reviews: data.records.length,
    };
  }
  const cursor = next,
    captured = data,
    since = scanCutoff(e.START, now);
  return {
    data,
    rankPromising,
    inventory: cursor.inventory,
    reviews: cursor.reviews,
    async finish(pending: string[]) {
      const value = {
        ...cursor,
        pending,
        ranking: rankPromising
          ? captured.rows.flatMap((r, i) =>
              needsRanking(r, e, since) ? [captured.listings[i].page] : [],
            )
          : [],
      };
      const detail = JSON.stringify(value);
      const position = await fingerprint(value);
      if (previous?.detail === detail && previous.position === position) return;
      // A concurrent edit or pass never advances this checkpoint.
      await c.db
        .prepare(
          `INSERT INTO catalog_cursor(workspace,stream,position,detail)
 SELECT workspace,?,?,? FROM catalog_control WHERE workspace=? AND mode='d1' AND epoch=?
 AND (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=?)=?
 ON CONFLICT(workspace,stream) DO UPDATE SET position=excluded.position,detail=excluded.detail WHERE catalog_cursor.position IS ?`,
        )
        .bind(
          stream,
          position,
          detail,
          c.workspace,
          c.epoch,
          c.workspace,
          cursor.seq,
          previous?.position ?? null,
        )
        .run();
    },
  };
}
