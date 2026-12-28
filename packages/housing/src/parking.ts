import type { Ranked } from "./ranking.ts";

export type GarageQuote = {
  source: string;
  observed: string;
  monthly: number;
  tax?: "included" | "extra" | "unknown";
  taxPercent?: number;
  available: boolean | null;
  vehicleFits: boolean | null;
  access: "daytime" | "full" | "unknown";
  overnightRequired: boolean;
  maxHeightCm?: number;
  vehicleHeightCm?: number;
  deposit?: number;
  brokerage?: number;
};

const cents = (n: number) => Math.round(n * 100);
const amount = (n: number) =>
  Number.isFinite(n) && n >= 0 && n <= 100000 && cents(n) / 100 === n;

export function checkQuote(q: GarageQuote, now: number) {
  const at = Date.parse(q.observed);
  if (
    typeof q.source !== "string" ||
    q.source.length > 512 ||
    !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/[-a-zA-Z0-9_/]+$/.test(q.source) ||
    !URL.canParse(q.source) ||
    !Number.isFinite(at) ||
    new Date(at).toISOString() !== q.observed ||
    at > now ||
    !amount(q.monthly) ||
    ![q.deposit, q.brokerage].every((v) => v === undefined || amount(v)) ||
    ![q.maxHeightCm, q.vehicleHeightCm].every(
      (v) => v === undefined || (Number.isInteger(v) && v > 0 && v <= 1000),
    ) ||
    ![undefined, "included", "extra", "unknown"].includes(q.tax) ||
    (q.taxPercent !== undefined &&
      (q.tax !== "extra" || !amount(q.taxPercent) || q.taxPercent > 100)) ||
    ![q.available, q.vehicleFits].every(
      (v) => v === null || typeof v === "boolean",
    ) ||
    typeof q.overnightRequired !== "boolean" ||
    !["daytime", "full", "unknown"].includes(q.access)
  )
    throw Error("Invalid garage quote");
  const incompatible =
    q.vehicleFits === false ||
    (q.maxHeightCm !== undefined &&
      q.vehicleHeightCm !== undefined &&
      q.vehicleHeightCm > q.maxHeightCm);
  const overnight = q.overnightRequired && q.access === "daytime";
  const unresolved =
    q.available === null ||
    q.vehicleFits === null ||
    q.access === "unknown" ||
    (q.maxHeightCm !== undefined && q.vehicleHeightCm === undefined);
  const taxUnknown =
    q.tax === undefined ||
    q.tax === "unknown" ||
    (q.tax === "extra" && q.taxPercent === undefined);
  const net = cents(q.monthly);
  const tax =
    q.taxPercent === undefined
      ? 0
      : Math.round((net * cents(q.taxPercent)) / 10000);
  const issues = [
    ...(q.available === false ? ["unavailable"] : []),
    ...(incompatible ? ["vehicle"] : []),
    ...(overnight ? ["overnight"] : []),
    ...(unresolved ? ["confirm_access_or_fit"] : []),
    ...(taxUnknown ? ["tax_unknown"] : []),
    ...(now - at > 86400000 ? ["refresh_quote"] : []),
  ];
  return {
    source: q.source,
    observed: q.observed,
    monthly: q.monthly,
    tax: q.tax ?? "unknown",
    taxPercent: q.taxPercent,
    quotedTotal: (net + tax) / 100,
    taxUnknown,
    deposit: q.deposit,
    brokerage: q.brokerage,
    available: q.available,
    vehicleFits: q.vehicleFits,
    maxHeightCm: q.maxHeightCm,
    vehicleHeightCm: q.vehicleHeightCm,
    access: q.access,
    overnightRequired: q.overnightRequired,
    issues,
    usable: q.available !== false && !incompatible && !overnight,
  };
}

// A separate advert is a what-if only. Keep the ranking's cost and remaining
// budget intact even when the quote is cheaper than landlord parking.
export function parkingScenario(
  x: Ranked,
  budget: number,
  now: number,
  quote?: GarageQuote,
) {
  const garage = x.row.properties.Garage?.select?.name;
  const included =
    garage === "Included" || (x.monthly.parking === 0 && garage !== "Extra");
  const landlord = garage === "Extra" || x.monthly.parking !== null;
  const disputed =
    garage === "Conflict" ||
    x.risks.some((r) =>
      ["parking", "fee_conflict", "price_changed"].includes(r),
    );
  const parking =
    garage === "Conflict"
      ? "conflict"
      : included
        ? "included"
        : landlord
          ? "landlord"
          : "unknown";
  const base = {
    currency: "EUR",
    monthly: x.monthly,
    known: x.cost,
    lowerBound: x.partial,
    parking,
  };
  if (quote === undefined) return base;
  const separate = checkQuote(quote, now);
  const apply =
    !disputed && !included && !landlord && separate.usable && x.cost !== null;
  const total = apply
    ? (cents(x.cost!) + cents(separate.quotedTotal)) / 100
    : null;
  return {
    ...base,
    separate,
    scenario: {
      total,
      remaining: total === null ? null : (cents(budget) - cents(total)) / 100,
      conditional: apply && separate.issues.length > 0,
      lowerBound: apply && (x.monthly.fees === null || separate.taxUnknown),
      reason: apply
        ? "separate"
        : disputed
          ? "resolve_costs"
          : included
            ? "already_included"
            : landlord
              ? "landlord_offer"
              : !separate.usable
                ? "incompatible_or_unavailable"
                : "unknown_rent",
    },
  };
}
