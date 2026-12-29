import { direct, journalPath } from "./direct.ts";
import { atlasApi } from "./atlas-api.ts";
import { openAtlas } from "./atlas-link.ts";
import { syncOperations } from "./operations-sync.ts";
import { openings } from "./availability.ts";
import { loadEvidence } from "./evidence.ts";
import { saveVote } from "./votes.ts";
import { version } from "../package.json";
import { command } from "./commands.ts";
import { reconcile } from "./verification.ts";
import { scanCutoff, scanQuery } from "./scan-query.ts";
import { isScanProperty } from "./notion-schema.ts";
import { alertFor, type Apartment } from "@rentswoop/housing";
import {
  type Env,
  assertGroup,
  notion,
  failureCategory,
  checkTransport,
} from "./transport.ts";
export type { Env } from "./transport.ts";
import { coverPhoto } from "./listing-media.ts";
export { coverPhoto };
import { sendCard } from "./send-card.ts";
export { sendCard };
import { observe, newMetrics, trackSend, type ScanMetrics } from "./metrics.ts";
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
export async function vote(
  e: Env,
  u: {
    update_id: number;
    callback_query?: {
      data?: string;
      id: string;
      from: { id: number };
      message?: {
        chat: { id: number };
        message_id: number;
        photo?: unknown[];
        from?: { id: number; is_bot: boolean };
      };
    };
  },
) {
  const q = u.callback_query;
  const who =
    q?.from?.id && String(q.from.id) === (e.OWNER_ID ?? e.MAX)
      ? e.RATING_PROPERTY || "Rating"
      : null;
  const m = /^([a-f0-9]{32}):([1-5])$/.exec(q?.data ?? "");
  if (
    !q?.message ||
    !who ||
    isScanProperty(who) ||
    !m ||
    String(q.message?.chat?.id) !== e.CHAT ||
    !Number.isSafeInteger(u.update_id)
  )
    return;
  const [, page, rating] = m;
  let delivery = await e.DB.prepare(
    "SELECT listing FROM alerts WHERE page=? AND message=? AND state='sent'",
  )
    .bind(page, q.message.message_id)
    .first<{ listing: string }>();
  if (!delivery && e.PROMISING) {
    delivery = await e.DB.prepare(
      "SELECT listing FROM promising_alerts WHERE page=? AND message=? AND state='sent' AND room=?",
    )
      .bind(page, q.message.message_id, e.CHAT)
      .first<{ listing: string }>();
  }
  if (!delivery?.listing) return;
  // A delivered card can outlive its listing or a move to a different source.
  const current = await notion<
    Apartment & { parent?: { data_source_id?: string } }
  >(e, "pages/" + page, undefined, "GET");
  const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
  if (
    current.archived ||
    current.in_trash ||
    compact(current.id) !== page ||
    !current.parent?.data_source_id ||
    compact(current.parent.data_source_id) !== compact(e.NOTION_SOURCE) ||
    current.properties["Listing ID"]?.rich_text
      ?.map((t) => t.plain_text)
      .join("")
      .trim() !== delivery.listing
  )
    return;
  await saveVote(e, u.update_id, q.id, page, +rating);
}
export default {
  async scheduled(_c: ScheduledController, e: Env) {
    try {
      await observe(e.DB, _c.scheduledTime, async (metrics) => {
        if (!e.DB) throw Error("D1_unavailable");
        if (!e.VERIFICATION_SOURCE) return await scan(e, metrics);
        const tasks = await Promise.allSettled([
          scan(e, metrics),
          reconcile(e, _c.scheduledTime, metrics),
          e.DB.batch(
            ["command_updates", "command_messages"].map((table) =>
              e.DB.prepare("DELETE FROM " + table + " WHERE created < ?").bind(
                Date.now() - 7 * 86400000,
              ),
            ),
          ),
        ]);
        // Keep the private checkpoint behind delivery and queue settlement.
        // Do not repeat external operations on reconciliation failure.
        await syncOperations(e, _c.scheduledTime);
        for (const task of tasks)
          if (task.status === "rejected") throw task.reason;
      });
    } catch (error) {
      throw Error("Scheduled operation failed: " + failureCategory(error));
    }
  },
  async fetch(req: Request, e: Env) {
    if (new URL(req.url).pathname === journalPath) return direct(req, e);
    if (
      new URL(req.url).pathname.startsWith("/api/atlas") ||
      new URL(req.url).pathname === "/atlas-login"
    )
      return atlasApi(req, e);
    if (req.method === "GET" && new URL(req.url).pathname === "/health") {
      try {
        if (
          !e.TOKEN ||
          !e.NOTION ||
          !e.NOTION_SOURCE ||
          !e.CHAT ||
          !(e.OWNER_ID || e.MAX) ||
          !e.DB ||
          !e.GROUP_SIZE ||
          !e.HOOK ||
          !Number.isFinite(Date.parse(e.START))
        )
          throw Error("Invalid configuration");
        checkTransport();
        return new Response("v" + version, {
          headers: { "Cache-Control": "no-store" },
        });
      } catch {
        return new Response(null, {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        });
      }
    }
    if (
      req.method !== "POST" ||
      new URL(req.url).pathname !== "/telegram" ||
      ![e.HOOK, e.COMMAND_HOOK].some(
        (secret) =>
          !!secret &&
          req.headers.get("X-Telegram-Bot-Api-Secret-Token") === secret,
      )
    )
      return new Response(null, { status: 404 });
    try {
      const update = await req.json<Parameters<typeof command>[1]>();
      if (
        update.message &&
        !update.callback_query &&
        update.message.chat.id !== Number(e.CHAT)
      ) {
        await openAtlas(e, update.update_id, update.message);
        return new Response("ok");
      }
      if (/^[a-f0-9]{32}:[1-5]$/.test(update.callback_query?.data ?? ""))
        await vote(e, update);
      else await command(e, update);
      return new Response("ok");
    } catch (error) {
      console.error("Webhook failure", failureCategory(error));
      return new Response(null, { status: 503 });
    }
  },
} satisfies ExportedHandler<Env>;
