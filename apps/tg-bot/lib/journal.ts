import { reconcileIntake, type Ledger } from "./intake.ts";

type Card = Ledger["events"][number]["cards"][number];
export type Decision = Pick<
  Card,
  "position" | "outcome" | "reason" | "id" | "unit"
> & {
  provider: string;
  received: string;
  expectedCards?: number;
};
export type Facts = {
  rent?: number | null;
  fees?: number | null;
  parking?: number | null;
  garage?: "Included" | "Extra" | "Unknown" | "Conflict";
  pets?: "Allowed" | "No" | "Ask";
  lease?: "residential" | "seasonal" | "conflict" | "unknown";
  check?:
    "Pending" | "Verified" | "Blocked" | "Removed" | "Conflict" | "Historical";
  publication?: "active" | "removed" | "unknown";
  channel?: "mail" | "search";
  fit?: "yes" | "no" | "unknown";
  unit?: string;
};
export type Entry = {
  Event: string;
  Kind: "Mail" | "Home";
  Observed: string;
  Subject: string;
  Basis: "Live" | "Review" | "Baseline";
  Detail: string;
};
export function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid or conflicting journal evidence");
}
export function stamp(s: string) {
  const n = Date.parse(s);
  requireValid(Number.isFinite(n) && new Date(n).toISOString() === s);
  return n;
}
export function listing(s: string) {
  return (
    typeof s === "string" &&
    /^[a-z][a-z0-9_-]{0,24}:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s)
  );
}
function fields(x: object, names: string[]) {
  requireValid(
    x &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      Object.keys(x).length &&
      Object.keys(x).every((k) => names.includes(k)),
  );
}
const enums = {
  garage: ["Included", "Extra", "Unknown", "Conflict"],
  pets: ["Allowed", "No", "Ask"],
  lease: ["residential", "seasonal", "conflict", "unknown"],
  check: [
    "Pending",
    "Verified",
    "Blocked",
    "Removed",
    "Conflict",
    "Historical",
  ],
  publication: ["active", "removed", "unknown"],
  channel: ["mail", "search"],
  fit: ["yes", "no", "unknown"],
};
function facts(d: Facts) {
  fields(d, ["rent", "fees", "parking", "unit", ...Object.keys(enums)]);
  for (const k of ["rent", "fees", "parking"] as const) {
    const x = d[k];
    requireValid(
      x == null ||
        (Number.isFinite(x) &&
          x >= 0 &&
          x <= 100000 &&
          Math.round(x * 100) / 100 === x &&
          (k !== "rent" || x > 0)),
    );
  }
  for (const k of Object.keys(enums) as (keyof typeof enums)[]) {
    const x = d[k];
    requireValid(x === undefined || enums[k].includes(x));
  }
  requireValid(d.unit === undefined || listing(d.unit));
  requireValid(
    !(d.publication === "removed" && d.check === "Verified") &&
      !(d.publication === "active" && d.check === "Removed"),
  );
}
export function mailKey(provider: string, received: string) {
  requireValid(
    typeof provider === "string" && /^[a-z][a-z0-9_-]{0,24}$/.test(provider),
  );
  return provider + "_" + stamp(received);
}
export function asEvent(row: Entry): Ledger["events"][number] {
  const d: Decision = JSON.parse(row.Detail);
  fields(d, [
    "position",
    "provider",
    "received",
    "expectedCards",
    "outcome",
    "reason",
    "id",
    "unit",
  ]);
  requireValid(
    row.Basis !== "Baseline" && row.Subject === mailKey(d.provider, d.received),
  );
  requireValid(d.unit === undefined || listing(d.unit));
  requireValid(
    d.id === undefined ||
      (/^[\w-]{1,64}$/.test(d.id) && typeof d.id === "string"),
  );
  requireValid(d.reason !== "cross_post" || !!d.unit);
  const { provider, received, expectedCards, unit: _unit, ...card } = d;
  return {
    key: row.Subject,
    provider,
    received,
    processed: row.Observed,
    expectedCards,
    labeled: false,
    cards: [card],
  };
}
// Notion renders punctuation as escaped Markdown. Only undo connector escapes
// before validating the six-column export. Never persist arbitrary page fields.
export function parseRow(input: Entry): Entry {
  fields(input, ["Event", "Kind", "Subject", "Basis", "Detail", "Observed"]);
  const row = { ...input };
  for (const k of [
    "Event",
    "Kind",
    "Subject",
    "Basis",
    "Detail",
    "Observed",
  ] as const) {
    const value = input[k];
    requireValid(typeof value === "string" && value.length <= 1800);
    Object.assign(row, { [k]: value.replace(/\\([{}_[\]*])/g, "$1") });
  }
  stamp(row.Observed);
  requireValid(["Review", "Live", "Baseline"].includes(row.Basis));
  const d = JSON.parse(row.Detail);
  if (row.Kind === "Mail") {
    const e = asEvent(row);
    requireValid(
      row.Event === "M/" + row.Subject + "/" + d.position + "/" + row.Observed,
    );
    reconcileIntake({
      version: 1,
      mailComplete: false,
      inventoryComplete: false,
      inventory: [],
      events: [e],
    });
  } else {
    requireValid(
      row.Kind === "Home" &&
        listing(row.Subject) &&
        row.Event === "H/" + row.Subject + "/" + row.Observed,
    );
    facts(d);
  }
  row.Detail = JSON.stringify(d, Object.keys(d).sort());
  return row;
}
export function ordered(rows: Entry[]) {
  requireValid(Array.isArray(rows) && rows.length <= 50000);
  const map = new Map<string, Entry>();
  for (const raw of rows) {
    const row = parseRow(raw),
      prev = map.get(row.Event);
    requireValid(!prev || sameEntry(prev, row));
    map.set(row.Event, row);
  }
  return [...map.values()].sort(
    (a, b) =>
      a.Observed.localeCompare(b.Observed) || a.Event.localeCompare(b.Event),
  );
}

