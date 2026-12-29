import { atlasLink } from "./atlas-link.ts";
import type { Apartment } from "@rentswoop/housing";
import { tg, type Env } from "./transport.ts";
import { coverPhoto } from "./listing-media.ts";
export async function sendCard(
  e: Pick<
    Env,
    | "ATLAS_BOT"
    | "catalog"
    | "ATLAS_KEY"
    | "TOKEN"
    | "CHAT"
    | "SEARCH_POLICY"
    | "VERIFICATION_SOURCE"
  >,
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
      ...(e.catalog &&
      !/^https:\/\/(?:[\w-]+\.)*notion\.(?:so|com)\//i.test(row.url)
        ? []
        : [{ text: "Notion", url: row.url }]),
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
  const link = await atlasLink(e, row).catch(() => undefined);
  if (link)
    inline_keyboard.push([
      {
        text: e.SEARCH_POLICY?.language === "ru" ? "На карте" : "Open on map",
        url: link,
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
