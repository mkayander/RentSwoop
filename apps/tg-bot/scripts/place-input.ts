import type { Geocoder } from "./geocoder.ts";
import type { Apartment } from "@rentswoop/housing";
import { primaryIdentity, words } from "./primary-page.ts";

export type PlaceInput = {
  city: string;
  source: "provider_display" | "portal_url" | "notes" | "supplied";
} & (
  | { kind: "address"; street: string; number: string }
  | { kind: "street"; street: string }
  | { kind: "area"; name: string; precision: "neighborhood" | "district" }
);
type Source = PlaceInput["source"];
const names = (s: string) =>
  new Map(s.split("|").map((name) => [words(name), name]));
const cities = names(
  "Barcelona|Badalona|Santa Coloma de Gramenet|Sant Adrià de Besòs|L’Hospitalet de Llobregat|El Prat de Llobregat|Castelldefels|Gavà|Viladecans|Mataró|Montgat|Cornellà de Llobregat|Sant Feliu de Llobregat|Sant Joan Despí|Esplugues de Llobregat|Sant Just Desvern|Sant Boi de Llobregat|Sant Cugat del Vallès|Montcada i Reixac|Tiana|El Masnou|Premià de Mar|Vilassar de Mar|Sabadell|Terrassa|Rubí|Cerdanyola del Vallès|Molins de Rei|Sant Vicenç dels Horts|Montmeló|Martorell|Granollers|Sant Quirze del Vallès|Sitges|Vilanova i la Geltrú",
);
cities.set("barcelona capital", "Barcelona");
cities.set("hospitalet de llobregat", "L’Hospitalet de Llobregat");
cities.set("l hospitalet", "L’Hospitalet de Llobregat");
cities.set("sant boi", "Sant Boi de Llobregat");
const districts = names(
  "Ciutat Vella|Eixample|Sants-Montjuïc|Les Corts|Sarrià-Sant Gervasi|Gràcia|Horta-Guinardó|Nou Barris|Sant Andreu|Sant Martí",
);
const neighborhoods = names(
  "El Born|Poblenou|El Poblenou|El Clot|Barceloneta|La Barceloneta|Gòtic|El Gòtic|Sant Antoni|Fort Pienc|El Fort Pienc|Dreta de l’Eixample|La Dreta de l’Eixample|La Nova Esquerra de l’Eixample|L’Antiga Esquerra de l’Eixample|Vila de Gràcia|La Vila de Gràcia|Sagrada Família|La Sagrada Família|El Raval|Sants|La Sagrera|Diagonal Mar|La Vila Olímpica del Poblenou|El Camp de l’Arpa del Clot|El Parc i la Llacuna del Poblenou|El Besòs i el Maresme|La Verneda i la Pau|Sant Martí de Provençals|Provençals del Poblenou|El Poble-sec|El Baix Guinardó|El Guinardó|El Carmel|El Coll|La Salut|Horta|El Putxet i el Farró|Sant Gervasi - Galvany|Sant Gervasi - la Bonanova|La Bordeta|La Marina de Port|Sants-Badal|Hostafrancs|Sarrià|Pedralbes|Vallcarca i els Penitents|El Camp d’en Grassot i Gràcia Nova|La Satalia|Sant Pere, Santa Caterina i la Ribera",
);
neighborhoods.set("gracia nova", "El Camp d’en Grassot i Gràcia Nova");
const plain = (s: string) => s.length <= 100 && /^[\p{L} .’'()-]+$/u.test(s);
function municipality(s: string) {
  const name = s.trim().replace(/^08\d{3} +/, "");
  if (plain(name)) return cities.get(words(name));
}
const streetKind =
  /^(?:(?:carrer|calle|avenida|avinguda|passeig|paseo|rambla|plaça|plaza|passatge|pasaje|ronda|via|camí|camino|travessera|travessia|carretera|gran via|baixada|passeig|costa|avda\.?|av\.|c\.|pl\.) +|c\/ *)/iu;
const marketing =
  /\b(?:piso|atico|estrenar|anuncio|departamento|apartamento|duplex|alquiler|vivienda|estudio|loft|luminoso|bonito|nuevo|reformado|habitaciones|dormitorios|planta|bedroom|apartment|flat|rent|euros|ref|inmueble|aproximad[oa]|aprox|aproximada|near|cerca|frente|junto|zona|metros|habitacion|hab|parking|garaje|puerta|escalera|desconocido)\b/u;
function address(
  raw: string,
  city: string,
  source: Source,
  explicit = false,
): PlaceInput | undefined {
  if (raw.length > 130) return;
  const numbered = /^(.+?)(?:, *| +)(?:n[º°.]? *)?([1-9]\d{0,3}[a-z]?)$/iu.exec(
    raw.trim(),
  );
  const street = (numbered?.[1] ?? raw).trim();
  const body = street.replace(streetKind, "").trim();
  if (
    !plain(body) ||
    !/\p{L}{2}/u.test(body) ||
    marketing.test(words(street)) ||
    /^(?:de|del|dels|de la|la|el|no)$/iu.test(body) ||
    /[-(]$/.test(street)
  )
    return;
  if (!explicit && !streetKind.test(street) && !numbered) return;
  if (cities.has(words(street))) return;
  return numbered
    ? {
        kind: "address",
        street,
        number: numbered[2].toUpperCase(),
        city,
        source,
      }
    : { kind: "street", street, city, source };
}
function area(
  raw: string,
  city: string,
  source: Source,
  precision?: "neighborhood" | "district",
): PlaceInput | undefined {
  if (!plain(raw) || marketing.test(words(raw)) || cities.has(words(raw)))
    return;
  const id = words(raw);
  const district = city === "Barcelona" ? districts.get(id) : undefined;
  const name =
    district ?? (city === "Barcelona" ? neighborhoods.get(id) : undefined);
  if (name)
    return {
      kind: "area",
      name,
      precision: district ? "district" : "neighborhood",
      city,
      source,
    };
  if (precision && id.length > 1)
    return { kind: "area", name: raw.trim(), precision, city, source };
}
function location(
  raw: string,
  source: Source,
  label = "location",
): PlaceInput | undefined {
  const parts = raw.split(",").map((x) => x.trim());
  const city = municipality(parts.pop() ?? "");
  if (!city || !parts.length) return;
  const rest = parts.join(", ");
  if (["district", "distrito", "districte"].includes(label))
    return area(rest, city, source, "district");
  if (
    ["neighborhood", "neighbourhood", "barrio", "barri", "район"].includes(
      label,
    )
  )
    return area(rest, city, source, "neighborhood");
  return (
    address(rest, city, source, label !== "location") ??
    area(rest, city, source)
  );
}
function suppliedPlace(
  value: unknown,
  listing: string,
): PlaceInput | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.listing !== listing ||
    typeof v.url !== "string" ||
    primaryIdentity(v.url) !== listing ||
    Object.keys(v).some(
      (k) =>
        ![
          "listing",
          "url",
          "city",
          "street",
          "number",
          "location",
          "neighborhood",
          "district",
        ].includes(k),
    )
  )
    return;
  if (
    ["street", "location", "neighborhood", "district"].filter(
      (k) => v[k] !== undefined,
    ).length !== 1
  )
    return;
  if (
    typeof v.location === "string" &&
    v.city === undefined &&
    v.number === undefined
  )
    return location(v.location, "supplied");
  if (typeof v.city !== "string") return;
  const city = municipality(v.city);
  if (!city) return;
  if (typeof v.street === "string") {
    if (v.number === undefined)
      return address(v.street, city, "supplied", true);
    if (
      (typeof v.number !== "string" && typeof v.number !== "number") ||
      !/^[1-9]\d{0,3}[a-z]?$/i.test(String(v.number))
    )
      return;
    return address(v.street + ", " + String(v.number), city, "supplied", true);
  }
  if (v.number !== undefined) return;
  if (typeof v.neighborhood === "string")
    return area(v.neighborhood, city, "supplied", "neighborhood");
  if (typeof v.district === "string")
    return area(v.district, city, "supplied", "district");
}
function display(raw: string): PlaceInput[] {
  // The importer separates an address, locality and optional metadata with middots.
  // Ignore free-form promotional titles and never guess a city from a street.
  const parts = raw.split(" · ");
  if (parts.length < 2 || parts.length > 4 || raw.length > 300) return [];
  const locality = parts
    .slice(1)
    .flatMap((s) => s.split(","))
    .map((s) => s.trim());
  const matches = locality.map(municipality).filter((x) => x !== undefined);
  if (matches.length !== 1) return [];
  const city = matches[0];
  const point = address(parts[0], city, "provider_display");
  const areas = [...locality, parts[0]]
    .map((s) => area(s, city, "provider_display"))
    .filter((x) => x !== undefined);
  // A city-qualified locality field is eligible only for a separate, exact
  // municipal lookup. A partial or unmatched name must stay unresolved.
  if (!areas.length) {
    const district = parts
      .slice(1)
      .map((s) => s.split(",").map((x) => x.trim()))
      .find((a) => a.length === 2 && municipality(a[1]) === city)?.[0];
    if (district && !streetKind.test(district)) {
      const local = area(district, city, "provider_display", "neighborhood");
      if (local) areas.push(local);
    }
  }
  return point ? [point, ...areas] : areas;
}
// Indexed lookup for importer slots. Never search arbitrary notes or ad copy.
// City-less records need a unique street and locality pair in the local index.
function localDisplay(
  raw: string,
  g: Geocoder,
  portalCity?: string,
): PlaceInput[] {
  if (raw.length > 300) return [];
  const parts = raw.split(" · ");
  if (parts.length < 2 || parts.length > 4) return [];
  const fields = parts.flatMap((s) => s.split(",").map((t) => t.trim()));
  const source = "provider_display";
  const locality = parts[1].trim();
  const harbor = /^(?:badalona port|port de badalona)$/.test(words(locality));
  if (harbor) fields.push("Badalona", "Port");
  // A neighborhood can share its name with another municipality. Respect
  // the city slot in "area, city" while rejecting contradictory town names.
  const tail = municipality(locality.split(",").at(-1) ?? "");
  const town = (s: string) => {
    const known = municipality(s);
    if (known || !plain(s)) return known;
    if (tail && g.area(s, "neighborhood", tail)) return;
    return g.area(s, "municipality")?.name;
  };
  const declared = new Set(
    fields
      .map(town)
      .filter((x) => x !== undefined)
      .map((s) => municipality(s) ?? s),
  );
  // A verified URL can supply a missing city. An unrecognized locality
  // after an address could instead be a different town.
  if (
    !declared.size &&
    portalCity &&
    address(parts[0], portalCity, source) &&
    !/^\d/.test(locality) &&
    !g.area(locality, undefined, portalCity)
  )
    return [];
  if (portalCity) declared.add(portalCity);
  if (declared.size > 1) return [];
  const city = [...declared][0];
  if (!city) {
    if (
      !g.municipalities?.length ||
      parts[1].includes(",") ||
      !plain(parts[1]) ||
      parts.slice(2).some((t) => !/^\d/.test(t))
    )
      return [];
    const label = parts[1].trim();
    if (
      /^(centre|centro|port|unknown|district|zona)$/i.test(label) ||
      marketing.test(words(label))
    )
      return [];
    const matches: PlaceInput[] = [];
    for (const town of g.municipalities) {
      const road = address(parts[0], town, source, true);
      if (!road || road.kind === "area") continue;
      const street = g.street(road.street, town);
      const zone = g.area(label, undefined, town);
      if (!street || !zone) continue;
      if (
        Math.hypot(
          (zone.latitude - street.latitude) * 111400,
          (zone.longitude - street.longitude) * 84500,
        ) >
        street.radius + zone.radius
      )
        continue;
      // Do not infer a building or narrow a long street to an invented point.
      matches.push({ kind: "street", city: town, street: road.street, source });
    }
    return matches.length === 1 ? matches : [];
  }
  const candidates: PlaceInput[] = [];
  if (!town(parts[0])) {
    const point = address(parts[0], city, source);
    if (point) candidates.push(point);
  }
  if (
    parts.length >= 3 &&
    streetKind.test(locality) &&
    !parts[1].includes(",") &&
    parts[2].split(",").some((token) => town(token.trim()) === city)
  ) {
    const road = address(locality, city, source);
    if (road) candidates.push(road);
  }
  for (const field of fields) {
    if (town(field) || streetKind.test(field)) continue;
    const label = field
      .replace(/[–—]/g, "-")
      .replace(/^(?:barri|barrio|distrito|districte|district) (?:de )?/iu, "");
    const local = area(label, city, source, "neighborhood");
    if (!local || local.kind !== "area") continue;
    const hit = g.area(local.name, local.precision, city);
    if (hit && words(hit.name) !== words(city)) candidates.push(local);
  }
  // Bare street names are eligible only in the importer’s street · area, city
  // form. Do not read a metadata field as a street or infer a number.
  const pair = locality.split(",").map((x) => x.trim());
  if (
    !candidates.length &&
    pair.length === 2 &&
    town(pair[1]) === city &&
    plain(pair[0]) &&
    !town(parts[0]) &&
    !marketing.test(words(pair[0]))
  ) {
    const road = address(parts[0], city, source, true);
    if (road?.kind === "street" && g.street(road.street, city))
      candidates.push(road);
  }
  return candidates;
}
function streetKey(s: string) {
  return words(s.replace(streetKind, "")).replace(
    /^(?:de la |de l |de |del |dels |d )/,
    "",
  );
}

