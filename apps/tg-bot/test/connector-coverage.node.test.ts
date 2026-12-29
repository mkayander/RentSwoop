import { test, expect } from "vitest";
import { coverage } from "../scripts/connector-coverage.ts";
test("stale, missing, incomplete and overlapping windows never establish coverage", () => {
  const expected = ["journal_status direct", "journal_read last"];
  const rows = expected.map((label, i) => ({ label, recorded_ms: 10 + i }));
  const input = { start: 10, end: 11, expected, rows };
  expect(coverage({ ...input, rows: [] })).toBe("missing");
  expect(coverage({ ...input, start: 12, end: 20 })).toBe("stale");
  expect(coverage({ ...input, rows: rows.slice(1) })).toBe("incomplete");
  expect(coverage({ ...input, rows: [...rows, ...rows] })).toBe("ambiguous");
  expect(
    coverage({ ...input, rows: [rows[0], { ...rows[1], recorded_ms: 10 }] }),
  ).toBe("ambiguous");
  expect(coverage({ ...input, expected: [...expected].reverse() })).toBe(
    "ambiguous",
  );
  expect(coverage({ ...input, rows: [...rows].reverse() })).toBe("matched");
  expect(() =>
    coverage({ ...input, expected: ["journal_read private"] }),
  ).toThrow(/Invalid/);
});
