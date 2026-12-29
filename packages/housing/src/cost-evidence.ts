import type { Apartment } from "./index.ts";
import { reviewTerms, type Review } from "./evidence.ts";
import { observedRecently } from "./preview.ts";

type Cost = { fees?: number; parking?: number };
export type CostObservation = Cost & {
  source: "primary" | "operator";
  observed: string;
  page: string;
  listing: string;
  rent: number;
};
type Patch = { Fees?: number; Parking?: number };
type Result = {
  patch: Patch;
  state: "supported" | "unchanged" | "conflict" | "invalid";
  reasons: string[];
};
const amount = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 100000 &&
  Number(value.toFixed(2)) === value;
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
const text = (row: Apartment, name: string) =>
  row.properties[name]?.rich_text
    ?.map((t) => t.plain_text)
    .join("")
    .trim() ?? "";
const active = (row: Apartment) =>
  !row.archived &&
  !row.in_trash &&
  ["New", "Review", "Shortlist"].includes(
    row.properties.Stage?.select?.name ?? "",
  ) &&
  /^[a-f0-9]{32}$/.test(compact(row.id)) &&
  /^[-\w.]+:[\w.-]{1,180}$/.test(text(row, "Listing ID"));
const stop = (state: Result["state"], reason: string): Result => ({
  state,
  reasons: [reason],
  patch: {},
});

// Accept a standalone operator record only. Free-form notes, forwarded ads,
// deposits, partial bills and nearby garage quotes are never monthly totals.
function recorded(row: Apartment): CostObservation | undefined {
  const note = text(row, "Notes");
  if (!note.startsWith("Monthly costs · ") || note.length > 400) return;
  const match =
    /^Monthly costs · ([a-f0-9]{32}) · ([-\w.]+:[\w.-]+) · (\S+) · rent €([1-9]\d{0,5}(?:\.\d{1,2})?)(?: · mandatory fees €((?:0|[1-9]\d{0,5})(?:\.\d{1,2})?))?(?: · parking (included|€[1-9]\d{0,5}(?:\.\d{1,2})?))?$/.exec(
      note,
    );
  if (!match || (!match[5] && !match[6])) return;
  return {
    source: "operator",
    page: match[1],
    listing: match[2],
    observed: match[3],
    rent: Number(match[4]),
    ...(match[5] ? { fees: Number(match[5]) } : {}),
    ...(match[6]
      ? { parking: match[6] === "included" ? 0 : Number(match[6].slice(1)) }
      : {}),
  };
}

// Use the review returned for this row by the identity-checked collector.
// A patch is an empty-only suggestion. It never mutates the source.
export function costEvidence(
  row: Apartment,
  review: Review | undefined,
  now: number,
  observation?: CostObservation,
): Result {
  const p = row.properties;
  const garage = p.Garage?.select?.name;
  const rent = p.Rent?.number;
  const fees = p.Fees?.number,
    parking = p.Parking?.number;
  if (!Number.isSafeInteger(now) || now < 0 || !active(row))
    return stop("invalid", "identity");
  if (
    !amount(rent) ||
    !rent ||
    [fees, parking].some((v) => v != null && !amount(v))
  )
    return stop("invalid", "amount");
  const { matching, risks } = reviewTerms(review, rent, now);
  if (
    garage === "Conflict" ||
    review?.malformed ||
    review?.reviewState === "Blocked" ||
    review?.reviewState === "Manual" ||
    risks.some((k) =>
      [
        "duplicate",
        "conflict",
        "sale",
        "parking",
        "safety",
        "price_changed",
        "unavailable",
        "fee_conflict",
      ].includes(k),
    )
  )
    return stop("conflict", "disputed");
  const sources: [string, Cost][] = [];
  if (garage === "Included") sources.push(["garage_included", { parking: 0 }]);
  if (matching && review?.format === "rs2" && review.reviewState === "Done")
    sources.push(["review", matching]);
  for (const item of [observation, recorded(row)]) {
    if (item === undefined) continue;
    if (
      !item ||
      Object.keys(item).some(
        (k) =>
          ![
            "source",
            "page",
            "listing",
            "observed",
            "rent",
            "fees",
            "parking",
          ].includes(k),
      ) ||
      !["operator", "primary"].includes(item.source) ||
      typeof item.page !== "string" ||
      compact(item.page) !== compact(row.id) ||
      item.listing !== text(row, "Listing ID") ||
      item.rent !== rent ||
      !observedRecently(item.observed, now) ||
      (item.fees === undefined && item.parking === undefined)
    )
      return stop("invalid", "observation");
    sources.push([item.source, item]);
  }
  const patch: Patch = {};
  const reasons = new Set<string>();
  for (const [source, claim] of sources) {
    for (const [key, value] of [
      ["Fees", claim.fees],
      ["Parking", claim.parking],
    ] as const) {
      if (value === undefined) continue;
      if (!amount(value)) return stop("invalid", "amount");
      const stored = p[key]?.number;
      if (
        (stored != null && value !== stored) ||
        (patch[key] !== undefined && patch[key] !== value) ||
        (key === "Parking" && garage === "Extra" && value === 0)
      )
        return stop("conflict", "mismatch");
      if (stored == null) {
        patch[key] = value;
        reasons.add(source);
      }
    }
  }
  return {
    patch,
    state: reasons.size ? "supported" : "unchanged",
    reasons: [...reasons],
  };
}

// A planning range for one market, never a fee proposal. First seen only
// bounds the age of the sampled listings, not availability or quote validity.
export function garageRange(rows: readonly Apartment[], now: number) {
  if (!Number.isSafeInteger(now) || now < 0) return null;
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  const keys = (row: Apartment) => [compact(row.id), text(row, "Listing ID")];
  for (const row of rows)
    for (const key of keys(row)) {
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  const prices: number[] = [];
  for (const row of rows) {
    const p = row.properties;
    const price = p.Parking?.number;
    const date = p["First seen"]?.date?.start;
    const at = Date.parse(date ?? "");
    if (
      !active(row) ||
      keys(row).some((key) => duplicates.has(key)) ||
      !amount(price) ||
      price === 0 ||
      p.Garage?.select?.name !== "Extra" ||
      !date ||
      !Number.isFinite(at) ||
      new Date(at).toISOString().slice(0, 10) !== date.slice(0, 10) ||
      at > now ||
      now - at > 30 * 86400000
    )
      continue;
    prices.push(price);
  }
  if (prices.length < 3) return null;
  return {
    low: Math.min(...prices),
    high: Math.max(...prices),
    samples: prices.length,
    windowDays: 30,
    basis: "active_landlord_offers" as const,
  };
}
