import type { Apartment } from "@rentswoop/housing";
import { tg, type Env } from "./transport.ts";

export function atlasIdentity(page: string, listing: string) {
  return JSON.stringify([
    page.replaceAll("-", "").toLowerCase(),
    listing.trim(),
  ]);
}
const encode = new TextEncoder();
export async function signer(secret: string | ArrayBuffer) {
  const key = await crypto.subtle.importKey(
    "raw",
    typeof secret === "string" ? encode.encode(secret) : secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return (value: string) =>
    crypto.subtle.sign("HMAC", key, encode.encode(value));
}
export const hex = (data: ArrayBuffer) =>
  Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
export async function atlasMac(secret: string) {
  const sign = await signer(secret);
  return async (value: string) => hex(await sign(value)).slice(0, 32);
}
export function equal(a: string, b: string) {
  const x = encode.encode(a),
    y = encode.encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}
export async function atlasLink(
  e: Pick<Env, "ATLAS_BOT" | "ATLAS_KEY">,
  row: Apartment,
  now = Date.now(),
) {
  const { ATLAS_BOT: bot, ATLAS_KEY: secret } = e;
  const id = row.properties["Listing ID"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim();
  if (
    !id ||
    !bot ||
    !secret ||
    secret.length < 32 ||
    !/^[a-z]\w{1,28}bot(?:\/\w{3,30})?$/i.test(bot)
  )
    return;
  const mac = await atlasMac(secret);
  const key = await mac(atlasIdentity(row.id, id)),
    until = Math.floor(now / 1000) + 86400;
  const base = "https://t.me/" + bot;
  if (bot.includes("/")) {
    const value = key + "_" + until;
    return base + "?startapp=" + value + "_" + (await mac("link:" + value));
  }
  // Private-chat start parameters fit in 64 characters. They confer no access.
  const value = "a" + key + until.toString(36);
  return base + "?start=" + value + (await mac("chat:" + value)).slice(0, 24);
}
export async function resolveRef(value: string, secret: string, now: number) {
  const mac = await atlasMac(secret);
  if (/^a[a-f0-9]{32}[0-9a-z]{6}[a-f0-9]{24}$/.test(value)) {
    const until = parseInt(value.slice(33, 39), 36);
    if (
      until > now &&
      until <= now + 86400 &&
      equal(
        value.slice(39),
        (await mac("chat:" + value.slice(0, 39))).slice(0, 24),
      )
    )
      return value.slice(1, 33);
  }
  if (/^[a-f0-9]{32}_\d{10}_[a-f0-9]{32}$/.test(value)) {
    const [key, until, sig] = value.split("_");
    if (
      Number(until) > now &&
      Number(until) <= now + 86400 &&
      equal(sig, await mac("link:" + key + "_" + until))
    )
      return key;
  }
}
type Message = {
  text?: string;
  chat: { id: number; type?: string };
  from?: { id: number; is_bot?: boolean };
  sender_chat?: unknown;
};
export async function openAtlas(e: Env, update: number, m: Message) {
  if (
    !e.ATLAS_KEY ||
    e.ATLAS_KEY.length < 32 ||
    !e.ATLAS_ORIGIN ||
    !/^https:\/\/[a-z0-9.-]+$/.test(e.ATLAS_ORIGIN) ||
    m.chat.type !== "private" ||
    !m.from ||
    m.from.is_bot ||
    m.sender_chat ||
    m.chat.id !== m.from.id ||
    String(m.from.id) !== (e.OWNER_ID || e.MAX) ||
    !Number.isSafeInteger(update)
  )
    return;
  const match = /^\/(?:atlas|start (atlas|a\w{62}))$/.exec(m.text ?? "");
  if (!match) return;
  const ref = match[1] === "atlas" ? "" : (match[1] ?? "");
  const valid =
    !ref || (await resolveRef(ref, e.ATLAS_KEY, Math.floor(Date.now() / 1000)));
  const claimed = await e.DB.prepare(
    "INSERT OR IGNORE INTO command_updates(id,created) VALUES(?,?)",
  )
    .bind(update, Date.now())
    .run();
  if (!claimed.meta.changes) return;
  const ru = e.SEARCH_POLICY?.language === "ru";
  await tg(e, "sendMessage", {
    chat_id: m.chat.id,
    text: valid
      ? "RentSwoop Atlas"
      : ru
        ? "Ссылка устарела. Откройте /atlas."
        : "Link expired. Open /atlas.",
    ...(valid
      ? {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: ru ? "На карте" : "Open on map",
                  web_app: {
                    url:
                      e.ATLAS_ORIGIN + "/atlas/" + (ref ? "?ref=" + ref : ""),
                  },
                },
              ],
            ],
          },
        }
      : {}),
  });
}
