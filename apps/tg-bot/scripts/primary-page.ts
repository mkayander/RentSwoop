import { paymentRequest } from "@rentswoop/housing/rental-risk";
import { rentalDetail } from "@rentswoop/housing";

export type PrimaryInput = {
  listing: string;
  url: string;
  rent: number;
  beds: number;
  /** A known locality, not the full listing title. */
  area: string;
};

export type PrimaryEvidence = {
  status: "Verified" | "Blocked" | "Removed" | "Conflict" | "Pending";
  reasons: string[];
  rent?: number;
  beds?: number;
};

const maxBytes = 4 * 1024 * 1024;

// Check the raw URL before fetch can normalize path traversal, credentials or ports.
export function primaryIdentity(url: string) {
  if (typeof url !== "string" || url.length > 512 || /\s/.test(url)) return;
  const idealista =
    /^https:\/\/(?:www\.)?idealista\.com\/(?:en\/)?inmueble\/([1-9]\d{0,19})\/?$/.exec(
      url,
    );
  if (idealista) return "idealista:" + idealista[1];
  const fotocasa =
    /^https:\/\/(?:www\.)?fotocasa\.es\/es\/alquiler\/vivienda\/(?:[a-z0-9-]+\/){1,6}([1-9]\d{0,19})\/d\/?$/.exec(
      url,
    );
  if (fotocasa) return "fotocasa:" + fotocasa[1];
  return rentalDetail(url)?.listing;
}

