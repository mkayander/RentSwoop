import {
  rentalDetail,
  validPortalPair,
  type Apartment,
} from "@rentswoop/housing";
import { notion, type Env } from "./transport.ts";

export function coverPhoto(row: Apartment) {
  const url = row.properties["Photo URL"]?.url;
  const id = row.properties["Listing ID"]?.rich_text
    ?.map((part) => part.plain_text)
    .join("");
  if (typeof url !== "string" || url.length > 1024 || url.includes(".."))
    return;
  if (
    id?.startsWith("idealista:") &&
    /^https:\/\/img\d+\.idealista\.com\/blur\/[\w./-]+\.jpe?g$/i.test(url)
  )
    return url;
  if (!id || !/^fotocasa:[1-9]\d*$/.test(id)) return;
  // Match the raw input so URL normalization cannot erase traversal or ports.
  const match =
    /^https:\/\/static\.fotocasa\.es\/images\/(?:ads\/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|anuncio\/(\d{4})\/(\d{2})\/(\d{2})\/([1-9]\d*)\/[1-9]\d*\.jpg)\?rule=(?:web_(\d{1,4})x(\d{1,4})_jpg_(\d{1,3})|f_640x480_jpg_70)$/i.exec(
      url,
    );
  if (!match) return;
  const [, year, month, day, listing, width, height, quality] = match;
  if (
    width &&
    !(
      +width >= 1 &&
      +width <= 4096 &&
      +height >= 1 &&
      +height <= 4096 &&
      +quality >= 1 &&
      +quality <= 100
    )
  )
    return;
  if (listing) {
    const date = [year, month, day].join("-");
    if (
      id !== "fotocasa:" + listing ||
      +year < 1 ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      return;
  }
  return url;
}

const compact = (id: string) => id.replaceAll("-", "").toLowerCase();

// The saved review is authoritative. Enrich it only from the same source,
// page and listing, including when a user opens an older batch.
export async function reviewMedia(e: Env, page: string, listing: string) {
  if (!/^[a-f0-9]{32}$/.test(page)) return;
  if (e.catalog) {
    const row = (await e.catalog.read()).rows.find(
      (r) => compact(r.id) === page,
    );
    if (
      !row ||
      row.archived ||
      row.in_trash ||
      row.properties["Listing ID"]?.rich_text
        ?.map((p) => p.plain_text)
        .join("")
        .trim() !== listing
    )
      return;
    return listingMedia(row, page, listing);
  }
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

  return listingMedia(row, page, listing);
}
export function listingMedia(row: Apartment, page: string, listing: string) {
  const url = row.properties.URL?.url;
  const original =
    url && url.length <= 1024 && URL.canParse(url) ? new URL(url) : undefined;
  let safe =
    validPortalPair(listing, url ?? "") &&
    original?.protocol === "https:" &&
    !original.username &&
    !original.password;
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

// Accept only public detail pages. Never fetch reviewer-supplied URLs or
// forward arbitrary hosts, account actions, redirects or tracking parameters.
const providers: [string, RegExp][] = [
  [
    "Milanuncios",
    /^https:\/\/(?:www\.)?milanuncios\.com\/alquiler-[\w%-]+\/[\w-]+-\d+\.htm$/i,
  ],
  [
    "Kelify",
    /^https:\/\/(?:www\.)?kelify\.com\/alquiler\/(?:[\w-]+\/)+[\w-]+$/i,
  ],
  ["Alquio", /^https:\/\/(?:www\.)?alquio\.es\/(?:es\/)?properties\/\d+\/?$/i],
  [
    "Idealista",
    /^https:\/\/(?:www\.)?idealista\.com\/(?:en\/)?inmueble\/\d+\/?$/i,
  ],
  [
    "Fotocasa",
    /^https:\/\/(?:www\.)?fotocasa\.es\/(?:es\/alquiler|en\/rental)\/[\w/-]+\/\d+\/d\/?$/i,
  ],
  [
    "iProWalia",
    /^https:\/\/portal\.iprowalia\.com\/propiedad\/[\w-]+-\d+\/?$/i,
  ],
];

export function reviewSources(note: string, listing: string) {
  const sources = new Map<string, string>();
  const lines: string[] = [];
  for (const line of note.split(/\r?\n/)) {
    const marker = /^\s*(?:Источник|Source)\s*:\s*(.*)$/i.exec(line);
    if (!marker) {
      lines.push(line);
      continue;
    }
    const url = marker[1].trim();
    if (url.length > 512 || /%(?!7c)/i.test(url) || sources.size >= 2) continue;
    const detail = rentalDetail(url);
    if (detail && listing.startsWith(detail.provider + ":")) continue;
    const provider = detail
      ? detail.provider === "habitaclia"
        ? "Habitaclia"
        : "Yaencontre"
      : providers.find(([, pattern]) => pattern.test(url))?.[0];
    if (!provider || sources.has(provider)) continue;
    const [original, id] = listing.split(":");
    if (original === provider.toLowerCase() && url.split("/").includes(id))
      continue;
    sources.set(provider, url);
  }
  return {
    body: lines.join("\n").trim(),
    sources: Array.from(sources, ([text, url]) => ({
      text: "🔗 " + text,
      url,
    })),
  };
}
