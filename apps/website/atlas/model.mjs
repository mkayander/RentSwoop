import { beaches, gyms, kmBetween } from "@rentswoop/housing/sites";
import { matchingArea } from "./areas.mjs";
// Synthetic catalog. Local axes are east and south in metres from 2.19 E, 41.395 N.
export const homes = [
  [
    "Marina loft",
    "Fort Pienc",
    -332,
    -155,
    1580,
    2,
    1,
    76,
    94,
    0,
    "Confirm the monthly fees and pet policy.",
  ],
  [
    "Rambla apartment",
    "El Poblenou",
    1540,
    -690,
    1690,
    2,
    2,
    82,
    91,
    1,
    "Check whether parking is included.",
  ],
  [
    "Balcony on Girona",
    "Dreta de l’Eixample",
    -1630,
    -190,
    1850,
    3,
    2,
    95,
    88,
    2,
    "Confirm the move-in date.",
  ],
  [
    "Verdi terrace",
    "Vila de Gràcia",
    -2750,
    -1080,
    1460,
    2,
    1,
    68,
    87,
    3,
    "Ask about the lease length and utilities.",
  ],
  [
    "Garden duplex",
    "El Clot",
    250,
    -2030,
    1390,
    2,
    1,
    73,
    85,
    4,
    "Check the deposit and parking fee.",
  ],
  [
    "Mercat studio",
    "El Born",
    -661,
    1085,
    1350,
    1,
    1,
    55,
    81,
    5,
    "Check space for a second desk.",
  ],
  [
    "Seafront flat",
    "La Barceloneta",
    -160,
    1860,
    1780,
    2,
    1,
    63,
    79,
    6,
    "Confirm a residential lease.",
  ],
  [
    "Provença penthouse",
    "Sagrada Família",
    -1070,
    -2190,
    1720,
    2,
    2,
    86,
    90,
    7,
    "Confirm the rent and building fees.",
  ],
  [
    "Courtyard hideaway",
    "Sant Antoni",
    -2310,
    1240,
    1490,
    2,
    1,
    70,
    83,
    8,
    "Ask whether pets are permitted.",
  ],
].map(([name, area, x, z, price, beds, baths, size, fit, id, next]) => ({
  name,
  area,
  x,
  z,
  price,
  beds,
  baths,
  size,
  fit,
  id,
  next,
  key: String(id),
  placed: true,
  precision: "building",
  tier: id === 3 ? "hold" : id === 2 ? "visit" : "pursue",
  risks: id === 3 ? ["Lease term unresolved"] : [],
  floor: [0, 1, 3, 4, 8].includes(id),
}));
export const places = [
  { name: "Work", detail: "22@ district", x: 963, z: -1090, color: "#6051e7" },
  {
    name: "Beach",
    detail: "Nearest bathing beach",
    nearest: true,
    color: "#008cab",
  },
  {
    name: "Gym",
    detail: "Nearest listed gym",
    nearest: true,
    color: "#e66429",
  },
].map((d, i) => ({
  ...d,
  key: ["work", "beach", "gym"][i],
  time: 15,
  mode: 1,
  enabled: true,
}));
export const initial = { rent: 0, beds: 0 };
export const modes = ["Walk", "Bike", "Drive"];
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const minutes = (a, b, mode) =>
  Math.max(
    1,
    Math.ceil((distance(a, b) * 1.25) / [77, 237, 366][mode] + [0, 2, 6][mode]),
  );
export const radius = (time, mode) =>
  (Math.max(0, time - [0, 2, 6][mode]) * [77, 237, 366][mode]) / 1.25;
export const km = (a, b) => (distance(a, b) / 1000).toFixed(1) + " km";
export const money = (x) =>
  x.price == null
    ? "Unknown"
    : "€" + x.price.toLocaleString("en-US") + (x.floor ? "+" : "");
export const filterHomes = (list, f) =>
  list.filter(
    (h) =>
      (!f.rent || (h.price != null && h.price <= f.rent)) &&
      (!f.beds || h.beds >= f.beds),
  );
export const baseline = (demo) =>
  demo
    ? places
    : places.map(({ key, name, color, time }) => ({
        key,
        name,
        color,
        time,
        mode: -1,
        enabled: true,
        priority: key === "gym" ? "preferred" : "required",
      }));

function sitePoint({ longitude, latitude }) {
  return { x: (longitude - 2.19) * 83500, z: (41.395 - latitude) * 111200 };
}

