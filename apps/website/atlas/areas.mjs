// The renderer uses local metres. Membership always uses original WGS84 positions.
export const networkModes = ["walk", "cycle", "drive", "transit"];
const requireValid = (valid) => {
  if (!valid) throw Error("Invalid inbound travel area");
};
function point(p) {
  requireValid(
    Array.isArray(p) &&
      p.length === 2 &&
      p.every(Number.isFinite) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 90,
  );
}
const equal = (a, b) => a[0] === b[0] && a[1] === b[1];
const cross = ([x, y], [u, v], [p, q]) => (u - x) * (q - y) - (v - y) * (p - x);

// Even-odd crossing test. Include polygon boundaries, including the edge of a hole.
function ringSide(p, ring) {
  const [x, y] = p;
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1],
      b = ring[i];
    const area = cross(a, b, p);
    if (
      Math.abs(area) < 1e-14 &&
      x >= Math.min(a[0], b[0]) &&
      x <= Math.max(a[0], b[0]) &&
      y >= Math.min(a[1], b[1]) &&
      y <= Math.max(a[1], b[1])
    )
      return 0;
    const crosses = a[1] > y !== b[1] > y;
    const right = b[1] > a[1] ? area > 0 : area < 0;
    if (crosses && right) inside = !inside;
  }
  return inside ? 1 : -1;
}

function checkPolygon(rings, limit) {
  requireValid(Array.isArray(rings) && rings.length > 0 && rings.length <= 128);
  const segments = [];
  for (const [j, ring] of rings.entries()) {
    requireValid(
      Array.isArray(ring) &&
        ring.length >= 4 &&
        (limit.left -= ring.length) >= 0,
    );
    ring.forEach(point);
    requireValid(equal(ring[0], ring.at(-1)));
    let area = 0;
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1],
        b = ring[i];
      requireValid(!equal(a, b) && Math.abs(a[0] - b[0]) < 180);
      area += cross(ring[0], a, b);
      for (const [u, v] of segments) {
        if (
          Math.max(a[0], b[0]) < Math.min(u[0], v[0]) ||
          Math.min(a[0], b[0]) > Math.max(u[0], v[0]) ||
          Math.max(a[1], b[1]) < Math.min(u[1], v[1]) ||
          Math.min(a[1], b[1]) > Math.max(u[1], v[1])
        )
          continue;
        if (a === v || (i === ring.length - 1 && u === ring[0])) continue;
        requireValid(
          cross(a, b, u) * cross(a, b, v) > 0 ||
            cross(u, v, a) * cross(u, v, b) > 0,
        );
      }
      segments.push([a, b]);
    }
    requireValid(Math.abs(area) > 1e-14);
    if (j > 0) {
      requireValid(ringSide(ring[0], rings[0]) === 1);
      for (const hole of rings.slice(1, j))
        requireValid(
          ringSide(ring[0], hole) === -1 && ringSide(hole[0], ring) === -1,
        );
    }
  }
  return rings;
}

function date(value) {
  requireValid(
    typeof value === "string" &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
  );
}

export function parseAreas(data) {
  requireValid(
    data?.type === "FeatureCollection" &&
      !data.crs &&
      Array.isArray(data.features) &&
      data.features.length > 0 &&
      data.features.length <= 24,
  );
  const limit = { left: 6000 };
  const keys = new Set();
  const destination = data.features[0]?.properties?.destination;
  point(destination);
  const contours = data.features.map(({ type, properties: p, geometry: g }) => {
    requireValid(
      type === "Feature" &&
        p?.direction === "inbound" &&
        networkModes.includes(p.mode) &&
        Number.isInteger(p.minutes) &&
        p.minutes >= 1 &&
        p.minutes <= 180,
    );
    point(p.destination);
    requireValid(equal(destination, p.destination));
    const id = p.mode + "/" + p.minutes;
    requireValid(!keys.has(id));
    keys.add(id);
    requireValid(
      typeof p.source === "string" && /^[a-zA-Z0-9._ -]{1,48}$/.test(p.source),
    );
    date(p.generatedAt);
    requireValid(Date.parse(p.generatedAt) <= Date.now() + 60000);
    if (p.mode === "transit") date(p.arriveBy);
    requireValid(
      g && !g.crs && (g.type === "Polygon" || g.type === "MultiPolygon"),
    );
    const parts = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    requireValid(Array.isArray(parts) && parts.length > 0);
    const polygons = parts.map((rings) => checkPolygon(rings, limit));
    const cache = new WeakMap();
    function evidence(h) {
      if (
        h.precision !== "building" ||
        !Number.isFinite(h.lon) ||
        !Number.isFinite(h.lat)
      )
        return null;
      if (!cache.has(h)) {
        const pos = [h.lon, h.lat];
        const inside = polygons.some(
          ([shell, ...holes]) =>
            ringSide(pos, shell) >= 0 &&
            !holes.some((ring) => ringSide(pos, ring) > 0),
        );
        cache.set(h, {
          kind: "network",
          inside,
          limit: p.minutes,
          at: p.generatedAt,
        });
      }
      return cache.get(h);
    }
    return {
      mode: p.mode,
      time: p.minutes,
      source: p.source,
      at: p.generatedAt,
      arriveBy: p.mode === "transit" ? p.arriveBy : null,
      polygons,
      evidence,
    };
  });
  return { destination, contours };
}
export function matchingArea(d) {
  return d.network?.contours.find(
    (c) => c.mode === d.mode && c.time === d.time,
  );
}
