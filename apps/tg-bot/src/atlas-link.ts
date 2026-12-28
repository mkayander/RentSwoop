import type { Apartment } from "@rentswoop/housing";
import type { Env } from "./transport.ts";

export function atlasIdentity(page: string, listing: string) {
  return JSON.stringify([
    page.replaceAll("-", "").toLowerCase(),
    listing.trim(),
  ]);
}
// Only the opaque key and an authenticated expiration go into startapp.
// Resolving a link also requires a fresh signed launch by an allowed user.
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
    !/^\w{3,32}bot\/\w{3,30}$/i.test(bot)
  )
    return;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = async (value: string) =>
    Array.from(
      new Uint8Array(
        await crypto.subtle.sign("HMAC", key, enc.encode(value)),
      ).slice(0, 16),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
  const value =
    (await mac(atlasIdentity(row.id, id))) +
    "_" +
    (Math.floor(now / 1000) + 86400);
  return (
    "https://t.me/" +
    bot +
    "?startapp=" +
    value +
    "_" +
    (await mac("link:" + value))
  );
}
