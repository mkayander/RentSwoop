import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type GeoMatch = {
  precision: "building" | "street" | "area";
  latitude: number;
  longitude: number;
  name: string;
  source: string;
  observed: string;
  radius: number;
};
export type Geocoder = {
  municipalities?: string[];
  exact: (street: string, number?: string, city?: string) => GeoMatch | null;
  street: (street: string, city?: string) => GeoMatch | null;
  area: (
    name: string,
    precision?: "neighborhood" | "district" | "municipality",
    city?: string,
  ) => GeoMatch | null;
};
type Box = {
  name: string;
  source: string;
  west: number;
  east: number;
  north: number;
  south: number;
};
type Street = {
  bounds: Box;
  doors: Map<string, readonly [number, number, string?] | null>;
};
const municipal = "Ajuntament de Barcelona · Open Data BCN 2024-11-12";
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[.’'·/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const article = (s: string) => s.replace(/^(?:el|la|els|les|l) /, "");
const town = (s: string) => article(fold(s));
const types: Record<string, string> = {
  c: "carrer",
  calle: "carrer",
  av: "avinguda",
  avda: "avinguda",
  avenida: "avinguda",
  pg: "passeig",
  paseo: "passeig",
  pso: "passeig",
  pl: "placa",
  plaza: "placa",
  ptge: "passatge",
  pasaje: "passatge",
  rda: "ronda",
  rbla: "rambla",
  ctra: "carretera",
  camino: "cami",
  pas: "passeig",
  travesera: "travessera",
  travesia: "travessia",
};
function streetName(name: string) {
  const key = fold(name).replace(/^\S+/, (prefix) =>
    Object.hasOwn(types, prefix) ? types[prefix] : prefix,
  );
  return key.replace(
    /^(carrer|avinguda|passeig|placa|passatge|ronda|rambla|carretera|cami|travessera|travessia|via|baixada) (?:de |del |d |dels )?(?:la |l |les |els )?/,
    "$1 ",
  );
}
const bare = (key: string) =>
  key.replace(
    /^(?:carrer|avinguda|passeig|placa|passatge|ronda|rambla|carretera|cami|travessera|travessia|via|baixada) /,
    "",
  );
function door(number: string) {
  return /^\s*0*(\d{1,4})\s*([a-z]?)\s*$/i
    .exec(number)
    ?.slice(1)
    .join("")
    .toUpperCase();
}
function alias<T>(map: Map<string, T | null>, key: string, value: T) {
  if (!map.has(key)) map.set(key, value);
  else if (map.get(key) !== value) map.set(key, null);
}
function box(name: string, source: string): Box {
  return {
    name,
    source,
    west: Infinity,
    east: -Infinity,
    north: -Infinity,
    south: Infinity,
  };
}
function include(b: Box, x: number, y: number) {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 1.4 ||
    x > 3 ||
    y < 41 ||
    y > 42
  )
    throw Error("Invalid coordinate");
  b.west = Math.min(b.west, x);
  b.east = Math.max(b.east, x);
  b.south = Math.min(b.south, y);
  b.north = Math.max(b.north, y);
}
function csv(text: string) {
  return text
    .trimEnd()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.slice(1, -1).split('","'));
}
type Tables = {
  streets: string;
  areas: string;
  addresses: string;
  metro?: string;
  cnig?: string;
};
export function buildGeocoder(tables: Tables, now = new Date()): Geocoder {
  const observed = now.toISOString();
  const streets = new Map<string, Street | null>();
  const byId = new Map<string, Street>();
  const neighborhoods = new Map<string, Box | null>();
  const districts = new Map<string, Box | null>();
  const municipalities = new Map<string, Box>();
  const localities = new Map<string, Box | null>();
  const zones = new Map<string, [Box, Box]>();
  const city = "barcelona";
  function create(
    id: string,
    name: string,
    source: string,
    location: string,
    index = streets,
  ) {
    const value = {
      bounds: box(name, source),
      doors: new Map<string, readonly [number, number, string?] | null>(),
    };
    byId.set(id, value);
    const key = streetName(name);
    for (const variant of [key, bare(key)])
      alias(index, location + "|" + variant, value);
    return value;
  }
  function add(s: Street, num: string, x: number, y: number, postal?: string) {
    include(s.bounds, x, y);
    const key = door(num);
    if (!key) return;
    const existing = s.doors.get(key);
    if (existing === undefined) s.doors.set(key, [x, y, postal]);
    else if (existing && (existing[0] !== x || existing[1] !== y))
      s.doors.set(key, null);
  }
  for (const [id, , , , name] of csv(tables.streets))
    create(id, name, municipal, city);
  for (const [, district, id, name] of csv(tables.areas)) {
    const key = fold(district);
    const d = districts.get(key) ?? box(district, municipal);
    districts.set(key, d);
    const n = box(name, municipal);
    const label = article(fold(name));
    alias(neighborhoods, label, n);
    if (label === "barri gotic") alias(neighborhoods, "gotic", n);
    if (label === "diagonal mar i el front maritim del poblenou")
      alias(neighborhoods, "diagonal mar", n);
    if (label === "sant pere, santa caterina i la ribera")
      alias(neighborhoods, "born", n);
    zones.set(id, [n, d]);
  }
  for (const r of csv(tables.addresses)) {
    const x = Number(r[13]),
      y = Number(r[14]);
    const s = byId.get(r[0]);
    if (s && r[3] !== "3")
      add(s, String(Number(r[1])) + r[2], x, y, "080" + r[8]);
    for (const area of zones.get(r[5]) ?? []) include(area, x, y);
  }
  if (tables.metro) {
    const [header, ...lines] = tables.metro.trimEnd().split("\n");
    const { osm: stamp, zones: metroZones = [] } = JSON.parse(header);
    if (
      typeof stamp !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp) ||
      !Number.isFinite(Date.parse(stamp))
    )
      throw Error("Invalid OSM edition");
    const source = "© OpenStreetMap contributors · " + stamp.slice(0, 10);
    for (const entry of metroZones) {
      if (!Array.isArray(entry) || entry.length !== 6)
        throw Error("Invalid OSM zone");
      const [location, name, x1, y1, x2, y2] = entry;
      if (
        ![location, name].every(
          (v) =>
            typeof v === "string" && v.length < 220 && !/[\p{Cc}|<>]/u.test(v),
        )
      )
        continue;
      const key = town(location) + "|" + article(fold(name));
      const b = box(name, source);
      include(b, x1, y1);
      include(b, x2, y2);
      const old = localities.get(key);
      // An administrative polygon supersedes a matching OSM label point.
      if (old && old.west !== old.east && x1 === x2) continue;
      if (old && old.west === old.east && x1 !== x2) localities.set(key, b);
      else alias(localities, key, b);
    }
    // Port is a named waterfront locality in Badalona. The mapped marina
    // extent supplies an area reference only, with a conservative buffer.
    // © OpenStreetMap contributors, way 349432696, 2026-12-28.
    if (!localities.has("badalona|port")) {
      const port = box(
        "Port de Badalona",
        "© OpenStreetMap contributors · 2026-12-28",
      );
      include(port, 2.241742, 41.4343693);
      localities.set("badalona|port", port);
    }
    for (const line of lines) {
      const row = JSON.parse(line);
      if (
        !Array.isArray(row) ||
        row.length !== 5 ||
        !row.slice(0, 3).every((v) => typeof v === "string" && v.length < 220)
      )
        throw Error("Invalid metro address");
      const [location, name, number, x, y] = row;
      if (row.slice(0, 3).some((value) => /[\p{Cc}|<>]/u.test(value))) continue;
      const key = town(location);
      if (!name) {
        const b = municipalities.get(key) ?? box(location, source);
        municipalities.set(key, b);
        include(b, x, y);
      } else if (key !== city) {
        const id = key + "|" + fold(name);
        const s = byId.get(id) ?? create(id, name, source, key);
        add(s, number, x, y);
      }
    }
  }
  // Separate index, so a new alias cannot displace an existing municipal or OSM match.
  const fallback = new Map<string, Street | null>();
  if (tables.cnig) {
    const source = "CartoCiudad · SCNE via OpenAddresses / Overture 2026-12-16";
    for (const line of tables.cnig.trimEnd().split("\n")) {
      const row = JSON.parse(line);
      if (
        !Array.isArray(row) ||
        row.length !== 6 ||
        !row
          .slice(0, 3)
          .every(
            (v) => typeof v === "string" && v.length > 0 && v.length <= 200,
          ) ||
        !/^08\d{3}$/.test(row[5])
      )
        throw Error("Invalid CartoCiudad address");
      const [location, name, number, x, y, postal] = row;
      if (/[\p{Cc}<>|]/u.test(location + name) || !door(number)) continue;
      const id = "cnig|" + location + "|" + name;
      const s =
        byId.get(id) ?? create(id, name, source, town(location), fallback);
      add(s, number, x, y, postal);
    }
  }
  const find = (street: string, location: string, index = streets) =>
    index.get(town(location) + "|" + streetName(street));
  function approximate(
    b: Box | null | undefined,
    precision: "area" | "street",
  ): GeoMatch | null {
    if (!b || !Number.isFinite(b.west)) return null;
    const latitude = (b.south + b.north) / 2,
      longitude = (b.west + b.east) / 2;
    const radius = Math.max(
      precision === "area" && b.east === b.west ? 1200 : 100,
      Math.ceil(
        Math.hypot((b.north - latitude) * 111400, (b.east - longitude) * 84500),
      ),
    );
    return {
      name: b.name,
      source: b.source,
      latitude,
      longitude,
      radius,
      observed,
      precision,
    };
  }
  return {
    municipalities: [...municipalities.values()].map((box) => box.name),
    exact(street, number, location = "Barcelona") {
      if (
        street.length > 180 ||
        location.length > 120 ||
        /[|\p{Cc}]/u.test(street + location)
      )
        return null;
      let postal;
      if (number === undefined) {
        const match =
          /^(.+?)[, ]+(?:n[º°.]? *)?([1-9]\d{0,3} *[a-z]?)(?:, *(?:(08\d{3}) +)?([\p{L} ’'.-]+?)(?:, *(?:Spain|España|Espanya))?)?$/iu.exec(
            street.trim(),
          );
        if (!match || (match[4] && town(match[4]) !== town(location)))
          return null;
        postal = match[3];
        [, street, number] = match;
      }
      const key = door(number);
      if (!key) return null;
      let s = find(street, location);
      // Null marks a known ambiguity. Never replace it with a lower-priority source.
      if (s === undefined || (s && !s.doors.has(key))) {
        const candidate = find(street, location, fallback);
        // A bare name can refer to a different road type in the two datasets.
        if (
          s &&
          candidate &&
          streetName(s.bounds.name) !== streetName(candidate.bounds.name)
        )
          return null;
        s = candidate;
      }
      const p = s?.doors.get(key);
      if (!s || !p || (postal && postal !== p[2])) return null;
      return {
        precision: "building",
        name: s.bounds.name + " " + key,
        source: s.bounds.source,
        observed,
        radius: 0,
        latitude: p[1],
        longitude: p[0],
      };
    },
    street(street, location = "Barcelona") {
      const first = find(street, location);
      return approximate(
        (first === undefined ? find(street, location, fallback) : first)
          ?.bounds,
        "street",
      );
    },
    area(name, precision, location = "Barcelona") {
      const key = town(location);
      if (precision === "municipality")
        return approximate(municipalities.get(town(name)), "area");
      if (key !== city)
        return town(name) === key
          ? approximate(municipalities.get(key), "area")
          : approximate(
              localities.get(key + "|" + article(fold(name))),
              "area",
            );
      const n = neighborhoods.get(article(fold(name)));
      const d = districts.get(fold(name));
      if (!precision && n && d) return null;
      return approximate(
        precision === "neighborhood"
          ? n
          : precision === "district"
            ? d
            : (n ?? d),
        "area",
      );
    },
  };
}

const files = {
  streets: [
    "carrerer.csv",
    "f99f43f2f50fae0719f57481269ffeca36a0ef99dbb45d699fc1328d8c59f0d2",
  ],
  addresses: [
    "addresses.csv",
    "66238de82aec2c7996909c74f5bef7240a08c226585ba9759ba49203cfc6df93",
  ],
  areas: [
    "areas.csv",
    "4b133235825a9ca147e2e9763881f085cf6eddab9265e404fe125585646bfa27",
  ],
};
export async function loadGeocoder(
  root = join(homedir(), ".config", "rentswoop", "geo"),
): Promise<Geocoder> {
  async function verified([name, hash]: string[]) {
    const bytes = await readFile(join(root, name));
    if (createHash("sha256").update(bytes).digest("hex") !== hash)
      throw Error("Unexpected municipal dataset edition");
    return bytes.toString("utf8");
  }
  const metro = join(root, "metro.jsonl");
  const size = await stat(metro).then(
    (s) => s.size,
    (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return 0;
      throw e;
    },
  );
  if (size > 128 * 1024 * 1024) throw Error("Oversized metro dataset");
  const cnigfile = join(root, "cnig.jsonl");
  const cnig = await stat(cnigfile).then(
    async (s) => {
      if (s.size !== 65081592) throw Error("Unexpected CartoCiudad size");
      const bytes = await readFile(cnigfile);
      if (
        createHash("sha256").update(bytes).digest("hex") !==
        "3e0ff2ef412e4f9ed7d379f6ab1d822c1041a93ce7e70bb7852665f194ecc960"
      )
        throw Error("Unexpected CartoCiudad edition");
      return bytes.toString("utf8");
    },
    (e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return undefined;
    },
  );
  return buildGeocoder({
    cnig,
    streets: await verified(files.streets),
    areas: await verified(files.areas),
    addresses: await verified(files.addresses),
    metro: size ? await readFile(metro, "utf8") : undefined,
  });
}
