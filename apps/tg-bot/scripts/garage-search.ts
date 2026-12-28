import { setTimeout as delay } from "node:timers/promises";
import { paymentRequest } from "@rentswoop/housing/rental-risk";
import { checkQuote } from "@rentswoop/housing/parking";
import {
  garageSearchUrl,
  pageContent,
  primaryIdentity,
  publicPage,
  words,
  type PageFetcher,
} from "./primary-page.ts";

export type GarageSearch = {
  area: string;
  rent: number;
  garage: "Unknown" | "Included" | "Extra" | "Conflict";
  parking?: number | null;
  fees?: number | null;
  budget?: number;
  search?: string;
  urls?: string[];
  /** A caller-supplied walking distance keyed by exact garage listing ID. */
  distanceMetres?: Record<string, number>;
  maxMetres?: number;
  vehicleHeightCm?: number;
  taxPercent?: number;
};

const maxOffers = 5;
const amount = (n: number) =>
  Number.isFinite(n) &&
  n >= 0 &&
  n <= 100000 &&
  Math.round(n * 100) / 100 === n;
const direct =
  /^https:\/\/www\.idealista\.com\/en\/inmueble\/([1-9]\d{0,19})\/$/;

function validate(q: GarageSearch) {
  if (
    !q ||
    typeof q.area !== "string" ||
    q.area.length > 100 ||
    !/\p{L}{2}/u.test(words(q.area)) ||
    !amount(q.rent) ||
    !q.rent ||
    !["Unknown", "Included", "Extra", "Conflict"].includes(q.garage) ||
    (q.parking != null && !amount(q.parking)) ||
    (q.fees != null && !amount(q.fees)) ||
    (q.budget !== undefined && (!amount(q.budget) || !q.budget)) ||
    (q.vehicleHeightCm !== undefined &&
      (!Number.isInteger(q.vehicleHeightCm) ||
        q.vehicleHeightCm < 1 ||
        q.vehicleHeightCm > 1000)) ||
    (q.taxPercent !== undefined &&
      (!amount(q.taxPercent) || !q.taxPercent || q.taxPercent > 100)) ||
    (q.maxMetres !== undefined &&
      (!Number.isInteger(q.maxMetres) || q.maxMetres < 1)) ||
    (q.search !== undefined &&
      (typeof q.search !== "string" ||
        q.search.length > 512 ||
        !garageSearchUrl.test(q.search))) ||
    (q.urls !== undefined &&
      (!Array.isArray(q.urls) ||
        q.urls.length > maxOffers ||
        q.urls.some((u) => typeof u !== "string" || !direct.test(u)))) ||
    (q.distanceMetres !== undefined &&
      (!q.distanceMetres ||
        typeof q.distanceMetres !== "object" ||
        Array.isArray(q.distanceMetres) ||
        Object.entries(q.distanceMetres).some(
          ([id, m]) => !/^\d{1,20}$/.test(id) || !Number.isFinite(m) || m < 0,
        )))
  )
    throw Error("Invalid garage search");
}

