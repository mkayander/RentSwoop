import { readFileSync } from "node:fs";
import { requireValid } from "../lib/journal.ts";

type LogRow = { recorded_ms: number; label: string };
const allowed =
  /^journal_(status (direct|merge|probe|unconfirmed)|read (more|last|unconfirmed)|append (unchanged|committed|unconfirmed))$/;

// Compare a single independently observed window. Never infer delivery from logs.
export function coverage(input: {
  start: number;
  end: number;
  expected: string[];
  rows: LogRow[];
}) {
  const { start, end, expected, rows } = input;
  requireValid(
    Number.isSafeInteger(start) &&
      start > 0 &&
      Number.isSafeInteger(end) &&
      start <= end &&
      Array.isArray(expected) &&
      expected.length > 0 &&
      expected.length <= 256 &&
      expected.every((x) => typeof x === "string" && allowed.test(x)) &&
      Array.isArray(rows) &&
      rows.length <= 256 &&
      rows.every(
        (r) =>
          Number.isSafeInteger(r.recorded_ms) &&
          r.recorded_ms > 0 &&
          typeof r.label === "string" &&
          (r.label === "invalid" || allowed.test(r.label)),
      ),
  );
  const window = rows
    .filter((r) => r.recorded_ms >= start && r.recorded_ms <= end)
    .sort((a, b) => a.recorded_ms - b.recorded_ms);
  if (!window.length)
    return rows.length && rows.every((r) => r.recorded_ms < start)
      ? "stale"
      : "missing";
  if (window.length < expected.length) return "incomplete";
  if (
    window.length !== expected.length ||
    window.some(
      (r, i) =>
        r.label !== expected[i] || r.recorded_ms === window[i - 1]?.recorded_ms,
    )
  )
    return "ambiguous";
  return "matched";
}
if (import.meta.main) {
  try {
    requireValid(!process.stdin.isTTY && process.argv.length === 2);
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 65536);
    const result = coverage(JSON.parse(raw));
    console.log(result);
    if (result !== "matched") process.exitCode = 2;
  } catch {
    console.error("Invalid connector evidence");
    process.exitCode = 2;
  }
}
