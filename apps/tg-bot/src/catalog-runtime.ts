import { alertFor, defaultPolicy } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import {
  type Catalog,
  type Mode,
  type SourcePage,
  control,
} from "./catalog.ts";
import { catalogVote } from "./catalog-votes.ts";
import { enqueueCatalog, settle } from "./catalog-ledger.ts";
import { rankedInventory } from "./evidence.ts";
import { newMetrics, type ScanMetrics } from "./metrics.ts";
import { apartments, scanCutoff } from "./scan-query.ts";
import { assertGroup, type Env } from "./transport.ts";
import {
  enqueue,
  progress,
  reconcile,
  scheduleEmail,
  summarize,
} from "./verification.ts";
import { deliverClaimedCard, scan } from "./scan.ts";
import { vote } from "./votes.ts";

import { bind, snapshot, validateChannels } from "./catalog-read.ts";
import { scanWindow } from "./catalog-delta.ts";
import { openings } from "./availability.ts";
import { scanPromising, claimRegular } from "./promising.ts";
async function catalogScan(c: Catalog, e: Env, m: ScanMetrics) {
  const now = Date.now(),
    since = scanCutoff(e.START, now);
  if (!Number.isFinite(since)) throw Error("Invalid start date");
  const window = await scanWindow(c, e, now);
  e = { ...e, catalog: { ...c, read: async () => window.data } };
  const { rows, listings, evidence } = window.data;
  const pending: string[] = [];
  m.inventory = (window.inventory ?? rows.length) ? "complete" : "empty";
  m.queue = (window.reviews ?? evidence.total) ? "complete" : "empty";
  const channel = m.regular;
  let checked = false;
  for (const [i, row] of rows.entries()) {
    const a = alertFor(row, since, e.SEARCH_POLICY);
    if (!a) continue;
    channel.eligible++;
    if (listings[i].delivered) {
      channel.suppressed++;
      continue;
    }
    if (channel.claimed >= 4 || evidence.held(row)) {
      pending.push(listings[i].page);
      channel.deferred++;
      continue;
    }
    if (!checked) {
      await assertGroup(e);
      checked = true;
    }
    if (!(await claimRegular(e, row, listings[i].listing))) {
      // A watch can lift its reservation without a catalog event. Keep the
      // withheld regular card until its claim succeeds or eligibility expires.
      if (e.AVAILABILITY === "on") pending.push(listings[i].page);
      channel.suppressed++;
      continue;
    }
    await deliverClaimedCard(e, row, a, channel);
    if (channel.claimed >= 4) {
      m.inventory = "limited";
    }
  }
  if (e.AVAILABILITY) await openings(e, Date.now(), m.availability);
  if (window.rankPromising) await scanPromising(e, m);
  await window.finish?.(pending);
}

async function settleBatch(c: Catalog, e: Env, m: ScanMetrics) {
  // Drive the join from outstanding requests. Starting with catalog_reviews
  // would visit the entire review history even with nothing to settle.
  const pending = await c.db
    .prepare(
      `SELECT r.payload,r.version FROM verification_requests v CROSS JOIN catalog_reviews r
 ON r.workspace=? AND r.request=v.batch||':'||v.page AND r.listing=v.listing
 WHERE v.terminal IS NULL AND r.state NOT IN ('Queued','Working') ORDER BY v.rowid LIMIT 8`,
    )
    .bind(c.workspace)
    .all<{ payload: string; version: number }>();
  for (const record of pending.results)
    await settle(c, JSON.parse(record.payload) as SourcePage, record.version);
  await summarize(e, m, c);
}

// Invocation-scoped adapter. Every operation checks the same expected
// epoch. A delayed invocation cannot reselect another writer after a switch.
export function workerStore(
  e: Env,
  selected?: { catalog: Catalog; mode: Mode },
) {
  async function resolve() {
    if (!selected) return;
    const { catalog: c, mode } = selected;
    const state = await control(c);
    if (
      c.db !== e.DB ||
      !state ||
      state.mode !== mode ||
      state.epoch !== c.epoch ||
      mode === "paused"
    )
      throw Error("Fenced");
    if (mode !== "d1") return;
    validateChannels(e, c);
    return c;
  }
  return {
    async scan(m = newMetrics()) {
      const c = await resolve();
      if (c) await catalogScan(c, e, m);
      else await scan(e, m);
      return m;
    },
    async picks() {
      const c = await resolve(),
        policy = e.SEARCH_POLICY ?? defaultPolicy,
        now = Date.now();
      if (!c)
        return rankedInventory(
          e,
          await apartments(e, false, true),
          policy,
          now,
        );
      const { rows, evidence } = await snapshot(c, now);
      return rank(
        rows.filter(
          (r) =>
            !r.archived &&
            !r.in_trash &&
            ["New", "Review", "Shortlist"].includes(
              r.properties.Stage?.select?.name ?? "",
            ),
        ),
        policy,
        now,
        e.RATING_PROPERTY || "Rating",
        evidence.reviews,
      );
    },
    async request(batch: string, page: string, listing: string) {
      const c = await resolve();
      return c
        ? !!(await enqueueCatalog(c, batch, page, listing))
        : !!(await enqueue(e, [{ page, listing }], batch));
    },
    async reconcile(m = newMetrics(), scheduled?: number) {
      const c = await resolve();
      if (c) {
        await settleBatch(c, e, m);
        if (e.EMAIL_REVIEW_UTC && scheduled !== undefined)
          await scheduleEmail({ ...e, catalog: bind(c) }, scheduled);
      } else await reconcile(e, scheduled, m);
      return m;
    },
    async vote(req: Request) {
      const c = await resolve();
      if (c) return catalogVote(c, e, req);
      if (
        req.method !== "POST" ||
        new URL(req.url).pathname !== "/telegram" ||
        ![e.HOOK, e.COMMAND_HOOK].some(
          (secret) =>
            !!secret &&
            req.headers.get("X-Telegram-Bot-Api-Secret-Token") === secret,
        )
      )
        return false;
      await vote(e, await req.json<Parameters<typeof vote>[1]>());
      return true;
    },
    async diagnostics() {
      const c = await resolve();
      const source = c ? "d1" : "notion";
      const ledger = await progress(e);
      if (!c) return { source, ledger };
      const { rows, evidence } = await snapshot(c, Date.now());
      return {
        source,
        ledger,
        inventory: rows.length,
        reviews: evidence.total,
        pending: evidence.pending,
      };
    },
  };
}
