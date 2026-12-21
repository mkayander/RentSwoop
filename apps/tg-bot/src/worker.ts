import { command } from "./commands.ts";
import { reconcile } from "./verification.ts";
import { scanCutoff, scanQuery } from "./scan-query.ts";
import { isScanProperty } from "./notion-schema.ts";
import { alertFor, type Apartment } from "@rentswoop/housing";
import { type Env, assertGroup, tg, notion } from "./transport.ts";
export type { Env } from "./transport.ts";
export function coverPhoto(row: Apartment) {
  const url = row.properties["Photo URL"]?.url;
  const id = row.properties["Listing ID"]?.rich_text?.[0]?.plain_text;
  if (typeof url !== "string" || url.length > 1024 || url.includes(".."))
    return;
  if (
    id?.startsWith("idealista:") &&
    /^https:\/\/img\d+\.idealista\.com\/blur\/[\w./-]+\.jpe?g$/i.test(url)
  )
    return url;
  if (
    id?.startsWith("fotocasa:") &&
    /^https:\/\/static\.fotocasa\.es\/images\/ads\/[a-f0-9-]{36}\?rule=web_\d+x\d+_jpg_\d+$/i.test(
      url,
    )
  )
    return url;
}

export async function sendCard(
  e: Pick<Env, "TOKEN" | "CHAT" | "SEARCH_POLICY" | "VERIFICATION_SOURCE">,
  row: Apartment,
  a: { text: string; url: string },
  ratings = true,
) {
  const key = row.id.replaceAll("-", "");
  const inline_keyboard: {
    text: string;
    url?: string;
    callback_data?: string;
  }[][] = [
    [
      {
        text: e.SEARCH_POLICY?.language === "ru" ? "Объявление" : "Listing",
        url: a.url,
      },
      { text: "Notion", url: row.url },
    ],
  ];
  if (ratings)
    inline_keyboard.push(
      [1, 2, 3, 4, 5].map((i) => ({
        text: "⭐ " + i,
        callback_data: key + ":" + i,
      })),
    );
  if (ratings && e.VERIFICATION_SOURCE)
    inline_keyboard.push([
      {
        text: e.SEARCH_POLICY?.language === "ru" ? "🏠 Меню" : "🏠 Menu",
        callback_data: "menu",
      },
    ]);
  const common = { chat_id: e.CHAT, reply_markup: { inline_keyboard } };
  const photo = coverPhoto(row);
  if (photo && a.text.length <= 1024) {
    const sent = await tg(e, "sendPhoto", {
      ...common,
      photo,
      caption: a.text,
    });
    if (sent.ok || sent.error_code !== 400) return sent;
    // Only fall back after explicit rejection. Ambiguous failures could duplicate alerts.
  }
  return tg(e, "sendMessage", {
    ...common,
    text: a.text,
    link_preview_options: { is_disabled: true },
  });
}
export async function scan(e: Env) {
  if (!e.START) return;
  const since = scanCutoff(e.START);
  if (!Number.isFinite(since)) throw Error("Invalid start date");
  let cursor: string | null | undefined,
    sent = 0;
  do {
    const query = scanQuery(e.NOTION_SOURCE, since, cursor);
    const data = await notion<{
      results: Apartment[];
      next_cursor: string | null;
    }>(e, query.path, query.body);
    for (const row of data.results) {
      const a = alertFor(row, since, e.SEARCH_POLICY);
      if (!a) continue;
      const key = row.id.replaceAll("-", "");
      const known = await e.DB.prepare(
        "SELECT page FROM alerts WHERE listing=? OR page=?",
      )
        .bind(a.listing, key)
        .first();
      if (known) continue;
      if (!sent) await assertGroup(e);
      const claim = await e.DB.prepare(
        "INSERT OR IGNORE INTO alerts(listing,page,state,created) VALUES(?,?,'sending',?)",
      )
        .bind(a.listing, key, Date.now())
        .run();
      if (!claim.meta.changes) continue;
      try {
        const result = await sendCard(e, row, a);
        if (!result.ok) throw Error("Telegram rejected");
        await e.DB.prepare(
          "UPDATE alerts SET state='sent', message=? WHERE page=?",
        )
          .bind(result.result.message_id, key)
          .run();
      } catch {
        // Unknown delivery: avoid repeating an already delivered message.
        await e.DB.prepare("UPDATE alerts SET state='review' WHERE page=?")
          .bind(key)
          .run();
        throw Error("Delivery needs review");
      }
      if (++sent >= 4) return;
    }
    cursor = data.next_cursor;
  } while (cursor);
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
  const match = await e.DB.prepare(
    "SELECT page FROM alerts WHERE page=? AND message=? AND state='sent'",
  )
    .bind(page, q.message.message_id)
    .first();
  if (!match) return;
  await e.DB.prepare(
    "INSERT OR IGNORE INTO votes(update_id,page,who,rating) VALUES(?,?,?,?)",
  )
    .bind(u.update_id, page, who, +rating)
    .run();
  const latest = await e.DB.prepare(
    "SELECT update_id,done FROM votes WHERE page=? AND who=? ORDER BY update_id DESC LIMIT 1",
  )
    .bind(page, who)
    .first();
  if (latest?.done || latest?.update_id !== u.update_id) return;
  const record = await notion<Apartment>(
    e,
    "pages/" + page,
    { properties: { [who]: { number: +rating } } },
    "PATCH",
  );
  if (record.properties[who]?.number !== +rating)
    throw Error("Vote not verified");
  await e.DB.prepare("UPDATE votes SET done=1 WHERE update_id=?")
    .bind(u.update_id)
    .run();
  await tg(e, "answerCallbackQuery", {
    callback_query_id: q.id,
    text:
      who +
      " · " +
      rating +
      (e.SEARCH_POLICY?.language === "ru"
        ? "/5 сохранено в Notion"
        : "/5 saved in Notion"),
  }).catch(() => {});
}
export default {
  async scheduled(_c: ScheduledController, e: Env) {
    if (!e.VERIFICATION_SOURCE) return scan(e);
    await Promise.all([
      scan(e),
      reconcile(e, _c.scheduledTime),
      e.DB.batch(
        ["command_updates", "command_messages"].map((table) =>
          e.DB.prepare("DELETE FROM " + table + " WHERE created < ?").bind(
            Date.now() - 7 * 86400000,
          ),
        ),
      ),
    ]);
  },
  async fetch(req: Request, e: Env) {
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
      if (/^[a-f0-9]{32}:[1-5]$/.test(update.callback_query?.data ?? ""))
        await vote(e, update);
      else await command(e, update);
      return new Response("ok");
    } catch {
      return new Response(null, { status: 503 });
    }
  },
} satisfies ExportedHandler<Env>;
