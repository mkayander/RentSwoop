import { readFileSync } from "node:fs";
import {
  parseRow,
  requireValid,
  sameEntry,
  stamp,
  type Entry,
} from "../lib/journal.ts";

type Role = "mail" | "review";
type Receipt = {
  revision: number;
  events: number;
  mode: string;
  digest: string;
  error?: unknown;
  reconcile?: unknown;
  paired?: boolean;
};
type Page = Receipt & { rows: Entry[]; next: number | null };
type Capture = {
  role: Role;
  trigger: "gmail" | "clock";
  task: string;
  target: string;
  run: string;
  time: number;
  original: boolean;
  reference: Entry;
  status: Receipt;
  before: Page[];
  request: { revision: number; rows: Entry[] };
  replay: Receipt & { added: number };
  after: Page[];
};
type Evidence = {
  version: 1;
  // Independent pins from the existing scheduler. Use fingerprints only.
  expected: Record<Role | "target", string>;
  captures: Capture[];
};
const fingerprint = (s: string) =>
  typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
function compare(r: Receipt, pin: Receipt) {
  requireValid(
    r &&
      r.error === undefined &&
      r.reconcile === undefined &&
      r.paired !== false &&
      r.mode === "merge" &&
      r.revision === pin.revision &&
      r.digest === pin.digest &&
      r.events === pin.events,
  );
}
function traverse(pages: Page[], reference: Entry, pin: Receipt) {
  requireValid(
    Array.isArray(pages) && pages.length > 0 && pages.length <= 1000,
  );
  const seen = new Set<string>();
  const rows: Entry[] = [];
  for (const [i, page] of pages.entries()) {
    compare(page, pin);
    requireValid(
      Array.isArray(page.rows) &&
        page.rows.length > 0 &&
        page.rows.length <= 50,
    );
    for (const raw of page.rows) {
      const row = parseRow(raw);
      requireValid(row.Subject === reference.Subject && !seen.has(row.Event));
      seen.add(row.Event);
      rows.push(row);
    }
    requireValid(
      i === pages.length - 1
        ? page.next === null
        : page.rows.length === 50 && page.next === rows.length,
    );
  }
  requireValid(
    rows.length <= pin.events &&
      sameEntry(
        reference,
        rows.find((r) => r.Event === reference.Event),
      ),
  );
  return rows;
}
function audit(c: Capture, expected: Evidence["expected"], now: number) {
  const { role, status } = c;
  requireValid(
    (role === "mail" || role === "review") &&
      c.original === true &&
      c.task === expected[role] &&
      c.target === expected.target &&
      fingerprint(c.run) &&
      c.trigger === (role === "mail" ? "gmail" : "clock") &&
      Number.isSafeInteger(c.time) &&
      c.time > 0 &&
      c.time <= now,
  );
  requireValid(
    Number.isSafeInteger(status.events) &&
      status.events > 0 &&
      Number.isSafeInteger(status.revision) &&
      status.revision > 0 &&
      fingerprint(status.digest),
  );
  compare(status, status);
  const reference = parseRow(c.reference);
  requireValid(
    reference.Kind === (role === "mail" ? "Mail" : "Home") &&
      reference.Basis === "Live" &&
      stamp(reference.Observed) <= c.time,
  );
  const before = traverse(c.before, reference, status);
  requireValid(
    c.request.revision === status.revision &&
      Array.isArray(c.request.rows) &&
      c.request.rows.length === 1 &&
      sameEntry(reference, parseRow(c.request.rows[0])),
  );
  compare(c.replay, status);
  requireValid(c.replay.added === 0);
  const after = traverse(c.after, reference, status);
  requireValid(
    before.length === after.length &&
      before.every((r, i) => sameEntry(r, after[i])),
  );
  return {
    role,
    time: c.time,
    revision: status.revision,
    events: status.events,
  };
}

// No transport and no automatic authorization. This only checks consistency
// of previously captured, privately attributed operation results.
export function auditActors(input: Evidence, now = Date.now()) {
  const { version, expected, captures } = input;
  requireValid(
    version === 1 &&
      fingerprint(expected.target) &&
      fingerprint(expected.mail) &&
      fingerprint(expected.review) &&
      expected.mail !== expected.review &&
      Array.isArray(captures) &&
      captures.length === 2,
  );
  const [a, b] = captures;
  requireValid(a.role !== b.role && a.run !== b.run);
  const rows = captures
    .map((c) => audit(c, expected, now))
    .sort((x, y) => x.time - y.time);
  requireValid(
    rows[0].revision <= rows[1].revision && rows[0].events <= rows[1].events,
  );
  if (a.status.revision === b.status.revision)
    requireValid(
      a.status.digest === b.status.digest &&
        a.status.events === b.status.events,
    );
  const unique = new Set(
    captures.flatMap((c) =>
      c.before.flatMap((p) => p.rows.map((r) => r.Event)),
    ),
  );
  requireValid(unique.size <= rows[1].events);
  return { consistent: true, observations: rows, ownership: "unchanged" };
}
if (import.meta.main) {
  try {
    requireValid(!process.stdin.isTTY && process.argv.length === 2);
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 16 * 1024 * 1024);
    console.log(JSON.stringify(auditActors(JSON.parse(raw))));
  } catch {
    console.error(
      "Hold. Verify both original triggers and complete journal readbacks privately.",
    );
    process.exitCode = 2;
  }
}
