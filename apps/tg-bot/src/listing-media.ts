import type { Apartment } from "@rentswoop/housing";
import { notion, type Env } from "./transport.ts";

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

const compact = (id: string) => id.replaceAll("-", "").toLowerCase();

// The saved review is authoritative. Enrich it only from the same source,
// page and listing, including when a user opens an older batch.
export async function reviewMedia(e: Env, page: string, listing: string) {
  if (!/^[a-f0-9]{32}$/.test(page)) return;
  const row = await notion<
    Apartment & { parent?: { data_source_id?: string } }
  >(e, "pages/" + page, undefined, "GET");
  if (
    row.archived ||
    row.in_trash ||
    compact(row.id) !== page ||
    compact(row.parent?.data_source_id ?? "") !== compact(e.NOTION_SOURCE) ||
    row.properties["Listing ID"]?.rich_text
      ?.map((p) => p.plain_text)
      .join("")
      .trim() !== listing
  )
    return;

  const url = row.properties.URL?.url;
  const original =
    url && url.length <= 1024 && URL.canParse(url) ? new URL(url) : undefined;
  let safe =
    original?.protocol === "https:" && !original.username && !original.password;
  if (safe && original && /^(idealista|fotocasa):/.test(listing)) {
    const [provider, id] = listing.split(":");
    safe =
      provider === "idealista"
        ? /^(?:www\.)?idealista\.com$/.test(original.hostname) &&
          /\/inmueble\/(\d+)\/?$/.exec(original.pathname)?.[1] === id
        : /^(?:www\.)?fotocasa\.es$/.test(original.hostname) &&
          /\/(\d+)\/d\/?$/.exec(original.pathname)?.[1] === id;
  }
  const notionPage = URL.canParse(row.url) ? new URL(row.url) : undefined;
  const notionUrl =
    notionPage &&
    /^https:\/\/(?:[\w-]+\.)*notion\.(?:so|com)\//i.test(row.url) &&
    compact(notionPage.pathname).endsWith(page) &&
    row.url.length <= 1024
      ? row.url
      : "https://www.notion.so/" + page;
  return {
    photo: coverPhoto(row),
    listing: safe ? url : undefined,
    notion: notionUrl,
  };
}
