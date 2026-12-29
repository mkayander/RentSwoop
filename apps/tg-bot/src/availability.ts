import { snapshot, type BoundCatalog } from "./catalog-read.ts";
import { newMetrics, trackSend } from "./metrics.ts";
import {
  availabilityCard,
  validOpening,
  type Opening,
} from "@rentswoop/housing/verified";
import { defaultPolicy } from "@rentswoop/housing";
import { type Catalog, type SourcePage } from "./catalog.ts";
import { assertGroup, tg, type Env } from "./transport.ts";
import { collect } from "./evidence.ts";
import { listingMedia } from "./listing-media.ts";

// Only the private authenticated monitor adapter may submit observations.
// Seed and new require operator reconciliation of the pre-existing watch.
export async function observeOpening(
  c: Catalog,
  o: Opening,
  action: "seed" | "new" | "observe",
  now = Date.now(),
) {
  if (
    !validOpening(o, now) ||
    !["seed", "new", "observe"].includes(action) ||
    (action === "new" && !o.home)
  )
    throw Error("Invalid opening");
  const insert =
    action === "observe"
      ? "AND EXISTS(SELECT 1 FROM availability_watch WHERE workspace=? AND watch=?)"
      : action === "new"
        ? "AND EXISTS(SELECT 1 FROM availability_watch WHERE workspace=? AND json_extract(payload,'$.building')=? AND observed<=? AND (home IS NOT NULL OR status='unavailable')) AND NOT EXISTS (SELECT 1 FROM availability_watch WHERE workspace=? AND home=?)"
        : "";
  const update =
    action === "observe"
      ? `DO UPDATE SET observed=excluded.observed,home=COALESCE(availability_watch.home,excluded.home),status=excluded.status,payload=excluded.payload,
 period=CASE WHEN availability_watch.status='unavailable' AND excluded.status='available' THEN excluded.observed ELSE availability_watch.period END
 WHERE json_extract(availability_watch.payload,'$.building')=json_extract(excluded.payload,'$.building') AND availability_watch.observed<excluded.observed AND (availability_watch.home IS NULL OR availability_watch.home=excluded.home)`
      : "DO NOTHING";
  const result = await c.db
    .prepare(
      `INSERT INTO availability_watch(workspace,watch,home,observed,period,status,payload)
 SELECT workspace,?,?,?,?,?,? FROM catalog_control WHERE workspace=? AND epoch=? AND mode='d1' ${insert}
 ON CONFLICT(workspace,watch) ${update}`,
    )
    .bind(
      o.watch,
      o.home ?? null,
      o.observed,
      action === "new" && o.status === "available" ? o.observed : 0,
      o.status,
      JSON.stringify(o),
      c.workspace,
      c.epoch,
      ...(action === "new"
        ? [c.workspace, o.building, o.observed, c.workspace, o.home!]
        : insert
          ? [c.workspace, o.watch]
          : []),
    )
    .run();
  return !!result.meta.changes;
}