function offer(
  q: GarageSearch,
  source: string,
  page: ReturnType<typeof pageContent>,
  metres?: number,
) {
  const { title, terms, lead, links } = page;
  if (
    links.length !== 1 ||
    primaryIdentity(links[0]) !== primaryIdentity(source) ||
    !/\b(?:garage|parking space) for rent\b/.test(title) ||
    paymentRequest(terms) ||
    /\b(?:space for (?:a )?(?:motorbike|motorcycle|bike|moto)|(?:motorbike|motorcycle|bike) parking space|plaza (?:para |de )?moto)\b/.test(
      terms,
    ) ||
    /no longer published|advertiser has removed|suspicious listing|not available|unavailable|already rented|(?:motorcycles?|motorbikes?|bikes?|motos?) only|only for (?:motorcycles?|motorbikes?|bikes?|motos?)/.test(
      terms,
    )
  )
    return;
  const location = terms.match(/\blocation (.{1,350})/)?.[1] ?? "";
  if (
    !(" " + words(title + " " + location) + " ").includes(
      " " + words(q.area) + " ",
    )
  )
    return;
  const price =
    /(?:^|[^\d.,])(\d{1,4}(?:[.,]\d{1,2})?)\s*€\s*\/\s*month\b/.exec(lead);
  const monthly = Number(price?.[1].replace(",", "."));
  if (!amount(monthly) || monthly === 0) return;
  const extra =
    /\b(?:vat (?:is )?(?:excluded|not included|must be added)|(?:excluding|without|plus|does not include|not including) vat|iva no incluido|sin iva)\b|\+\s*(?:\d+%\s*)?(?:vat|iva)\b/.test(
      terms,
    );
  const included =
    /\b(?:vat (?:is )?included|(?<!not )including vat|includes vat|iva incluido)\b/.test(
      terms,
    );
  if (extra && included) return;
  const advertised =
    /(?:\+|plus)\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:vat|iva)\b/.exec(terms);
  const rate = advertised
    ? Number(advertised[1].replace(",", "."))
    : q.taxPercent;
  if (
    advertised &&
    (!rate || included || (q.taxPercent !== undefined && q.taxPercent !== rate))
  )
    return;
  const height =
    /\b(?:max(?:imum)?\.? height|height limit|altura m[aá]xima)\s*:?\s*(\d[.,]\d{1,2})\s*m\b/.exec(
      terms,
    );
  const cm = height
    ? Math.round(Number(height[1].replace(",", ".")) * 100)
    : undefined;
  if (cm === 0) return;
  const now = Date.now();
  const quote = checkQuote(
    {
      source,
      observed: new Date(now).toISOString(),
      monthly,
      tax: extra || advertised ? "extra" : included ? "included" : "unknown",
      taxPercent: extra || advertised ? rate : undefined,
      available:
        /\b(?:available immediately|available now|immediately available)\b/.test(
          terms,
        )
          ? true
          : null,
      vehicleFits: null,
      vehicleHeightCm: q.vehicleHeightCm,
      maxHeightCm: cm,
      access: /daytime only|no overnight|only during the day/.test(terms)
        ? "daytime"
        : /24[- ]hours? (?:access|a day)|access 24 hours/.test(terms)
          ? "full"
          : "unknown",
      overnightRequired: true,
    },
    now,
  );
  if (!quote.usable) return;
  const total =
    (Math.round(q.rent * 100) +
      Math.round((q.fees ?? 0) * 100) +
      Math.round(quote.quotedTotal * 100)) /
    100;
  const remaining =
    q.budget === undefined
      ? null
      : (Math.round(q.budget * 100) - Math.round(total * 100)) / 100;
  if (remaining !== null && remaining < 0) return;
  return {
    ...quote,
    total,
    remaining,
    lowerBound: q.fees == null || quote.taxUnknown,
    distanceMetres: metres ?? null,
    location: metres === undefined ? "district" : "distance",
    issues: [
      ...quote.issues,
      ...(metres === undefined ? ["confirm_distance"] : []),
      ...(/small car/.test(terms) ? ["small_car"] : []),
    ],
  };
}

export async function findGarages(
  q: GarageSearch,
  fetcher: PageFetcher = fetch,
) {
  validate(q);
  const offers: NonNullable<ReturnType<typeof offer>>[] = [];
  if (q.garage !== "Unknown" || q.parking != null)
    return { status: "skipped", offers };
  const urls = new Set(q.urls ?? []);
  let incomplete = false;
  if (q.search && urls.size < maxOffers) {
    const res = await publicPage(q.search, fetcher);
    if ("error" in res) {
      if (res.error.status === "Blocked") return { status: "blocked", offers };
      incomplete = true;
    } else {
      const discovery = pageContent(res.html);
      if (discovery.challenge) return { status: "blocked", offers };
      if (res.ok)
        for (const m of discovery.clean.matchAll(
          /<a\b[^<>]{0,2048}?\shref=["']\/(?:en\/)?inmueble\/([1-9]\d{0,19})\/["']/gi,
        )) {
          urls.add("https://www.idealista.com/en/inmueble/" + m[1] + "/");
          if (urls.size === maxOffers) break;
        }
      if (!res.ok || !urls.size) incomplete = true;
    }
  }
  let requested = !!q.search;
  for (const url of urls) {
    const metres = q.distanceMetres?.[direct.exec(url)![1]];
    if (metres !== undefined && metres > (q.maxMetres ?? 800)) continue;
    if (requested && fetcher === fetch) await delay(1100);
    requested = true;
    const res = await publicPage(url, fetcher);
    if ("error" in res) {
      if (res.error.status === "Blocked") return { status: "blocked", offers };
      incomplete = true;
      continue;
    }
    const page = pageContent(res.html);
    if (page.challenge) return { status: "blocked", offers };
    if (!res.ok) {
      incomplete = true;
      continue;
    }
    const value = offer(q, url, page, metres);
    if (value) offers.push(value);
  }
  offers.sort((a, b) => a.total - b.total);
  return {
    status: incomplete || !urls.size ? "incomplete" : "complete",
    offers,
  };
}

if (import.meta.main) {
  try {
    if (
      process.argv.length !== 3 ||
      process.argv[2] !== "--live" ||
      process.stdin.isTTY
    )
      throw Error();
    let input = "";
    for await (const chunk of process.stdin.setEncoding("utf8")) {
      input += chunk;
      if (input.length > 65536) throw Error();
    }
    console.log(JSON.stringify(await findGarages(JSON.parse(input))));
  } catch {
    console.error("Supply a valid private garage search on stdin with --live.");
    process.exitCode = 1;
  }
}
