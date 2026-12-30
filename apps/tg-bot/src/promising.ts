import { reservation } from "./availability.ts";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import {
  promising,
  provisionalCard,
  trial,
} from "@rentswoop/housing/promising";
import { loadEvidence } from "./evidence.ts";
import { apartments, scanCutoff } from "./scan-query.ts";
import { type Env, assertGroup, failureCategory } from "./transport.ts";
import { listingMedia } from "./listing-media.ts";
import { sendCard } from "./send-card.ts";
import { trackSend, type ScanMetrics } from "./metrics.ts";

const key = (row: Apartment) => row.id.replaceAll("-", "").toLowerCase();
const verified = (row: Apartment) =>
  row.properties.Check?.select?.name === "Verified";

// Unset means a legacy installation without the optional table. "off" retains history.
const conflict =
  "SELECT 1 FROM promising_alerts WHERE (listing=? OR page=?) AND NOT (listing=? AND page=? AND room=? AND state='sent' AND ?=1)";
function bindings(e: Env, row: Apartment, listing: string) {
  return [listing, key(row), listing, key(row), e.CHAT, Number(verified(row))];
}
export async function suppressRegular(e: Env, row: Apartment, listing: string) {
  return (
    !!e.PROMISING &&
    !!(await e.DB.prepare(conflict)
      .bind(...bindings(e, row, listing))
      .first())
  );
}
// Only the exact previously sent provisional card may be upgraded.
async function fence(e: Env, page: string, listing: string, upgrade: boolean) {
  const c = e.catalog;
  if (!c) return { sql: "", args: [] };
  const { watermark } = await c.read();
  return {
    sql: ` AND EXISTS(SELECT 1 FROM catalog_listings s JOIN catalog_control c USING(workspace)
 WHERE s.workspace=? AND c.epoch=? AND c.mode='d1' AND s.page=? AND s.listing=?
 AND (SELECT COALESCE(MAX(seq),0) FROM catalog_events WHERE workspace=?)=?
 AND NOT EXISTS(SELECT 1 FROM catalog_listings a WHERE a.workspace=s.workspace AND a.home=s.home AND (
 EXISTS(SELECT 1 FROM alerts d WHERE d.page=a.page OR d.listing=a.listing)
 OR EXISTS(SELECT 1 FROM promising_alerts d WHERE (d.page=a.page OR d.listing=a.listing) AND NOT (?=1 AND d.page=s.page AND d.listing=s.listing AND d.state='sent' AND d.room=?)))))`,
    args: [
      c.workspace,
      c.epoch,
      page,
      listing,
      c.workspace,
      watermark,
      Number(upgrade),
      e.CHAT,
    ],
  };
}
export async function claimRegular(e: Env, row: Apartment, listing: string) {
  const watch = reservation(e, listing);
  const guard = await fence(e, key(row), listing, verified(row));
  const insert =
    "INSERT OR IGNORE INTO alerts(listing,page,state,created) SELECT ?,?,'sending',?";
  const result = await e.DB.prepare(
    insert +
      " WHERE 1" +
      (e.PROMISING ? " AND NOT EXISTS (" + conflict + ")" : "") +
      watch.sql +
      guard.sql,
  )
    .bind(
      listing,
      key(row),
      Date.now(),
      ...(e.PROMISING ? bindings(e, row, listing) : []),
      ...watch.args,
      ...guard.args,
    )
    .run();
  return !!result.meta.changes;
}