// The connector must supply a complete fresh read on each attempt. A failed
// read-back never authorizes a blind retry or a Gmail state change.
export interface JournalStore {
  read: () => Promise<{ complete: boolean; rows: Entry[] }>;
  append: (rows: Entry[]) => Promise<void>;
}
export async function record(store: JournalStore, incoming: Entry[]) {
  const before = await store.read();
  requireValid(before.complete === true);
  const current = ordered(before.rows);
  requireValid(current.length === before.rows.length);
  const seen = new Set(current.map((r) => r.Event));
  const next = ordered([...current, ...incoming]);
  const inserts = next.filter((r) => !seen.has(r.Event));
  if (inserts.length) await store.append(inserts);
  const after = await store.read();
  requireValid(after.complete === true);
  const index = new Map(ordered(after.rows).map((r) => [r.Event, r]));
  requireValid(
    index.size === after.rows.length &&
      next.every((r) => sameEntry(r, index.get(r.Event))),
  );
  return { added: inserts.length, verified: next.length };
}

// A replay may receive a new observation time. Resolve by the most recent
// decision on the original card, without erasing any previous attempts.
export function planDecision(rows: Entry[], row: Entry) {
  const next = parseRow(row);
  requireValid(next.Kind === "Mail");
  const decision: Decision = JSON.parse(next.Detail);
  const seen = ordered(rows).filter(
    (r) => r.Kind === "Mail" && r.Subject === next.Subject,
  );
  for (const other of seen) {
    const d: Decision = JSON.parse(other.Detail);
    if (d.expectedCards !== undefined)
      requireValid(d.expectedCards === decision.expectedCards);
    if (d.position === decision.position && d.id)
      requireValid(d.id === decision.id);
  }
  const prior = seen.findLast(
    (r) => JSON.parse(r.Detail).position === decision.position,
  );
  if (prior?.Detail === next.Detail) return [];
  // A replay finds the row created by this message. Preserve the import
  // decision instead of counting the same card as a fresh duplicate.
  if (
    prior &&
    JSON.parse(prior.Detail).outcome === "imported" &&
    decision.outcome === "duplicate" &&
    decision.reason === "repeat"
  )
    return [];
  requireValid(!prior || prior.Observed < next.Observed);
  return [next];
}

export function sameEntry(a: Entry, b: Entry | undefined) {
  return !!b && (Object.keys(a) as (keyof Entry)[]).every((k) => a[k] === b[k]);
}
