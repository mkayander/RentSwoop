// Both private CLI input and provider replies are untrusted and bounded.
async function readJson(
  stream: AsyncIterable<Uint8Array>,
  limit: number,
): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    check(size <= limit);
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
}

// Private, read-only route report. Only public, operator-selected landmarks
// may be sent to the OSRM demo service. Never geocode an address from mail.
type Point = readonly [longitude: number, latitude: number];
type Evidence = { source: string; observed: string };
type Drive = Evidence & {
  mode?: "car";
  durationSeconds: number;
  distanceMeters: number;
  snapMeters: readonly [number, number];
};
type Target = {
  point?: Point;
  limitMinutes: number;
  accessMinutes?: number;
  recorded?: Drive;
  transit?: Evidence & { mode?: "transit"; minutes: number };
};
export type RouteInput = {
  publicLandmarks?: boolean;
  origin?: Point;
  office: Target;
  beach: Target;
};
export type RouteFetcher = (
  url: string,
  init: RequestInit,
) => Promise<Response>;
type Options = { live?: boolean; fetcher?: RouteFetcher };
const roles = ["office", "beach"] as const;
const snapLimit = 150;
const maxMinutes = 1440;

function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid route input");
}
function point(p: Point) {
  check(
    Array.isArray(p) &&
      p.length === 2 &&
      p.every(Number.isFinite) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 90,
  );
}
function evidence(e: Evidence) {
  check(
    typeof e.source === "string" &&
      /^[A-Za-z][A-Za-z0-9._-]{0,47}$/.test(e.source),
  );
  const ms = Date.parse(e.observed);
  check(
    ms > 0 && ms <= Date.now() && new Date(ms).toISOString() === e.observed,
  );
}
function drive(d: Drive) {
  evidence(d);
  check(
    (d.mode === undefined || d.mode === "car") &&
      Number.isFinite(d.distanceMeters) &&
      d.distanceMeters > 0 &&
      d.distanceMeters <= 2_000_000 &&
      Number.isFinite(d.durationSeconds) &&
      d.durationSeconds > 0 &&
      d.durationSeconds <= maxMinutes * 60 &&
      Array.isArray(d.snapMeters) &&
      d.snapMeters.length === 2 &&
      d.snapMeters.every((s) => Number.isFinite(s) && s >= 0),
  );
}

function validate(data: RouteInput, live: boolean) {
  if (live) check(data.publicLandmarks === true);
  if (data.origin !== undefined) point(data.origin);
  for (const role of roles) {
    const t = data[role];
    check(
      t &&
        Number.isInteger(t.limitMinutes) &&
        t.limitMinutes > 0 &&
        t.limitMinutes <= maxMinutes,
    );
    const pin = t.point;
    if (pin !== undefined) {
      point(pin);
      check(!data.origin || data.origin.some((n, i) => n !== pin[i]));
    }
    if (t.accessMinutes !== undefined)
      check(
        Number.isInteger(t.accessMinutes) &&
          t.accessMinutes >= 0 &&
          t.accessMinutes <= maxMinutes,
      );
    if (t.recorded !== undefined) {
      check(!live);
      drive(t.recorded);
    }
    if (t.transit !== undefined) {
      evidence(t.transit);
      check(
        (t.transit.mode === undefined || t.transit.mode === "transit") &&
          Number.isInteger(t.transit.minutes) &&
          t.transit.minutes > 0 &&
          t.transit.minutes <= maxMinutes,
      );
    }
  }
}