export function quotaDay(now: number, zone: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
async function remainingQuota(e: Env, now: number) {
  const { cap } = trial(
    Number(e.PROMISING_FLOOR ?? 75),
    Number(e.PROMISING_CAP ?? 3),
  );
  const day = quotaDay(now, e.PROMISING_ZONE ?? "Europe/Madrid");
  const usage = await e.DB.prepare(
    "SELECT COUNT(*) AS used FROM promising_alerts WHERE room=? AND day=?",
  )
    .bind(e.CHAT, day)
    .first<{ used: number }>();
  if (!usage || !Number.isSafeInteger(usage.used)) throw Error("Missing quota");
  return Math.max(0, cap - usage.used);
}
export async function hasPromisingQuota(e: Env, now: number) {
  return (await remainingQuota(e, now)) > 0;
}
export async function scanPromising(e: Env, metrics: ScanMetrics) {
  if (e.PROMISING !== "on" || !e.START) return;
  const counts = metrics.promising;
  const options = trial(
    Number(e.PROMISING_FLOOR ?? 75),
    Number(e.PROMISING_CAP ?? 3),
  );
  const zone = e.PROMISING_ZONE ?? "Europe/Madrid";
  const policy = e.SEARCH_POLICY ?? defaultPolicy;
  async function snapshot() {
    const rows = await apartments(e, false, true, true).catch((error) => {
      metrics.inventory = "incomplete";
      throw error;
    });
    const now = Date.now();
    const evidence =
      e.VERIFICATION_SOURCE && (await loadEvidence(e, rows, now));
    if (!evidence || evidence.status !== "ok" || evidence.invalid) {
      metrics.queue = "incomplete";
      counts.deferred += rows.length;
      throw Error("Withdrawal check unavailable");
    }
    if (!e.catalog) metrics.queue = evidence.total ? "complete" : "empty";
    const ranked = rank(
      rows,
      policy,
      now,
      e.RATING_PROPERTY || "Rating",
      evidence.reviews,
    );
    return promising(
      ranked,
      policy,
      now,
      scanCutoff(e.START, now),
      options,
      true,
    );
  }
  const first = await snapshot();
  counts.deferred += first.filter((d) => d.status === "deferred").length;
  const eligible = first.filter((d) => d.status === "eligible");
  counts.eligible += eligible.length;
  if (!eligible.length) return;
  let remaining = await remainingQuota(e, Date.now());
  if (!remaining) {
    counts.suppressed += eligible.length;
    return;
  }
  const original = new Map(eligible.map(({ x }) => [key(x.row), x.id]));
  await assertGroup(e);
  // Recheck the candidate set before the atomic claims. A replaced
  // identity or newly eligible regular match waits for the next scan.
  const latest = await snapshot();
  const still = latest.filter(
    (d) => d.status === "eligible" && original.get(key(d.x.row)) === d.x.id,
  );
  counts.deferred += eligible.length - still.length;
  for (const [i, d] of still.entries()) {
    // Every successful claim consumes one slot. Keep the SQL cap check for
    // concurrent scans, but avoid one rejected insert per remaining home.
    if (!remaining) {
      counts.suppressed += still.length - i;
      break;
    }
    const { x } = d,
      page = key(x.row),
      media = listingMedia(x.row, page, x.id);
    if (!media.listing || Date.now() > d.deadline) {
      counts.deferred++;
      continue;
    }
    const now = Date.now(),
      day = quotaDay(now, zone);
    const watch = reservation(e, x.id);
    const guard = await fence(e, page, x.id, false);
    const result = await e.DB.prepare(
      `INSERT OR IGNORE INTO promising_alerts(listing,page,state,created,room,day)
 SELECT ?,?,'sending',?,?,? WHERE NOT EXISTS (SELECT 1 FROM alerts WHERE listing=? OR page=?)
 AND (SELECT COUNT(*) FROM promising_alerts WHERE room=? AND day=?)<?` +
        watch.sql +
        guard.sql,
    )
      .bind(
        x.id,
        page,
        now,
        e.CHAT,
        day,
        x.id,
        page,
        e.CHAT,
        day,
        options.cap,
        ...watch.args,
        ...guard.args,
      )
      .run();
    if (!result.meta.changes) {
      counts.suppressed++;
      continue;
    }
    remaining--;
    counts.claimed++;
    try {
      const sent = await trackSend(counts, () =>
        sendCard(e, e.catalog ? x.row : { ...x.row, url: media.notion }, {
          text: provisionalCard(d, policy),
          url: media.listing!,
        }),
      );
      if (!sent.ok || !Number.isSafeInteger(sent.result?.message_id))
        throw Error("Telegram rejected");
      await e.DB.prepare(
        "UPDATE promising_alerts SET state='sent', message=? WHERE page=?",
      )
        .bind(sent.result.message_id, page)
        .run();
    } catch (error) {
      await e.DB.prepare(
        "UPDATE promising_alerts SET state='review' WHERE page=?",
      )
        .bind(page)
        .run();
      if (failureCategory(error) === "d1") throw error;
      throw Error("Delivery needs review");
    }
  }
}
