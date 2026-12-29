import { beaches, gyms, kmBetween } from "./sites.ts";
import type { Apartment } from "./index.ts";
import type { garageRange } from "./cost-evidence.ts";
import { listingOrigin } from "./location.ts";

export const rentalColumn = "Rental evidence";
export const day = 86400000;
export const compact = (s: string) => s.replaceAll("-", "").toLowerCase();
export const field = (row: Apartment, k: string) =>
  row.properties[k]?.rich_text?.map((x) => x.plain_text).join("") ?? "";
export type Ride = { low: number; high: number; path: [number, number][] };
export type Rides = Partial<Record<"office" | "beach" | "gym", Ride>>;
export type Place = {
  precision: "building" | "street" | "district" | "neighborhood";
  latitude: number;
  longitude: number;
  radius: number;
  name: string;
  source: string;
  input: string;
};
export type Site = (typeof beaches)[number] & { km: number };
type LegacyBeach = { name: string; source: string; km: number };
type SiteRef = Pick<Site, "id" | "km">;
export type Office = { name: string; source: string; ref: string };
export type Rental = {
  version: 1;
  page: string;
  listing: string;
  rent: number;
  first: string;
  binding: string;
  at: number;
  place: Place;
  rides: Rides;
  beach?: LegacyBeach | Site;
  office?: Office;
  gym?: Site;
};
export type StoredRental = Omit<Rental, "gym" | "beach"> & {
  gym?: SiteRef;
  beach?: SiteRef | LegacyBeach;
};

// A change detector only. The local writer separately authenticates ownership.
export function binding(row: Apartment) {
  const p = row.properties;
  const raw = JSON.stringify([
    p.Apartment?.title?.map((t) => t.plain_text).join(""),
    p.URL?.url,
    field(row, "Notes"),
    field(row, "Housing facts"),
    field(row, "Location evidence"),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++)
    hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
const local = (lon: number, lat: number) =>
  Number.isFinite(lon) &&
  Number.isFinite(lat) &&
  lon >= 1.55 &&
  lon <= 2.8 &&
  lat >= 41 &&
  lat <= 42;
const label = (s: string) =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  s.length <= 120 &&
  !/[<>\p{Cc}\p{Cf}]|:\/\//u.test(s);
function resolveSite(
  ref: SiteRef,
  sites: typeof beaches,
  origin: Place,
  margin: number,
) {
  const site = sites.find((s) => s.id === ref.id);
  if (
    !site ||
    !Number.isFinite(ref.km) ||
    ref.km < 0 ||
    Math.abs(kmBetween(origin, site) - ref.km) > margin
  )
    throw Error("Invalid destination");
  return {
    id: site.id,
    name: site.name,
    source: site.source,
    latitude: site.latitude,
    longitude: site.longitude,
    km: ref.km,
  };
}
function validRide(r: Ride) {
  return (
    r &&
    Number.isSafeInteger(r.low) &&
    Number.isSafeInteger(r.high) &&
    r.low >= 1 &&
    r.high >= r.low &&
    r.high <= 360 &&
    Array.isArray(r.path) &&
    r.path.length <= 80 &&
    r.path.every((p) => Array.isArray(p) && p.length === 2 && local(p[0], p[1]))
  );
}
export function rental(row: Apartment, now: number): Rental | undefined {
  try {
    const raw = field(row, rentalColumn);
    if (
      !raw ||
      raw.length > 12000 ||
      !Number.isSafeInteger(now) ||
      row.archived ||
      row.in_trash
    )
      return;
    const data: StoredRental = JSON.parse(raw);
    const { place: p, rides, at, first } = data;
    const seen = Date.parse(first);
    if (
      data.version !== 1 ||
      !/^[a-f0-9]{32}$/.test(data.page) ||
      data.page !== compact(row.id) ||
      !/^[-\w.]+:[\w.-]+$/.test(data.listing) ||
      data.listing !== field(row, "Listing ID").trim() ||
      data.rent !== row.properties.Rent?.number ||
      !Number.isFinite(data.rent) ||
      data.rent <= 0 ||
      data.binding !== binding(row) ||
      first !== row.properties["First seen"]?.date?.start ||
      !Number.isFinite(seen) ||
      !Number.isSafeInteger(at) ||
      at < seen ||
      at > now ||
      now - at > 7 * day ||
      now - seen > 30 * day
    )
      return;
    if (
      !["missing_schema", "missing_evidence"].includes(
        listingOrigin(row, now).reason,
      )
    )
      return;
    if (
      !["building", "street", "district", "neighborhood"].includes(
        p.precision,
      ) ||
      !label(p.name) ||
      !label(p.source) ||
      !label(p.input) ||
      !local(p.longitude, p.latitude) ||
      !Number.isFinite(p.radius) ||
      p.radius < 0 ||
      p.radius > 20000 ||
      (p.precision === "building") !== (p.radius === 0)
    )
      return;
    if (
      !rides ||
      typeof rides !== "object" ||
      Array.isArray(rides) ||
      Object.entries(rides).some(
        ([k, r]) =>
          !["office", "beach", "gym"].includes(k) ||
          !validRide(r) ||
          p.radius > 3000,
      )
    )
      return;
    const beach =
      data.beach && "id" in data.beach
        ? resolveSite(data.beach, beaches, p, 0.050001)
        : data.beach;
    const gym =
      data.gym === undefined
        ? undefined
        : resolveSite(data.gym, gyms, p, 0.005001);
    if (
      beach !== undefined &&
      (!label(beach.name) ||
        !label(beach.source) ||
        !Number.isFinite(beach.km) ||
        beach.km < 0 ||
        beach.km > 200)
    )
      return;
    if ((rides.beach && !beach) || (rides.gym && !gym)) return;
    if (
      data.office !== undefined &&
      (!label(data.office.name) ||
        data.office.source !== "Private office profile" ||
        !/^[a-f0-9]{32}$/.test(data.office.ref))
    )
      return;
    return { ...data, beach, gym };
  } catch {
    return;
  }
}
export function enrichedExtras(
  row: Apartment,
  now: number,
  range: ReturnType<typeof garageRange>,
  trips?: Partial<Record<"work" | "gym" | "beach", { place?: unknown } | null>>,
) {
  const data = rental(row, now);
  const garage =
    row.properties.Parking?.number == null &&
    row.properties.Garage?.select?.name !== "Included" &&
    range
      ? { low: range.low, high: range.high, samples: range.samples }
      : undefined;
  if (!data) return garage ? { garage } : undefined;
  const { latitude, longitude, radius, precision } = data.place;
  const { office, beach, gym } = data.rides;
  return {
    garage,
    beachName: data.beach?.name,
    beachKm: data.beach?.km,
    center: radius ? { latitude, longitude, radius } : undefined,
    gymName: data.gym?.name,
    gymKm: data.gym?.km,
    // A stored or reviewed time may describe a different journey.
    routes: {
      work:
        trips && data.office && !trips.work?.place ? undefined : office?.path,
      beach:
        trips && data.beach && "id" in data.beach && !trips.beach?.place
          ? undefined
          : beach?.path,
      gym: trips && !trips.gym?.place ? undefined : gym?.path,
    },
    method:
      (precision === "building"
        ? "Address match"
        : "Approximate " + precision) +
      (office || beach || gym ? " · OSM driving model" : ""),
  };
}
