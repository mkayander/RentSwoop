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