// Apply the service's one-request-per-second limit across calls in this process.
let nextRequest = 0;
async function request(from: Point, to: Point, fetcher: RouteFetcher) {
  while (Date.now() < nextRequest)
    await new Promise((resolve) =>
      setTimeout(resolve, nextRequest - Date.now()),
    );
  nextRequest = Date.now() + 1000;
  try {
    const coordinates = [from, to]
      .map((p) => p.map((x) => x.toFixed(6)).join(","))
      .join(";");
    const options = {
      headers: {
        "User-Agent": "RentSwoop/1 (+https://github.com/mkayander/RentSwoop)",
      },
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(12000),
    } as const;
    const response = await fetcher(
      "https://router.project-osrm.org/route/v1/driving/" +
        coordinates +
        "?overview=false&steps=false&alternatives=false",
      options,
    );
    if (
      [401, 403, 429].includes(response.status) ||
      (response.status >= 300 && response.status < 400)
    )
      return "blocked";
    if (response.status !== 200 && response.status !== 400)
      return "unavailable";
    if (
      response.redirected ||
      !response.body ||
      !/^application\/json\b/i.test(response.headers.get("content-type") ?? "")
    )
      return "blocked";
    const payload = (await readJson(response.body, 65536)) as {
      code: string;
      routes?: { duration: number; distance: number }[];
      waypoints?: { distance: number }[];
    };
    if (payload.code === "NoRoute" || payload.code === "NoSegment")
      return "unreachable";
    if (
      !response.ok ||
      payload.code !== "Ok" ||
      !Array.isArray(payload.routes) ||
      !payload.routes[0] ||
      !Array.isArray(payload.waypoints) ||
      payload.waypoints.length !== 2
    )
      return "unavailable";
    const d: Drive = {
      source: "OSRM",
      observed: new Date().toISOString(),
      durationSeconds: payload.routes[0].duration,
      distanceMeters: payload.routes[0].distance,
      snapMeters: [
        payload.waypoints[0].distance,
        payload.waypoints[1].distance,
      ],
    };
    drive(d);
    return d;
  } catch {
    // Network and parsing errors can contain private coordinates.
    return "unavailable";
  }
}

function carResult(
  d: Drive | "blocked" | "unavailable" | "unreachable" | undefined,
  t: Target,
) {
  if (!d || typeof d === "string")
    return { status: d ?? "unknown", withinLimit: null };
  if (d.snapMeters.some((n) => n > snapLimit))
    return { status: "off_network", withinLimit: null };
  // Keep the modeled driving component separate from walk/parking inputs.
  const travelMinutes = Math.ceil(d.durationSeconds / 60);
  const totalMinutes =
    t.accessMinutes === undefined ? null : travelMinutes + t.accessMinutes;
  return {
    status: "ok",
    source: d.source,
    observed: d.observed,
    distanceMeters: d.distanceMeters,
    durationSeconds: d.durationSeconds,
    snapMeters: d.snapMeters,
    travelMinutes,
    accessMinutes: t.accessMinutes ?? null,
    totalMinutes,
    withinLimit: totalMinutes === null ? null : totalMinutes <= t.limitMinutes,
  };
}

export async function networkRoutes(data: RouteInput, options: Options = {}) {
  const live = options.live === true;
  validate(data, live);
  let stopped = false;
  async function route(t: Target) {
    const known = data.origin && t.point;
    let d: Awaited<ReturnType<typeof request>> | undefined;
    if (data.origin && t.point) {
      if (!live) d = t.recorded;
      else if (stopped) d = "blocked";
      else d = await request(data.origin, t.point, options.fetcher ?? fetch);
      if (d === "blocked") stopped = true;
    }
    const car = carResult(d, t);
    const transit =
      known && t.transit
        ? {
            status: "ok",
            source: t.transit.source,
            observed: t.transit.observed,
            totalMinutes: t.transit.minutes,
            withinLimit: t.transit.minutes <= t.limitMinutes,
          }
        : { status: "unknown", withinLimit: null };
    const modes = [car.withinLimit, transit.withinLimit];
    return {
      limitMinutes: t.limitMinutes,
      car,
      transit,
      withinLimit: modes.includes(true)
        ? true
        : modes.includes(null)
          ? null
          : false,
    };
  }
  return {
    basis: live
      ? "Public landmarks · OSRM · © OpenStreetMap contributors"
      : "Recorded routes",
    traffic: "unmodeled",
    office: await route(data.office),
    beach: await route(data.beach),
  };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    check(args.length === 0 || (args.length === 1 && args[0] === "--live"));
    const input = (await readJson(process.stdin, 16384)) as RouteInput;
    const result = await networkRoutes(input, {
      live: args.length === 1,
    });
    console.log(JSON.stringify(result));
    if (args.length && roles.some((role) => result[role].car.status !== "ok"))
      process.exitCode = 2;
  } catch {
    console.error("Invalid route input");
    process.exitCode = 1;
  }
}
