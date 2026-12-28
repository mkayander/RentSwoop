import { readFileSync } from "node:fs";
import {
  listing,
  mailKey,
  ordered,
  requireValid,
  stamp,
  type Decision,
  type Entry,
} from "./rental-journal.ts";

type Receipt = {
  provider: string;
  received: string;
  expectedCards?: number;
  ids: (string | null)[];
  processed: boolean;
  inbox: boolean;
};
type Window = {
  now: string;
  start: string;
  since: string;
  checkpoint?: string;
  rows: Entry[];
  inventory: string[];
  observed: Receipt[];
  mailComplete: boolean;
  inventoryComplete: boolean;
  journalComplete: boolean;
};
const grace = 30 * 60000;
// A checkpoint means every earlier receipt since adoption was settled.
// Rewind past an outage even if the usual overlap has already expired.
export function recoveryStart(now: string, since: string, checkpoint = since) {
  const first = stamp(since),
    last = stamp(checkpoint),
    end = stamp(now);
  requireValid(first <= last && last <= end);
  return new Date(Math.min(end - 48 * 3600000, last - grace)).toISOString();
}
export function recover(w: Window) {
  const now = stamp(w.now),
    first = stamp(w.since),
    start = stamp(w.start);
  const required = recoveryStart(w.now, w.since, w.checkpoint);
  const rows = ordered(w.rows);
  const inventory = new Map<string, number>();
  for (const id of w.inventory) {
    requireValid(listing(id));
    inventory.set(id, (inventory.get(id) ?? 0) + 1);
  }
  const receipts = new Map<string, Receipt>();
  const decisions = new Map<string, Map<number, Decision>>();
  const hold = new Set<string>();
  let historical = 0;
  for (const r of w.observed) {
    const time = stamp(r.received),
      key = mailKey(r.provider, r.received);
    requireValid(
      time >= start &&
        time <= now &&
        ["idealista", "fotocasa", "habitaclia", "yaencontre"].includes(
          r.provider,
        ),
    );
    if (time < first) {
      historical++;
      continue;
    }
    if (receipts.has(key)) hold.add(key);
    receipts.set(key, r);
    if (
      !Number.isInteger(r.expectedCards) ||
      !r.expectedCards ||
      r.expectedCards > 100 ||
      !Array.isArray(r.ids) ||
      r.expectedCards !== r.ids.length ||
      typeof r.inbox !== "boolean" ||
      typeof r.processed !== "boolean"
    )
      hold.add(key);
  }
  let incomplete =
    start > stamp(required) ||
    rows.length !== w.rows.length ||
    w.mailComplete !== true ||
    w.inventoryComplete !== true ||
    w.journalComplete !== true;
  for (const row of rows) {
    if (row.Kind !== "Mail") continue;
    const d: Decision = JSON.parse(row.Detail);
    if (stamp(d.received) < Math.max(first, start)) continue;
    const key = row.Subject,
      r = receipts.get(key);
    if (!r || stamp(row.Observed) > now) {
      incomplete = true;
      continue;
    }
    const map = decisions.get(key) ?? new Map<number, Decision>();
    const old = map.get(d.position);
    if (
      (d.expectedCards !== undefined && d.expectedCards !== r.expectedCards) ||
      !Array.isArray(r.ids) ||
      d.position >= r.ids.length ||
      (old?.id && old.id !== d.id) ||
      (old?.unit && old.unit !== d.unit)
    )
      hold.add(key);
    map.set(d.position, d);
    decisions.set(key, map);
  }
  const work = [];
  let complete = 0,
    inFlight = 0;
  if (!incomplete)
    for (const [key, r] of receipts) {
      if (now - stamp(r.received) < grace) {
        inFlight++;
        continue;
      }
      const positions = [];
      if (!hold.has(key))
        for (let i = 0; i < r.ids.length; i++) {
          const id = r.ids[i],
            d = decisions.get(key)?.get(i);
          if (
            typeof id !== "string" ||
            !(
              r.provider === "habitaclia"
                ? /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
                : r.provider === "yaencontre"
                  ? /^[1-9]\d{0,19}-[1-9]\d{0,19}$/
                  : /^[1-9]\d{0,19}$/
            ).test(id) ||
            (d?.id && d.id !== id)
          ) {
            hold.add(key);
            break;
          }
          const listingId = r.provider + ":" + id,
            count = inventory.get(listingId) ?? 0;
          if (count > 1 || (d?.unit && inventory.get(d.unit) !== 1)) {
            hold.add(key);
            break;
          }
          if (
            !d ||
            !d.expectedCards ||
            !d.id ||
            !["duplicate", "imported", "rejected"].includes(d.outcome)
          ) {
            // An ambiguous prior write must be reconciled, never re-created blindly.
            positions.push({
              position: i,
              action:
                count || d?.outcome === "ambiguous" ? "reconcile" : "screen",
            });
          } else if (d.outcome !== "rejected" && count !== 1) hold.add(key);
        }
      if (hold.has(key)) work.push({ key, action: "review" });
      else if (positions.length)
        work.push({ key, action: "resume", positions });
      else if (!r.processed || r.inbox) work.push({ key, action: "file" });
      else complete++;
    }
  const settled = !incomplete && !work.length;
  return {
    required,
    historical,
    incomplete,
    complete: incomplete ? null : complete,
    inFlight: incomplete ? null : inFlight,
    checkpoint: settled ? w.now : (w.checkpoint ?? w.since),
    work,
  };
}
if (import.meta.main) {
  try {
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 16 * 1024 * 1024);
    const plan = recover(JSON.parse(raw));
    console.log(JSON.stringify(plan));
    if (plan.incomplete || plan.work.length) process.exitCode = 2;
  } catch {
    console.error("Invalid private recovery window.");
    process.exitCode = 1;
  }
}
