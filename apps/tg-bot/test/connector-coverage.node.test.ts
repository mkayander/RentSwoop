import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import { test, expect } from "vitest";
import { outcome } from "../connector/index.js";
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

test("confirmed status and read receipts can have stale or incomplete telemetry", () => {
  const receipt = { revision: 3, digest: "a".repeat(64), mode: "direct" };
  const expected = [
    outcome("journal_status", receipt),
    outcome("journal_read", { ...receipt, rows: [], next: 1 }),
    outcome("journal_read", { ...receipt, rows: [], next: null }),
  ];
  expect(expected).toEqual([
    "journal_status direct",
    "journal_read more",
    "journal_read last",
  ]);
  const olderControl = { recorded_ms: 900, label: "journal_status direct" };
  const laterControl = { recorded_ms: 2100, label: "journal_status direct" };
  const [status, page, last] = expected.map((label, index) => ({
    recorded_ms: 1200 + index * 100,
    label,
  }));
  const window = { start: 1000, end: 2000, expected };
  expect(coverage({ ...window, rows: [olderControl] })).toBe("stale");
  expect(coverage({ ...window, rows: [olderControl, laterControl] })).toBe(
    "missing",
  );
  expect(coverage({ ...window, rows: [olderControl, status, last] })).toBe(
    "incomplete",
  );
  expect(
    coverage({
      ...window,
      rows: [olderControl, status, page, last, laterControl],
    }),
  ).toBe("matched");
});

test("the offline CLI reports coverage without echoing input or resolving an operation", () => {
  const script = fileURLToPath(
    new URL("../scripts/connector-coverage.ts", import.meta.url),
  );
  const window = {
    start: 1000,
    end: 2000,
    expected: ["journal_append committed"],
  };
  const cases = [
    { rows: [], status: 2, stdout: "missing", stderr: "" },
    {
      rows: [{ recorded_ms: 1500, label: "journal_append unconfirmed" }],
      status: 2,
      stdout: "ambiguous",
      stderr: "",
    },
    {
      rows: [{ recorded_ms: 1500, label: "journal_append committed" }],
      status: 0,
      stdout: "matched",
      stderr: "",
    },
    {
      rows: [{ recorded_ms: 1500, label: "synthetic input must not appear" }],
      status: 2,
      stdout: "",
      stderr: "Invalid connector evidence",
    },
  ];
  for (const { rows, status, stdout, stderr } of cases) {
    const result = spawnSync(process.execPath, [script], {
      input: JSON.stringify({ ...window, rows }),
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(status);
    expect(result.stdout.trim()).toBe(stdout);
    expect(result.stderr.trim()).toBe(stderr);
  }
});