export function words(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function invalid(input: PrimaryInput) {
  return (
    !input ||
    !input.listing ||
    primaryIdentity(input.url) !== input.listing ||
    !Number.isFinite(input.rent) ||
    input.rent <= 0 ||
    !Number.isSafeInteger(input.beds) ||
    input.beds < 0 ||
    typeof input.area !== "string" ||
    input.area.length > 128 ||
    !/\p{L}{2}/u.test(words(input.area))
  );
}

function visible(source: string) {
  return source
    .replace(/<[^<>]*>/g, " ")
    .replace(/&(?:nbsp|ensp|thinsp);/gi, " ")
    .replace(/&euro;/gi, "€")
    .replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (_, code: string) => {
      const n =
        code[0].toLowerCase() === "x"
          ? parseInt(code.slice(1), 16)
          : Number(code);
      return n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    })
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function canonical(source: string) {
  const links: string[] = [];
  for (const [tag] of source.matchAll(/<link\b[^<>]{0,2048}>/gi)) {
    if (!/\srel\s*=\s*["']canonical["']/i.test(tag)) continue;
    links.push(/\shref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "");
  }
  return links;
}

const hold = (
  status: PrimaryEvidence["status"],
  reason: string,
): PrimaryEvidence => ({ status, reasons: [reason] });

export function pageContent(html: string) {
  const clean = html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|svg|header|footer|nav)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
    " ",
  );
  const title = visible(
    /<title\b[^<>]*>([\s\S]*?)<\/title>/i.exec(clean)?.[1] ?? "",
  );
  const body = visible(clean.replace(/<head\b[^<>]*>[\s\S]*?<\/head>/i, " "));
  const terms = (title + " " + body.slice(0, 7000))
    .split(
      /(?:similar listings|anuncios similares|otros inmuebles|te recomendamos|contacta con el anunciante)/,
      1,
    )[0]
    .trim();
  const lead = terms.slice(0, 800);
  const challenge =
    /captcha|verify you are human|access denied|just a moment|acceso denegado|verifica que eres humano/.test(
      lead,
    );

  const links = canonical(clean);
  return { clean, title, terms, lead, links, challenge };
}

// This establishes a publication only. Availability, applicant acceptance and
// the right to occupy the property as a primary residence need other evidence.
export function parsePage(input: PrimaryInput, html: string): PrimaryEvidence {
  if (invalid(input)) return hold("Conflict", "input");
  if (typeof html !== "string" || Buffer.byteLength(html) > maxBytes)
    return hold("Pending", "body");

  const { title, terms, lead, links, challenge } = pageContent(html);
  if (challenge) return hold("Blocked", "challenge");
  if (
    links.length > 1 ||
    (links.length && primaryIdentity(links[0]) !== input.listing)
  )
    return hold("Conflict", "identity");

  // Idealista can return a tombstone without a canonical link on HTTP 404.
  const tombstone = /listing (?:reference:? )?(\d+)\b/.exec(lead);
  const bound =
    links.length === 1 ||
    (tombstone && "idealista:" + tombstone[1] === input.listing);
  if (bound && /suspicious listing|anuncio sospechoso/.test(lead))
    return hold("Removed", "suspicious");
  if (
    bound &&
    /no longer published|advertiser has removed|anuncio (?:ha sido (?:retirado|eliminado)|ya no est[aá] disponible|desactivado)|inmueble ya no est[aá] disponible/.test(
      lead,
    )
  )
    return hold("Removed", "withdrawn");
  if (!links.length) return hold("Pending", "canonical");
  if (
    !/\b(?:for rent|alquiler|lloguer)\b/.test(title) ||
    /\b(?:for sale|en venta|garaje|garage|parking space|habitaci[oó]n en alquiler|room for rent)\b/.test(
      title,
    )
  )
    return hold("Pending", "rental");

  // Use only the detail header. Never mine recommendation cards for a missing field.
  const header = lead.split(
    /(?:descripci[oó]n|property description|caracter[ií]sticas)/,
    1,
  )[0];
  const locality = (" " + words(header) + " ").includes(
    " " + words(input.area) + " ",
  );
  const price =
    /(?:^|[^\d.,])(\d{1,3}(?:[., ]\d{3})+|\d{1,7})\s*€\s*\/\s*(?:month|mes)\b/.exec(
      header,
    );
  const rooms =
    /\b(\d{1,2})\s*(?:beds?|bedrooms?|habs?|habitacion(?:es)?|habitación|dormitorios?)\b/.exec(
      header,
    );
  const rent = price ? Number(price[1].replace(/[,. ]/g, "")) : undefined;
  const beds = rooms ? Number(rooms[1]) : undefined;
  const reasons: string[] = [];
  if (!locality) reasons.push("area");
  if (rent !== undefined && rent !== input.rent) reasons.push("rent");
  if (beds !== undefined && beds !== input.beds) reasons.push("beds");
  if (
    /\b(?:alquiler (?:de temporada|temporal)|alquila por temporada|seasonal (?:rent|lease)|temporary (?:rental|lease)|lloguer de temporada|justificante de temporalidad)\b/.test(
      terms,
    )
  )
    reasons.push("seasonal");
  if (
    /\b(?:no se (?:aceptan|admiten|permiten) (?:animales|mascotas)|(?:mascotas|animales):? no|no pets|pets (?:are )?not allowed)\b/.test(
      terms,
    )
  )
    reasons.push("pet_ban");
  if (paymentRequest(terms)) reasons.push("viewing_payment");
  if (reasons.length) return { status: "Conflict", reasons, rent, beds };
  if (rent === undefined || beds === undefined)
    return hold("Pending", "details");
  return { status: "Verified", reasons, rent, beds };
}

type PageRequest = {
  redirect: "manual";
  credentials: "omit";
  signal: AbortSignal;
};

export type PageFetcher = (url: string, init: PageRequest) => Promise<Response>;
export const garageSearchUrl =
  /^https:\/\/www\.idealista\.com\/alquiler-garajes\/(?:[a-z0-9-]+\/){1,6}$/;

export async function publicPage(
  url: string,
  fetcher: PageFetcher,
): Promise<{ html: string; ok: boolean } | { error: PrimaryEvidence }> {
  if (
    !primaryIdentity(url) &&
    !(url.length <= 512 && garageSearchUrl.test(url))
  )
    return { error: hold("Conflict", "input") };
  try {
    const response = await fetcher(url, {
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(12000),
    });
    if ([401, 403, 407, 429, 451].includes(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      return { error: hold("Blocked", "denied") };
    }
    if (
      response.redirected ||
      (response.url && response.url !== url) ||
      ![200, 404, 410, 503].includes(response.status) ||
      !/^text\/html\b/i.test(response.headers.get("content-type") ?? "") ||
      !response.body
    ) {
      await response.body?.cancel().catch(() => undefined);
      return { error: hold("Pending", "response") };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { error: hold("Pending", "body") };
      }
      chunks.push(value);
    }
    const html = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
    if (response.status === 503)
      return {
        error: pageContent(html).challenge
          ? hold("Blocked", "challenge")
          : hold("Pending", "response"),
      };
    return { html, ok: response.ok };
  } catch {
    return { error: hold("Pending", "network") };
  }
}
export async function verifyPage(
  input: PrimaryInput,
  fetcher: PageFetcher = fetch,
): Promise<PrimaryEvidence> {
  if (invalid(input)) return hold("Conflict", "input");
  const page = await publicPage(input.url, fetcher);
  if ("error" in page) return page.error;
  const result = parsePage(input, page.html);
  if (!page.ok && !["Blocked", "Removed"].includes(result.status))
    return hold("Pending", "response");
  return result;
}
