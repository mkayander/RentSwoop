import { inCity } from "./extent.mjs";
// A route contains only supplied segments, never a link from an approximate
// center to a destination. The server removes the private end of each journey.
function local([lon, lat]) {
  return { x: (lon - 2.19) * 83500, z: (41.395 - lat) * 111200 };
}
export function routePoints(points) {
  if (
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > 4096 ||
    !points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        Number.isFinite(p[0]) &&
        Number.isFinite(p[1]) &&
        Math.abs(p[0]) <= 180 &&
        Math.abs(p[1]) <= 90,
    )
  )
    return;
  const values = points.map(local);
  if (!values.some((p) => p.x !== values[0].x || p.z !== values[0].z)) return;
  return values;
}
export function enrich(home, data) {
  data ??= {};
  const result = { ...home };
  const { center, garage, routes } = data;
  if (
    home.precision !== "building" &&
    center &&
    Number.isFinite(center.longitude) &&
    Number.isFinite(center.latitude) &&
    Math.abs(center.longitude) <= 180 &&
    Math.abs(center.latitude) <= 90 &&
    Number.isFinite(center.radius) &&
    center.radius > 0 &&
    center.radius <= 20000
  ) {
    const { x, z } = local([center.longitude, center.latitude]);
    Object.assign(result, {
      x,
      z,
      precision: "area",
      placed: inCity(x, z),
      uncertainty: center.radius,
    });
  }
  if (
    garage &&
    Number.isFinite(garage.low) &&
    garage.low >= 0 &&
    Number.isFinite(garage.high) &&
    garage.high >= garage.low &&
    Number.isSafeInteger(garage.samples) &&
    garage.samples > 0
  ) {
    result.garage = {
      low: garage.low,
      high: garage.high,
      samples: garage.samples,
    };
  }
  if (
    typeof data.method === "string" &&
    data.method.length <= 120 &&
    !/[<>]|:\/\//.test(data.method)
  )
    result.method = data.method;
  for (const key of ["beach", "gym"]) {
    const place = home.trips?.[key]?.place;
    const name = place?.name ?? data[key + "Name"],
      km = place?.km ?? data[key + "Km"];
    if (
      typeof name === "string" &&
      name.trim() &&
      name.length <= 120 &&
      !/[<>\p{Cc}\p{Cf}]|:\/\//u.test(name) &&
      Number.isFinite(km) &&
      km >= 0 &&
      km <= 300
    ) {
      result[key + "Name"] = name.trim();
      result[key + "Km"] = km;
    }
  }
  if (routes)
    result.roadLines = {
      work: routePoints(routes.work),
      beach: routePoints(routes.beach),
      gym: routePoints(routes.gym),
    };
  if (
    (result.placed || result.precision === "building" || result.uncertainty) &&
    result.x >= -45090 &&
    result.x <= 38410 &&
    result.z >= -38364 &&
    result.z <= 26132
  )
    result.regional = true;
  return result;
}
export function projections(home, places) {
  return places.flatMap((d) => {
    const points = home?.roadLines?.[d.key];
    return !d.personal && d.enabled && points && (d.mode === -1 || d.mode === 2)
      ? [{ ...d, points }]
      : [];
  });
}
export function miniRoute(lines) {
  const path = lines.flatMap((d) => d.points);
  const xs = path.map((p) => p.x),
    zs = path.map((p) => p.z);
  const x = Math.min(...xs),
    z = Math.min(...zs);
  const w = Math.max(...xs) - x,
    h = Math.max(...zs) - z;
  const scale = Math.min(300 / Math.max(w, 1), 104 / Math.max(h, 1));
  return lines.map((d) => ({
    ...d,
    path: d.points
      .map(
        (p, i) =>
          (i ? "L" : "M") +
          (160 + (p.x - x - w / 2) * scale).toFixed(1) +
          " " +
          (62 + (p.z - z - h / 2) * scale).toFixed(1),
      )
      .join(""),
  }));
}