/** Private candidate inputs, never coordinates. Always require a unique exact
 * local dataset match in the declared municipality before using one. */
export function placeInputs(
  row: Apartment,
  supplied?: unknown,
  index?: Geocoder,
): PlaceInput[] {
  const p = row.properties;
  const text = (k: string) =>
    p[k]?.rich_text
      ?.map((t) => t.plain_text)
      .join("")
      .trim() ?? "";
  const listing = text("Listing ID"),
    url = p.URL?.url ?? "";
  if (
    !listing ||
    primaryIdentity(url) !== listing ||
    row.archived ||
    row.in_trash
  )
    return [];
  const candidates: PlaceInput[] = [];
  if (supplied !== undefined) {
    const point = suppliedPlace(supplied, listing);
    if (!point) return [];
    candidates.push(point);
  }
  const notes = text("Notes");
  if (
    notes.length > 40000 ||
    /(?:location|district|address|район|адрес)\s+(?:conflict|disputed|конфликт)/iu.test(
      notes,
    )
  )
    return [];
  for (const line of notes.split(/\r?\n/)) {
    const label =
      /^\s*(address|dirección|direccion|adreça|адрес|ubicación|location|neighbou?rhood|district|distrito|districte|barrio|barri|район)\s*[:=]\s*(.+?)\s*$/iu.exec(
        line,
      );
    if (!label) continue;
    const point = location(label[2], "notes", label[1].toLowerCase());
    if (!point) return [];
    candidates.push(point);
  }
  const raw = p.Apartment?.title?.map((t) => t.plain_text).join("") ?? "";
  const path = new URL(url).pathname.split("/").filter(Boolean);
  const slug = listing.startsWith("habitaclia:")
    ? path.at(-3)
    : listing.startsWith("fotocasa:")
      ? path[3]
      : undefined;
  const city = slug ? municipality(slug.replaceAll("-", " ")) : undefined;
  candidates.push(...(index ? localDisplay(raw, index, city) : display(raw)));
  if (city && candidates.some((x) => x.city !== city)) return [];
  if (listing.startsWith("habitaclia:") && city === "Barcelona") {
    const candidate = area(path.at(-4) ?? "", city, "portal_url");
    if (candidate) candidates.push(candidate);
  }
  if (new Set(candidates.map((x) => x.city)).size > 1) return [];
  const streets = candidates.filter((x) => x.kind !== "area");
  if (
    new Set(streets.map((x) => streetKey(x.street))).size > 1 ||
    new Set(streets.filter((x) => x.kind === "address").map((x) => x.number))
      .size > 1
  )
    return [];
  const result: PlaceInput[] = [];
  const best = streets.find((x) => x.kind === "address") ?? streets[0];
  if (best) result.push(best);
  for (const precision of ["neighborhood", "district"]) {
    const areas = candidates.filter(
      (x) => x.kind === "area" && x.precision === precision,
    );
    if (
      new Set(areas.map((x) => (x.kind === "area" ? words(x.name) : ""))).size >
      1
    )
      return [];
    if (areas[0]) result.push(areas[0]);
  }
  return result;
}
export function placeInput(
  row: Apartment,
  supplied?: unknown,
): PlaceInput | undefined {
  return placeInputs(row, supplied)[0];
}
