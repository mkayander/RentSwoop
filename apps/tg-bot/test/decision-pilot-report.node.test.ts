import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vitest";
import {
  evidenceReport,
  type Worksheet,
} from "../scripts/decision-pilot-report.ts";

function paired(): Worksheet {
  const ordinary = {
    attempted: 9,
    entry: 18,
    correction: 4.5,
    enrichment: 6,
    review: 6,
    missed: 0,
    decisions: 4,
    surfaced: 9,
    office: 4,
    beach: 3,
    score: 2,
  };
  return {
    version: 2,
    evidence: "observed",
    incident: false,
    falseVerification: false,
    inventedCosts: false,
    representative: true,
    attempts: Array.from({ length: 10 }, (_, i) => ({
      cohort: i < 5 ? "feed" : "manual",
      first: i % 2 ? "assisted" : "normal",
      distinct: 9,
      reference: 4,
      forecast: 4,
      sameBatch: true,
      setup: 12,
      success: true,
      assistedSetup: false,
      normal: { ...ordinary },
      assisted: {
        ...ordinary,
        entry: 9,
        correction: 1.8,
        enrichment: 4,
        review: 5,
        surfaced: 6,
      },
    })),
  };
}

test("paired review exposes setup, correction, yield and measured coverage without counting corrections twice", () => {
  const report = evidenceReport(paired());
  expect(report).toMatchObject({
    next: "evaluate_local_preview",
    writer: "hold",
  });
  expect(report.cohorts[0]).toMatchObject({
    quick: 5,
    forecast: { median: 30 },
    single: { median: 0 },
    gaps: [],
    normal: { correctionPerHome: { median: 0.5 }, reviewYield: 4 / 9 },
    assisted: {
      observed: 5,
      attempted: 45,
      surfaced: 30,
      missed: 0,
      reviewYield: 4 / 6,
      correctionPerHome: { median: 0.2 },
      office: { confirmed: 20, eligible: 45, fraction: 4 / 9 },
      beach: { confirmed: 15 },
      score: { confirmed: 10 },
    },
  });
  expect(report.cohorts[1].manualEntryHalved).toBe(true);
  for (const field of [
    "incident",
    "inventedCosts",
    "falseVerification",
  ] as const) {
    expect(evidenceReport({ ...paired(), [field]: true })).toMatchObject({
      next: "stop",
      writer: "hold",
    });
  }
  expect(evidenceReport({ ...paired(), evidence: "synthetic" })).toMatchObject({
    next: "hold",
    writer: "hold",
  });
});

test("incomplete coverage, mixed batches, order bias, safety and format gaps hold investment", () => {
  for (const [gap, change] of [
    [
      "format",
      (s: Worksheet) => {
        s.representative = false;
      },
    ],
    [
      "coverage",
      (s: Worksheet) => {
        s.attempts[5].assisted!.office = null;
      },
    ],
    [
      "safety_unknown",
      (s: Worksheet) => {
        s.falseVerification = null;
      },
    ],
    [
      "correction",
      (s: Worksheet) => {
        s.attempts[6].normal!.correction = null;
      },
    ],
    [
      "order",
      (s: Worksheet) => {
        [s.attempts[6], s.attempts[7]] = [s.attempts[7], s.attempts[6]];
      },
    ],
    [
      "unpaired",
      (s: Worksheet) => {
        s.attempts[6].sameBatch = false;
      },
    ],
    [
      "entry_baseline",
      (s: Worksheet) => {
        s.attempts[6].normal!.entry = 0;
        s.attempts[6].normal!.correction = 0;
      },
    ],
    [
      "insufficient",
      (s: Worksheet) => {
        s.attempts.pop();
      },
    ],
  ] as const) {
    const sheet = paired();
    change(sheet);
    const result = evidenceReport(sheet);
    expect(result.next).toBe("hold");
    expect(result.cohorts[1].gaps).toContain(gap);
  }
  const sheet = paired();
  sheet.attempts[5].assisted!.office = null;
  expect(evidenceReport(sheet).cohorts[1].assisted.office).toMatchObject({
    missing: 9,
    confirmed: 16,
    fraction: null,
  });
});

test("target setup, review quality and time bottlenecks before any intake investment", () => {
  const sheet = paired();
  for (const attempt of sheet.attempts.slice(0, 5))
    attempt.normal!.surfaced = 4;
  expect(evidenceReport(sheet).next).toBe("inspect_relevance");
  for (const attempt of sheet.attempts) {
    attempt.normal!.surfaced = 9;
    attempt.normal!.office = "disabled";
    attempt.assisted!.office = "disabled";
    attempt.assisted!.entry = 10;
  }
  expect(evidenceReport(sheet).cohorts[0].assisted.office).toMatchObject({
    eligible: 0,
    missing: 0,
    fraction: null,
  });
  expect(evidenceReport(sheet).next).toBe("inspect_intake");
  for (const attempt of sheet.attempts) attempt.assisted!.review = 15;
  expect(evidenceReport(sheet).next).toBe("inspect_relevance");
  for (const attempt of sheet.attempts) attempt.assisted!.enrichment = 20;
  expect(evidenceReport(sheet).next).toBe("test_incomplete_review");
  Object.assign(sheet.attempts[1].assisted!, { missed: 1, decisions: 3 });
  expect(evidenceReport(sheet).next).toBe("review_misses");
  for (const row of sheet.attempts.slice(2, 5))
    Object.assign(row, {
      success: false,
      assisted: null,
      setupIssue: "access",
    });
  const result = evidenceReport(sheet);
  expect(result.next).toBe("repair_setup");
  expect(result.cohorts[0]).toMatchObject({
    attempts: 5,
    quick: 2,
    failed: 3,
    setupIssues: { access: 3 },
  });
});

test("reject impossible counts, hidden personal information and swapped enabled destinations", () => {
  for (const change of [
    { surfaced: 3 },
    { correction: 10 },
    { office: 10 },
    { beach: "disabled" },
    { score: -1 },
    { other: "private" },
  ]) {
    const sheet = paired();
    Object.assign(sheet.attempts[0].assisted!, change);
    expect(() => evidenceReport(sheet)).toThrow("Invalid pilot");
  }
});

test("CLI template, aggregate report and original command use only bounded local inputs", () => {
  const script = join(import.meta.dirname, "../scripts/decision-pilot.ts");
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      env: {},
      encoding: "utf8",
    });
  const dir = mkdtempSync(join(tmpdir(), "pilot-"));
  const file = join(dir, "sensitive-token.json");
  try {
    const template = JSON.parse(run("--template").stdout);
    expect(template).toMatchObject({
      version: 2,
      evidence: "synthetic",
      incident: null,
    });
    expect(template.attempts[0].assisted.correction).toBeNull();
    writeFileSync(file, JSON.stringify({ ...paired(), evidence: "synthetic" }));
    const report = JSON.parse(run("--report", file).stdout);
    expect(report.next).toBe("hold");
    expect(report.cohorts[1]).not.toHaveProperty("first");
    writeFileSync(file, JSON.stringify({ incident: false, attempts: [] }));
    expect(JSON.parse(run(file).stdout)).toHaveLength(2);
    for (const text of [
      '{"sensitive-token":1}',
      "sensitive-token",
      " ".repeat(32769),
    ]) {
      writeFileSync(file, text);
      const response = run("--report", file);
      expect(response.status).toBe(1);
      expect(response.stdout).toBe("");
      expect(response.stderr).not.toContain("sensitive-token");
    }
    expect(run("--report").status).toBe(1);
    expect(run("--template", file).status).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