export function destination(h, d) {
  if (!h || d.personal) return d;
  if (h.trips) {
    // A private trip can refer to a different location or omit its endpoint.
    const place = h.trips[d.key]?.place;
    const target = { ...d, detail: place?.name, x: undefined, z: undefined };
    if (!place) return target;
    const showPoint =
      (d.key === "gym" || d.key === "beach") &&
      Number.isFinite(place.longitude) &&
      Number.isFinite(place.latitude);
    return showPoint ? { ...target, ...sitePoint(place) } : target;
  }
  if (!d.nearest || d.x != null) return d;
  const sites = d.key === "gym" ? gyms : beaches;
  const origin = {
    longitude: 2.19 + h.x / 83500,
    latitude: 41.395 - h.z / 111200,
  };
  let nearest,
    best = Infinity;
  for (const candidate of sites) {
    const distance = kmBetween(origin, candidate);
    if (distance < best) {
      nearest = candidate;
      best = distance;
    }
  }
  return {
    ...d,
    ...sitePoint(nearest),
    detail: nearest.name.replace(/ · Barcelona$/, ""),
  };
}
export function trip(h, d) {
  if (d.personal) return matchingArea(d)?.evidence(h) ?? null;
  if (h.trips) {
    const t = h.trips[d.key];
    return d.mode === -1 || (d.mode === 2 && t?.kind === "estimate" && t.place)
      ? (t ?? null)
      : null;
  }
  const high = minutes(h, destination(h, d), d.mode);
  return { low: high, high, kind: "illustrative" };
}
export function reach(h, dest) {
  const constraints = dest
    .filter((d) => d.enabled && d.priority !== "preferred")
    .map((d) => {
      const t = trip(h, d);
      const status =
        t?.kind === "network"
          ? t.inside
            ? "within"
            : "outside"
          : t?.unreachable
            ? "outside"
            : !t
              ? "unknown"
              : t.low > d.time
                ? "outside"
                : t.high > d.time
                  ? "borderline"
                  : "within";
      return {
        status,
        d,
        t,
        margin: t?.kind === "network" ? 0 : t ? t.high - d.time : 0,
      };
    });
  const order = ["outside", "unknown", "borderline", "within"];
  return (
    constraints.sort(
      (a, b) =>
        order.indexOf(a.status) - order.indexOf(b.status) ||
        b.margin - a.margin,
    )[0] ?? { status: "within" }
  );
}
export function preferenceScore(h, dest) {
  return dest.filter(
    (d) =>
      d.enabled &&
      d.priority === "preferred" &&
      reach(h, [{ ...d, priority: "required" }]).status === "within",
  ).length;
}
export function scenario(list, base, dest) {
  const before = new Set(
    list.filter((h) => reach(h, base).status === "within").map((h) => h.key),
  );
  const within = list.filter((h) => reach(h, dest).status === "within");
  if (dest.some((d) => d.enabled && d.priority === "preferred")) {
    const scores = new Map(within.map((h) => [h, preferenceScore(h, dest)]));
    within.sort((a, b) => scores.get(b) - scores.get(a));
  }
  const now = new Set(within.map((h) => h.key));
  const gained = within.filter((h) => !before.has(h.key));
  const lost = list.filter((h) => before.has(h.key) && !now.has(h.key));
  return {
    within,
    gained,
    lost,
    viable: gained.filter((h) => ["visit", "pursue"].includes(h.tier)),
  };
}
export function projectHome(h, id, districts) {
  const district =
    h.precision === "area" &&
    districts.find(([name]) => name.toLowerCase() === h.area?.toLowerCase());
  const x = district ? district[1] : (h.lon - 2.19) * 83500;
  const z = district ? district[2] : (41.395 - h.lat) * 111200;
  return {
    ...h,
    id,
    x,
    z,
    placed:
      Boolean(district) ||
      (h.precision === "building" && Math.max(Math.abs(x), Math.abs(z)) < 4600),
  };
}
export function clusters(list, chosen) {
  const groups = new Map();
  for (const h of list.filter((h) => h.placed)) {
    const cell = list.length > 20 ? 420 : 40;
    const key = [
      h.precision,
      Math.round(h.x / cell),
      Math.round(h.z / cell),
    ].join("/");
    if (!groups.has(key)) groups.set(key, []);
    if (h.id === chosen) groups.get(key).unshift(h);
    else groups.get(key).push(h);
  }
  return [...groups.values()];
}
