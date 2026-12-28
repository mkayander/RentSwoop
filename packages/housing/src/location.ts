import type { Apartment } from "./index.ts";
import { housingFacts } from "./layout.ts";

export type LocationEvidence = {
  source?: "operator" | "listing" | "geocoder" | "title";
  precision:
    "building" | "street" | "neighborhood" | "municipality" | "unknown";
  confirmed: boolean;
  point?: { latitude: number; longitude: number };
  /** A reviewer found contradictory descriptions, even without two pins. */
  conflict?: boolean;
};

export type OriginReadiness =
  | { status: "ready" }
  | { status: "review"; reason: "approximate" | "unconfirmed" | "missing_pin" }
  | {
      status: "unresolved";
      reason: "missing_evidence" | "invalid_pin" | "conflict";
    };

/** Classify active evidence for a single listing. Return no identifying data. */
export function assessOrigin(
  evidence: readonly LocationEvidence[],
): OriginReadiness {
  const first = evidence[0];
  if (!first) return { status: "unresolved", reason: "missing_evidence" };
  let pin: LocationEvidence["point"];
  for (const item of evidence) {
    if (item.conflict) return { status: "unresolved", reason: "conflict" };
    if (!item.source || item.precision === "unknown" || item.source === "title")
      return { status: "unresolved", reason: "missing_evidence" };
    if (!item.point) continue;
    const { latitude, longitude } = item.point;
    if (
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    )
      return { status: "unresolved", reason: "invalid_pin" };
    if (pin && (latitude !== pin.latitude || longitude !== pin.longitude))
      return { status: "unresolved", reason: "conflict" };
    pin = item.point;
  }
  if (evidence.some((item) => item.precision !== "building"))
    return { status: "review", reason: "approximate" };
  if (!pin) return { status: "review", reason: "missing_pin" };
  if (!evidence.some((item) => item.point && item.confirmed === true))
    return { status: "review", reason: "unconfirmed" };
  return { status: "ready" };
}

export type ListingOrigin = {
  precision: "building" | "street" | "neighborhood" | "district" | "unknown";
  name?: string;
  point?: { latitude: number; longitude: number };
  reason:
    | "missing_schema"
    | "missing_evidence"
    | "malformed"
    | "identity"
    | "stale"
    | "conflict"
    | "unsupported_locality"
    | "confirmed"
    | "approximate"
    | "legacy";
  observed?: string;
};
const compact = (s: string) => s.replaceAll("-", "").toLowerCase();

/** The sole boundary for projecting private location evidence into a map or plan. */
export function listingOrigin(row: Apartment, now: number): ListingOrigin {
  const unknown = (reason: ListingOrigin["reason"]): ListingOrigin => ({
    precision: "unknown",
    reason,
  });
  const legacy = housingFacts(row, now);
  if (legacy.precision === "conflicting") return unknown("conflict");
  const column = row.properties["Location evidence"];
  if (column && !Array.isArray(column.rich_text)) return unknown("malformed");
  try {
    if (column?.rich_text?.some((part) => typeof part?.plain_text !== "string"))
      return unknown("malformed");
    const raw = column?.rich_text?.map((t) => t.plain_text).join("");
    if (!raw) {
      if (legacy.area)
        return {
          precision: legacy.precision === "street" ? "street" : "neighborhood",
          reason: "legacy",
        };
      return unknown(column ? "missing_evidence" : "missing_schema");
    }
    if (!Number.isFinite(now) || raw.length > 2000) return unknown("malformed");
    const f = JSON.parse(raw);
    if (
      Object.keys(f).some(
        (k) =>
          ![
            "version",
            "source",
            "conflict",
            "confirmed",
            "observed",
            "page",
            "listing",
            "precision",
            "name",
            "point",
          ].includes(k),
      ) ||
      f.version !== 1 ||
      !["listing", "operator"].includes(f.source) ||
      typeof f.conflict !== "boolean" ||
      typeof f.confirmed !== "boolean" ||
      typeof f.observed !== "string"
    )
      return unknown("malformed");
    if (
      typeof f.page !== "string" ||
      !/^[a-f0-9]{32}$/.test(compact(f.page)) ||
      compact(f.page) !== compact(row.id) ||
      typeof f.listing !== "string" ||
      !/^[-\w.]+:[\w.-]+$/.test(f.listing) ||
      f.listing !==
        row.properties["Listing ID"]?.rich_text
          ?.map((t) => t.plain_text)
          .join("")
          .trim()
    )
      return unknown("identity");
    const at = Date.parse(f.observed);
    if (
      !Number.isFinite(at) ||
      new Date(at).toISOString() !== f.observed ||
      at > now
    )
      return unknown("malformed");
    if (f.conflict) return unknown("conflict");
    if (now - at > 30 * 86400000) return unknown("stale");
    const { precision, name, observed } = f;
    if (!["building", "street", "neighborhood", "district"].includes(precision))
      return unknown("unsupported_locality");
    if (
      name !== undefined &&
      (typeof name !== "string" ||
        !name.trim() ||
        name.length > 120 ||
        /[\p{Cc}\p{Cf}]/u.test(name))
    )
      return unknown("malformed");
    if (precision === "building") {
      if (assessOrigin([f]).status !== "ready")
        return unknown("unsupported_locality");
      const { latitude, longitude } = f.point;
      return {
        precision,
        observed,
        name,
        point: { latitude, longitude },
        reason: "confirmed",
      };
    }
    if (!name || f.point !== undefined) return unknown("unsupported_locality");
    return { precision, name, observed, reason: "approximate" };
  } catch {
    return unknown("malformed");
  }
}
