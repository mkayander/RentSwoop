import type { Apartment } from "./index.ts";

// Operator-maintained evidence only. Never infer desk space from an area or photo.
export function housingFacts(row: Apartment, now: number) {
  const raw = row.properties["Housing facts"]?.rich_text
    ?.map((t) => t.plain_text)
    .join("");
  const unknown = {
    area: false,
    precision: "unknown",
    layout: "unknown",
  } as const;
  if (!raw || raw.length > 2000) return unknown;
  try {
    const fact = JSON.parse(raw);
    const at = Date.parse(fact.observed);
    if (
      fact.version !== 1 ||
      fact.listing !==
        row.properties["Listing ID"]?.rich_text
          ?.map((t) => t.plain_text)
          .join("")
          .trim() ||
      !Number.isFinite(at) ||
      new Date(at).toISOString() !== fact.observed ||
      at > now ||
      now - at > 30 * 86400000 ||
      typeof fact.basis !== "string" ||
      !fact.basis.trim()
    )
      return unknown;
    const area =
      ["area", "street", "building"].includes(fact.precision) && !fact.conflict;
    const layout =
      fact.conflict ||
      fact.livingDesk === false ||
      fact.sleepingDesk === false ||
      fact.separate === false
        ? "unsuitable"
        : fact.livingDesk === true &&
            fact.sleepingDesk === true &&
            fact.separate === true
          ? "suitable"
          : "unknown";
    const precision = area
      ? (fact.precision as "area" | "street" | "building")
      : fact.conflict
        ? "conflicting"
        : "unknown";
    return { area, layout, precision } as const;
  } catch {
    return unknown;
  }
}