export function reservation(e: Env, listing: string) {
  if (
    e.AVAILABILITY !== "on" ||
    !e.WATCH_WORKSPACE ||
    e.WATCH_RECONCILED !== "yes"
  )
    return { sql: "", args: [] };
  return {
    sql: ` AND NOT EXISTS (SELECT 1 FROM catalog_listings l JOIN availability_watch w ON w.workspace=l.workspace AND w.home=l.home
 JOIN catalog_control c ON c.workspace=w.workspace WHERE c.mode='d1' AND l.workspace=? AND l.listing=? AND w.status='available' AND w.period>0)`,
    args: [e.WATCH_WORKSPACE, listing],
  };
}
type Watch = {
  epoch: number;
  watch: string;
  period: number;
  payload: string;
  home: string | null;
  observed: number;
};
// Watches change independently of catalog_events. A regular scan window
// may contain no watched listings, so resolve all aliases by indexed home
// and provider keys and reload just their evidence at the same watermark.
async function watchEvidence(c: BoundCatalog, watches: Watch[], now: number) {
  const { watermark } = await c.read();
  const ids = await c.db
    .prepare(
      `SELECT page FROM json_each(?2) k CROSS JOIN catalog_listings l INDEXED BY catalog_home ON l.workspace=?1 AND l.home=k.value
 UNION SELECT page FROM json_each(?3) k CROSS JOIN catalog_listings l ON l.workspace=?1 AND l.listing=k.value LIMIT 2001`,
    )
    .bind(
      c.workspace,
      JSON.stringify(watches.map((w) => w.home)),
      JSON.stringify(
        watches.map((w) => (JSON.parse(w.payload) as Opening).provider),
      ),
    )
    .all<{ page: string }>();
  if (!ids.success || ids.results.length > 2000)
    throw Error("Incomplete watches");
  const selected = await snapshot(
    c,
    now,
    ids.results.map((r) => r.page),
  );
  if (
    selected.watermark !== watermark ||
    selected.rows.length !== ids.results.length
  )
    throw Error("Fenced");
  return selected;
}
async function legacyEvidence(e: Env, workspace: string, now: number) {
  const reviews = await e.DB.prepare(
    "SELECT payload FROM catalog_reviews WHERE workspace=? LIMIT 2001",
  )
    .bind(workspace)
    .all<{ payload: string }>();
  if (reviews.results.length > 2000) throw Error("Incomplete reviews");
  return collect(
    [],
    reviews.results.map((r) => JSON.parse(r.payload) as SourcePage),
    now,
  );
}
export async function openings(
  e: Env,
  now = Date.now(),
  channel = newMetrics().availability,
) {
  const workspace = e.WATCH_WORKSPACE;
  const counts = { eligible: 0, sent: 0, deferred: 0, review: 0 };
  if (
    !workspace ||
    !["dry", "on"].includes(e.AVAILABILITY ?? "") ||
    e.WATCH_RECONCILED !== "yes"
  )
    return counts;
  const { results } = await e.DB.prepare(
    `SELECT w.*,c.epoch FROM availability_watch w JOIN catalog_control c ON c.workspace=w.workspace
 WHERE w.workspace=? AND c.mode='d1' AND w.status='available' AND w.period>0 AND w.observed>=?
 AND NOT EXISTS (SELECT 1 FROM availability_claim a WHERE a.workspace=w.workspace AND a.watch=w.watch AND a.period=w.period AND a.room=?)
 ORDER BY w.observed,w.watch LIMIT 20`,
  )
    .bind(workspace, now - 86400000, e.CHAT)
    .all<Watch>();
  if (!results.length) return counts;
  if (
    e.catalog &&
    (workspace !== e.catalog.workspace ||
      results.some((w) => w.epoch !== e.catalog!.epoch))
  )
    throw Error("Fenced");
  const selected = e.catalog
    ? await watchEvidence(e.catalog, results, now)
    : undefined;
  const evidence =
    selected?.evidence ?? (await legacyEvidence(e, workspace, now));
  const policy = e.SEARCH_POLICY ?? defaultPolicy;
  for (const w of results) {
    const o = JSON.parse(w.payload) as Opening;
    const aliases = selected
      ? selected.listings.filter(
          (r) => (w.home && w.home === r.home) || r.listing === o.provider,
        )
      : (
          await e.DB.prepare(
            "SELECT payload,listing,page,home FROM catalog_listings WHERE workspace=? AND (home=? OR listing=?)",
          )
            .bind(workspace, w.home, o.provider)
            .all<{
              payload: string;
              listing: string;
              page: string;
              home: string;
            }>()
        ).results;
    const unsafe = aliases.some((r) => {
      const row = JSON.parse(r.payload) as SourcePage;
      const p = row.properties;
      return (
        (!!w.home && w.home !== r.home) ||
        row.archived ||
        row.in_trash ||
        !["New", "Review", "Shortlist", "History"].includes(
          p.Stage?.select?.name ?? "",
        ) ||
        !["Verified", "Pending"].includes(p.Check?.select?.name ?? "") ||
        (policy.requirePets && p.Pets?.select?.name === "No") ||
        evidence.held(row) ||
        (p[e.RATING_PROPERTY || "Rating"]?.number ?? 5) <= 2 ||
        (r.listing === o.provider &&
          listingMedia(row, r.page, r.listing).listing !== o.url)
      );
    });
    if (
      evidence.invalid ||
      unsafe ||
      !validOpening(o, now) ||
      o.status !== "available" ||
      o.observed !== w.observed ||
      o.watch !== w.watch ||
      (o.home ?? null) !== w.home ||
      (w.home && !aliases.some((r) => r.listing === o.provider)) ||
      (policy.requirePets && o.pets === "no") ||
      (o.rent ?? 0) + (o.fees ?? 0) + (o.parking ?? 0) > policy.budget
    ) {
      counts.deferred++;
      channel.deferred++;
      continue;
    }
    counts.eligible++;
    channel.eligible++;
    if (e.AVAILABILITY !== "on") continue;
    if (!counts.sent && !counts.review) await assertGroup(e);
    const key = [workspace, e.CHAT, w.watch, w.period];
    const claim = await e.DB.prepare(
      `INSERT OR IGNORE INTO availability_claim(workspace,room,watch,period,state)
 SELECT ?,?,?,?,CASE WHEN EXISTS(
 SELECT 1 FROM catalog_listings l JOIN (SELECT listing,created FROM alerts UNION ALL SELECT listing,created FROM promising_alerts WHERE room=?) a
 ON a.listing=l.listing WHERE l.workspace=w.workspace AND l.home=w.home AND a.created>=w.period
 ) THEN 'covered' ELSE 'sending' END
 FROM availability_watch w JOIN catalog_control c ON c.workspace=w.workspace
 WHERE c.mode='d1' AND c.epoch=? AND w.workspace=? AND w.watch=? AND w.observed=? AND w.status='available'
 ${selected ? "AND (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=?)=?" : ""} RETURNING state`,
    )
      .bind(
        ...key,
        e.CHAT,
        w.epoch,
        workspace,
        w.watch,
        w.observed,
        ...(selected ? [workspace, selected.watermark] : []),
      )
      .first<string>("state");
    if (claim !== "sending") {
      channel.suppressed++;
      continue;
    }
    channel.claimed++;
    let message: number | null = null;
    try {
      const sent = await trackSend(channel, () =>
        tg(e, "sendMessage", {
          chat_id: e.CHAT,
          text: availabilityCard(o, policy.language === "ru", now),
          link_preview_options: { is_disabled: true },
        }),
      );
      if (sent.ok) message = sent.result.message_id;
    } catch {
      /* Unknown outcome is terminal until inspected. */
    }
    await e.DB.prepare(
      "UPDATE availability_claim SET state=?,message=? WHERE workspace=? AND room=? AND watch=? AND period=?",
    )
      .bind(message ? "sent" : "review", message, ...key)
      .run();
    if (message) counts.sent++;
    else counts.review++;
    if (counts.sent + counts.review >= 4) break;
  }
  return counts;
}
