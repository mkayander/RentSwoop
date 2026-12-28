import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { screenRentals, type RentalCard } from "@rentswoop/housing/rental-risk";
import {
  primaryIdentity,
  verifyPage,
  type PrimaryInput,
  type PrimaryEvidence,
} from "./primary-page.ts";

// The authorized importer supplies one read-back per saved home. In daily mode
// the input order is the private shortlist order, never raw inventory order.
type Home = PrimaryInput &
  RentalCard & {
    check: string;
    stage: string;
    readBack: boolean;
    checked?: string;
    busy?: boolean;
    hold?: boolean;
  };
type Batch = {
  mode: "intake" | "daily";
  inventoryComplete: boolean;
  queueComplete?: boolean;
  homes: Home[];
  recent?: RentalCard[];
};
type Check = (home: PrimaryInput) => Promise<PrimaryEvidence>;
const day = 86400000;

function lastCheck(value: string | undefined, now: number) {
  if (value === undefined) return 0;
  const stamp = Date.parse(value);
  if (
    !Number.isFinite(stamp) ||
    stamp > now ||
    new Date(stamp).toISOString() !== value
  )
    throw Error("Invalid observation time");
  return stamp;
}

export async function checkRentals(
  data: Batch,
  check: Check = verifyPage,
  now = Date.now(),
) {
  if (
    !["intake", "daily"].includes(data.mode) ||
    !Array.isArray(data.homes) ||
    data.homes.length > 100 ||
    !Array.isArray(data.recent ?? []) ||
    new Set(data.homes.map((h) => h.listing)).size !== data.homes.length
  )
    throw Error("Invalid review batch");
  const daily = data.mode === "daily";
  if (data.inventoryComplete !== true || (daily && data.queueComplete !== true))
    return { complete: false, deferred: data.homes.length, results: [] };
  const risks = new Map(
    screenRentals([...(data.recent ?? []), ...data.homes]).map((r) => [
      r.listing,
      r,
    ]),
  );
  let unresolved = 0;
  const candidates = data.homes.filter((h) => {
    if (
      h.readBack !== true ||
      !primaryIdentity(h.url) ||
      primaryIdentity(h.url) !== h.listing ||
      typeof h.stage !== "string" ||
      typeof h.check !== "string" ||
      (h.busy !== undefined && typeof h.busy !== "boolean") ||
      (h.hold !== undefined && typeof h.hold !== "boolean")
    ) {
      unresolved++;
      return false;
    }
    if (
      h.busy ||
      h.hold ||
      !["New", "Review", "Shortlist"].includes(h.stage) ||
      !["Verified", "Pending"].includes(h.check)
    )
      return false;
    const age = now - lastCheck(h.checked, now);
    if (risks.get(h.listing)?.hold) return true;
    return daily
      ? h.check === "Verified" && age >= day
      : h.check === "Pending" && age >= day;
  });
  // Keep the five leading eligible homes, checking the oldest evidence first.
  const selected = daily
    ? candidates
        .slice(0, 5)
        .sort((a, b) => lastCheck(a.checked, now) - lastCheck(b.checked, now))
    : candidates;
  const results = [];
  const denied = new Set<string>();
  for (const home of selected) {
    const risk = risks.get(home.listing)!;
    const host = new URL(home.url).hostname.replace(/^www\./, "");
    if (denied.has(host) && !risk.hold) continue;
    let evidence: PrimaryEvidence;
    if (risk.hold) evidence = { status: "Conflict", reasons: risk.reasons };
    else {
      if (check === verifyPage && results.length) await delay(1100);
      evidence = await check(home);
      if (evidence.status === "Blocked") denied.add(host);
    }
    const change =
      evidence.status === "Verified"
        ? home.check === "Verified"
          ? "refresh"
          : "confirmed"
        : evidence.status === "Removed"
          ? "withdrawn"
          : evidence.status === "Conflict"
            ? "review"
            : "unconfirmed";
    results.push({
      listing: home.listing,
      ...evidence,
      change,
      observed: new Date(now).toISOString(),
    });
  }
  const deferred = unresolved + selected.length - results.length;
  return {
    complete:
      deferred === 0 &&
      denied.size === 0 &&
      results.every((r) => r.change !== "unconfirmed"),
    skipped: data.homes.length - results.length - deferred,
    deferred,
    results,
  };
}
if (import.meta.main) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--live")
      throw Error();
    const raw = readFileSync(0, "utf8");
    if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw Error();
    const report = await checkRentals(JSON.parse(raw));
    console.log(JSON.stringify(report));
    if (!report.complete) process.exitCode = 2;
  } catch {
    console.error("Use --live with a validated private review batch on stdin.");
    process.exitCode = 1;
  }
}
