import { rental, type Site } from "./enrichment.ts";
import { monthlyCost } from "./index.ts";
import { listingOrigin } from "./location.ts";
import { shortlist, decisionAction, type Ranked } from "./ranking.ts";

export type Trip = {
  place?: Site | { name: string; source: string };
  low: number;
  high: number;
  kind: "stored" | "estimate";
  at: string | null;
};
export type AtlasHome = {
  key: string;
  name: string;
  price: number | null;
  floor: boolean;
  beds: number | null;
  size: number | null;
  fit: number;
  tier: "visit" | "pursue" | "check" | "hold";
  next: string;
  risks: string[];
  confidence: "low" | "medium" | "high";
  reviewedAt: string | null;
  monthly: { rent: number | null; fees: number | null; parking: number | null };
  area: string | null;
  precision: "building" | "area" | "unknown";
  lat: number | null;
  lon: number | null;
  trips: Record<"work" | "beach" | "gym", Trip | null>;
};
export type AtlasSnapshot = {
  version: 1;
  asOf: string;
  coverage: "complete" | "partial";
  homes: AtlasHome[];
};
const day = 86400000;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid Atlas snapshot");
}
function fields(
  value: unknown,
  keys: string,
): asserts value is Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  const names = keys.split(" ");
  check(
    Object.keys(value).length === names.length &&
      names.every((k) => Object.hasOwn(value, k)),
  );
}
function date(value: unknown): number {
  check(
    typeof value === "string" &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
  );
  return Date.parse(value);
}
function clean(v: unknown) {
  return (
    typeof v === "string" &&
    v.trim().length > 0 &&
    v.length <= 128 &&
    !/[<>\p{Cc}]|:\/\//u.test(v)
  );
}
function amount(v: unknown) {
  return (
    v === null ||
    (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e8)
  );
}
function allowed(v: unknown, list: string) {
  return typeof v === "string" && list.split(" ").includes(v);
}
// Imported files are data only. Reject unexpected fields, including links or embedded media.
export function parseAtlas(value: unknown, now = Date.now()): AtlasSnapshot {
  fields(value, "version asOf coverage homes");
  const asOf = date(value.asOf);
  check(
    value.version === 1 &&
      asOf <= now + 60000 &&
      allowed(value.coverage, "complete partial") &&
      Array.isArray(value.homes) &&
      value.homes.length <= 2000,
  );
  const seen = new Set<string>();
  const homes = value.homes.map((item: unknown) => {
    fields(
      item,
      "key name price floor beds size fit tier next risks confidence reviewedAt monthly area precision lat lon trips",
    );
    check(
      typeof item.key === "string" &&
        /^[a-f0-9]{32}$/.test(item.key) &&
        !seen.has(item.key),
    );
    seen.add(item.key);
    check(
      clean(item.name) &&
        clean(item.next) &&
        Array.isArray(item.risks) &&
        item.risks.length < 64 &&
        item.risks.every(clean),
    );
    check(
      amount(item.price) &&
        amount(item.beds) &&
        amount(item.size) &&
        typeof item.floor === "boolean" &&
        typeof item.fit === "number" &&
        Number.isInteger(item.fit) &&
        item.fit >= 0 &&
        item.fit <= 100,
    );
    fields(item.monthly, "rent fees parking");
    check(Object.values(item.monthly).every(amount));
    check(item.floor || !Object.values(item.monthly).includes(null));
    const { rent, fees, parking } = item.monthly as AtlasHome["monthly"];
    check(
      item.price === (rent === null ? null : monthlyCost(rent, fees, parking)),
    );
    check(
      allowed(item.tier, "visit pursue check hold") &&
        allowed(item.confidence, "low medium high"),
    );
    const reviewed = item.reviewedAt === null ? null : date(item.reviewedAt);
    check(reviewed === null || reviewed <= asOf);
    check(
      allowed(item.precision, "building area unknown") &&
        (item.area === null || clean(item.area)),
    );
    if (item.precision === "building")
      check(
        typeof item.lat === "number" &&
          Math.abs(item.lat) <= 90 &&
          typeof item.lon === "number" &&
          Math.abs(item.lon) <= 180,
      );
    else check(item.lat === null && item.lon === null);
    fields(item.trips, "work beach gym");
    for (const [key, trip] of Object.entries(item.trips)) {
      if (trip === null) continue;
      const hasPlace = typeof trip === "object" && Object.hasOwn(trip, "place");
      fields(trip, hasPlace ? "low high kind at place" : "low high kind at");
      if (hasPlace) {
        const site = trip.place;
        fields(
          site,
          key === "work"
            ? "name source"
            : "id name source latitude longitude km",
        );
        check(
          trip.kind === "estimate" && clean(site.name) && clean(site.source),
        );
        if (key !== "work")
          check(
            typeof site.id === "string" &&
              new RegExp("^" + key + "-[0-9]+$").test(site.id) &&
              typeof site.latitude === "number" &&
              site.latitude >= 41.15 &&
              site.latitude <= 41.78 &&
              typeof site.longitude === "number" &&
              site.longitude >= 1.65 &&
              site.longitude <= 2.65 &&
              typeof site.km === "number" &&
              site.km >= 0 &&
              site.km <= 200,
          );
      }
      check(
        typeof trip.low === "number" &&
          typeof trip.high === "number" &&
          trip.low > 0 &&
          trip.low <= trip.high &&
          trip.high <= 1440,
      );
      check(
        trip.kind === "stored"
          ? trip.low === trip.high && trip.at === null
          : trip.kind === "estimate" && date(trip.at) <= asOf,
      );
    }
    const home = { ...item, trips: { ...item.trips } } as AtlasHome;
    for (const k of ["work", "beach", "gym"] as const) {
      const trip = home.trips[k];
      if (trip?.at && now - Date.parse(trip.at) > 7 * day) home.trips[k] = null;
    }
    if (
      home.tier !== "hold" &&
      (value.coverage === "partial" ||
        now - asOf > day ||
        (home.tier === "visit" &&
          (!reviewed ||
            now - reviewed > day ||
            home.floor ||
            home.risks.length)))
    ) {
      home.tier = "check";
      home.next = "refresh_evidence";
      home.confidence = "low";
    }
    return home;
  });
  return {
    version: 1,
    asOf: String(value.asOf),
    coverage: value.coverage as AtlasSnapshot["coverage"],
    homes,
  };
}
export function projectAtlas(
  ranked: Ranked[],
  now: number,
  complete: boolean,
  keyOf: (home: Ranked) => string,
  held: (x: Ranked) => boolean = () => false,
) {
  const pages = new Set(
    ranked.map((x) => x.row.id.replaceAll("-", "").toLowerCase()),
  );
  if (
    pages.size !== ranked.length ||
    ranked.some((x) => x.blockers.includes("duplicate") || !x.id)
  )
    throw Error("Ambiguous Atlas inventory");
  const homes = shortlist(ranked).map((x): AtlasHome => {
    const model = rental(x.row, now);
    const inferred = model?.place;
    const origin = inferred
      ? {
          name: inferred.precision === "building" ? undefined : inferred.name,
          point: inferred.precision === "building" ? inferred : undefined,
        }
      : listingOrigin(x.row, now);
    const reviewedAt = x.review ? new Date(x.review.at).toISOString() : null;
    const trip = (dest: "office" | "beach"): Trip | null => {
      const est = x.estimates[dest],
        high = x[dest];
      const place =
        dest === "office" && model?.office
          ? { name: model.office.name, source: model.office.source }
          : dest === "beach" && model?.beach && "id" in model.beach
            ? model.beach
            : undefined;
      return high === null || high <= 0
        ? null
        : {
            ...(place && x.modelAt[dest] === model?.at ? { place } : {}),
            low: est?.[0] ?? high,
            high,
            kind: est ? "estimate" : "stored",
            at: x.modelAt[dest]
              ? new Date(x.modelAt[dest]).toISOString()
              : est
                ? reviewedAt
                : null,
          };
    };
    const { rent, fees, parking } = x.monthly;
    const hold =
      held(x) ||
      x.review?.reviewState === "Blocked" ||
      x.review?.reviewState === "Manual" ||
      x.conflict ||
      x.check === "Blocked" ||
      x.review?.malformed;
    const key = keyOf(x);
    return {
      key,
      name: "Home " + key.slice(0, 6),
      price: x.cost,
      floor: x.partial,
      beds: x.beds,
      size: x.area,
      fit: x.score,
      tier: hold
        ? "hold"
        : x.action === "contact"
          ? "visit"
          : x.pursue
            ? "pursue"
            : "check",
      next: hold ? "resolve_review_risks" : decisionAction(x),
      risks: [...x.risks],
      confidence: x.confidence as AtlasHome["confidence"],
      reviewedAt,
      monthly: { rent, fees, parking },
      area: clean(origin.name) ? (origin.name ?? null) : null,
      precision: origin.point
        ? "building"
        : clean(origin.name)
          ? "area"
          : "unknown",
      lat: origin.point?.latitude ?? null,
      lon: origin.point?.longitude ?? null,
      trips: {
        work: trip("office"),
        beach: trip("beach"),
        gym:
          model?.gym && model.rides.gym
            ? {
                place: model.gym,
                low: model.rides.gym.low,
                high: model.rides.gym.high,
                kind: "estimate",
                at: new Date(model.at).toISOString(),
              }
            : null,
      },
    };
  });
  return parseAtlas(
    {
      version: 1,
      asOf: new Date(now).toISOString(),
      coverage: complete ? "complete" : "partial",
      homes,
    },
    now,
  );
}
