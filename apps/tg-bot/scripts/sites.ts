import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  beaches,
  gyms,
  kmBetween,
  type Coordinates as Point,
} from "@rentswoop/housing/sites";

const usage = "Usage: pnpm sites [--lat LAT --lon LON | --stdin] [--limit N]";

export function sites(args: string[], input = () => readFileSync(0, "utf8")) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      lat: { type: "string" },
      lon: { type: "string" },
      limit: { type: "string" },
      stdin: { type: "boolean" },
    },
  });
  const { lat, lon, limit, stdin } = values;
  if (tokens.length !== Object.keys(values).length) throw Error(usage);
  const catalog = {
    version: 1,
    coverage: "Barcelona region, selected sites only",
    notes: {
      gyms: "General fitness clubs. Membership or fees may apply. Check current access, hours and equipment.",
      beaches:
        "ACA 2026 Excel·lent bathing sites. Check current flags, closures and access.",
    },
  };
  if (!args.length) return { ...catalog, gyms, beaches };
  if (limit !== undefined && !/^[1-9]\d?$/.test(limit)) throw Error(usage);
  const count = Number(limit ?? 1);
  let origin: Point;
  if (stdin) {
    if (lat !== undefined || lon !== undefined) throw Error(usage);
    origin = JSON.parse(input());
  } else {
    if (!lat?.trim() || !lon?.trim()) throw Error(usage);
    origin = { latitude: Number(lat), longitude: Number(lon) };
  }
  if (
    !Number.isFinite(origin?.latitude) ||
    !Number.isFinite(origin?.longitude) ||
    origin.latitude < 41.15 ||
    origin.latitude > 41.78 ||
    origin.longitude < 1.65 ||
    origin.longitude > 2.65
  )
    throw Error("Expected a point inside the Barcelona road coverage.");
  const closest = <T extends Point>(points: readonly T[]) =>
    points
      .map((site) => ({ ...site, km: kmBetween(origin, site) }))
      .sort((a, b) => a.km - b.km)
      .slice(0, count)
      .map((site) => ({ ...site, km: Number(site.km.toFixed(3)) }));
  return {
    ...catalog,
    distance: "great-circle km to representative point",
    gyms: closest(gyms),
    beaches: closest(beaches),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(JSON.stringify(sites(process.argv.slice(2))));
  } catch {
    // Invalid input may contain a private origin.
    console.error(usage);
    process.exitCode = 1;
  }
}
