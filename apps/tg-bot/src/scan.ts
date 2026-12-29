import { openings } from "./availability.ts";
import { loadEvidence } from "./evidence.ts";
import { scanCutoff, scanQuery } from "./scan-query.ts";
import { alertFor, type Apartment } from "@rentswoop/housing";
import { type Env, assertGroup, notion, failureCategory } from "./transport.ts";
import { sendCard } from "./send-card.ts";
import { newMetrics, trackSend, type ScanMetrics } from "./metrics.ts";
import { scanPromising, claimRegular, suppressRegular } from "./promising.ts";

export async function scan(e: Env, metrics = newMetrics()) {
  if (!e.START) throw Error("Invalid start date");
  await regularScan(e, metrics);
  if (e.AVAILABILITY) await openings(e, Date.now(), metrics.availability);
  if (e.PROMISING === "on") await scanPromising(e, metrics);
}

async function regularScan(e: Env, metrics: ScanMetrics) {
  const channel = metrics.regular;
  const seen = new Set<string>();
  metrics.inventory = "incomplete";
  let rows = 0;
  const since = scanCutoff(e.START);
  if (!Number.isFinite(since)) throw Error("Invalid start date");
  let held: ((row: Apartment) => boolean) | undefined;
  let cursor: string | null | undefined,
    sent = 0;
  do {
    const query = scanQuery(e.NOTION_SOURCE, since, cursor);
    const data = await notion<{
      results: Apartment[];
      has_more?: boolean;
      next_cursor: string | null;
    }>(e, query.path, query.body);
    if (
      !Array.isArray(data.results) ||
      (data.has_more !== undefined && data.has_more !== !!data.next_cursor) ||
      (data.next_cursor &&
        (typeof data.next_cursor !== "string" ||
          seen.has(data.next_cursor) ||
          seen.size >= 19))
    )
      throw Error("Incomplete inventory");
    if (data.next_cursor) seen.add(data.next_cursor);
    rows += data.results.length;
    for (const row of data.results) {
      const a = alertFor(row, since, e.SEARCH_POLICY);
      if (!a) continue;
      channel.eligible++;
      const key = row.id.replaceAll("-", "");
      const known = await e.DB.prepare(
        "SELECT page FROM alerts WHERE listing=? OR page=?",
      )
        .bind(a.listing, key)
        .first();
      if (known) {
        channel.suppressed++;
        continue;
      }
      if (e.WITHDRAWAL_GUARD === "on") {
        if (!held) {
          const snapshot = e.VERIFICATION_SOURCE && (await loadEvidence(e, []));
          if (!snapshot || snapshot.status !== "ok") {
            channel.deferred++;
            metrics.queue = "incomplete";
            throw Error("Withdrawal check unavailable");
          }
          metrics.queue = snapshot.total ? "complete" : "empty";
          held = snapshot.held;
        }
        if (held(row)) {
          channel.deferred++;
          continue;
        }
      }
      if (await suppressRegular(e, row, a.listing)) {
        channel.suppressed++;
        continue;
      }
      if (!sent) await assertGroup(e);
      if (!(await claimRegular(e, row, a.listing))) {
        channel.suppressed++;
        continue;
      }
      await deliverClaimedCard(e, row, a, channel);
      if (++sent >= 4) {
        metrics.inventory = "limited";
        return;
      }
    }
    cursor = data.next_cursor;
  } while (cursor);
  metrics.inventory = rows ? "complete" : "empty";
}
export async function deliverClaimedCard(
  e: Env,
  row: Apartment,
  a: NonNullable<ReturnType<typeof alertFor>>,
  channel: ScanMetrics["regular"],
) {
  const key = row.id.replaceAll("-", "");
  channel.claimed++;
  try {
    const result = await trackSend(channel, () => sendCard(e, row, a));
    if (!result.ok) throw Error("Telegram rejected");
    await e.DB.prepare("UPDATE alerts SET state='sent', message=? WHERE page=?")
      .bind(result.result.message_id, key)
      .run();
  } catch (error) {
    // Unknown delivery: avoid repeating an already delivered message.
    await e.DB.prepare("UPDATE alerts SET state='review' WHERE page=?")
      .bind(key)
      .run();
    if (failureCategory(error) === "d1") throw error;
    throw Error("Delivery needs review");
  }
}
