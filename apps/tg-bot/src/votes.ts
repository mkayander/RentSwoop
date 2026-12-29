import type { Apartment } from "@rentswoop/housing";
import { type Env, notion, tg } from "./transport.ts";
import { isScanProperty } from "./notion-schema.ts";

// Call only after checking owner, group, delivered message and page binding.
// Both alerts and recommendation cards share one replay/order ledger.
export async function saveVote(
  e: Env,
  update: number,
  callback: string,
  page: string,
  rating: number,
) {
  const who = e.RATING_PROPERTY || "Rating";
  if (isScanProperty(who)) return;
  await e.DB.prepare(
    "INSERT OR IGNORE INTO votes(update_id,page,who,rating) VALUES(?,?,?,?)",
  )
    .bind(update, page, who, rating)
    .run();
  const latest = await e.DB.prepare(
    "SELECT update_id,done,rating FROM votes WHERE page=? AND who=? ORDER BY update_id DESC LIMIT 1",
  )
    .bind(page, who)
    .first();
  if (latest?.done || latest?.update_id !== update || latest.rating !== rating)
    return;
  const record = await notion<Apartment>(
    e,
    "pages/" + page,
    { properties: { [who]: { number: rating } } },
    "PATCH",
  );
  if (record.properties[who]?.number !== rating)
    throw Error("Vote not verified");
  await e.DB.prepare("UPDATE votes SET done=1 WHERE update_id=?")
    .bind(update)
    .run();
  await tg(e, "answerCallbackQuery", {
    callback_query_id: callback,
    text:
      who +
      " · " +
      rating +
      (e.SEARCH_POLICY?.language === "ru"
        ? "/5 сохранено в Notion"
        : "/5 saved in Notion"),
  }).catch(() => {});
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
