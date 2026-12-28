import type { AtlasHome } from "@rentswoop/housing/atlas";
const day = 86400000;
function count(n: unknown) {
  return typeof n === "number" &&
    Number.isSafeInteger(n) &&
    n >= 0 &&
    n <= 100000
    ? n
    : null;
}
export function insight(home: AtlasHome, raw: unknown, now: number) {
  if (!raw || typeof raw !== "object") return;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.source !== "string" ||
    !item.source.trim() ||
    item.source.length > 64 ||
    /[<>\p{Cc}\p{Cf}]|:\/\//u.test(item.source) ||
    typeof item.observed !== "string"
  )
    return;
  const at = Date.parse(item.observed);
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString() !== item.observed ||
    at > now ||
    now - at > 30 * day
  )
    return;
  // Match both opaque identity and scope. A changed pin invalidates a previous survey.
  const area = home.precision === "area";
  if (area) {
    if (
      item.area !== home.area ||
      !home.area ||
      item.lat !== undefined ||
      item.lon !== undefined
    )
      return;
  } else if (
    home.precision !== "building" ||
    item.lat !== home.lat ||
    item.lon !== home.lon ||
    item.area !== undefined ||
    item.radius !== 800
  )
    return;
  const { source, observed, noise } = item;
  return {
    source,
    observed,
    scope: area ? "area" : "building",
    shops: count(item.shops),
    gyms: count(item.gyms),
    parks: count(item.parks),
    transit: count(item.transit),
    noise:
      noise === "low" || noise === "moderate" || noise === "high"
        ? noise
        : null,
  };
}

export function surveyRecords(text: string) {
  const map = new Map<string, unknown>();
  const data = JSON.parse(text);
  if (
    data?.version !== 1 ||
    !Array.isArray(data.records) ||
    data.records.length > 2000
  )
    throw Error("Invalid survey file");
  for (const item of data.records) {
    if (typeof item?.key !== "string" || !/^[a-f0-9]{32}$/.test(item.key))
      continue;
    map.set(item.key, map.has(item.key) ? null : item);
  }
  return map;
}
