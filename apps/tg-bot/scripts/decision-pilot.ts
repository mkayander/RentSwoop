import { readFileSync, statSync } from "node:fs";

type Pass = {
  entry: number;
  enrichment: number;
  review: number;
  attempted: number;
  decisions: number;
  missed: number;
};
type Pair = {
  cohort: "feed" | "manual";
  first: "normal" | "assisted";
  forecast: number;
  reference: number;
  setup: number;
  success: boolean;
  assistedSetup: boolean;
  normal: Pass | null;
  assisted: Pass | null;
};
type Sheet = { incident: boolean; attempts: Pair[] };
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid pilot worksheet");
}
function keys(x: object, expected: string) {
  check(
    x &&
      Object.keys(x).sort().join(" ") === expected.split(" ").sort().join(" "),
  );
}
function count(n: number, max: number) {
  return Number.isInteger(n) && n >= 0 && n <= max;
}
function duration(n: number) {
  return Number.isFinite(n) && n >= 0 && n <= 1440;
}
function median(values: (number | null)[]) {
  const sorted = values.filter((x) => x !== null).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    n,
    median: n
      ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
      : null,
  };
}
function savings(before: number, after: number) {
  return before > 0 ? (100 * (before - after)) / before : null;
}
function evaluate(row: Pair) {
  keys(
    row,
    "cohort first forecast reference setup success assistedSetup normal assisted",
  );
  check(
    ["feed", "manual"].includes(row.cohort) &&
      ["normal", "assisted"].includes(row.first) &&
      count(row.forecast, 10000) &&
      row.forecast > 0 &&
      count(row.reference, 10) &&
      duration(row.setup) &&
      row.setup <= 30 &&
      typeof row.success === "boolean" &&
      typeof row.assistedSetup === "boolean" &&
      (row.success || row.assisted === null),
  );
  const { normal, assisted } = row;
  for (const pass of [normal, assisted]) {
    if (pass === null) continue;
    keys(pass, "entry enrichment review attempted decisions missed");
    check(
      [pass.entry, pass.enrichment, pass.review].every(duration) &&
        count(pass.attempted, 10) &&
        count(pass.missed, row.reference) &&
        count(
          pass.decisions,
          Math.min(pass.attempted, row.reference - pass.missed),
        ),
    );
  }
  const time = (p: Pass) => p.entry + p.enrichment + p.review;
  const valid =
    normal &&
    assisted &&
    normal.decisions > 0 &&
    assisted.decisions > 0 &&
    time(normal) > 0;
  function delta(forecast: number) {
    if (!valid || !normal || !assisted) return null;
    return savings(
      time(normal) / normal.decisions,
      (time(assisted) + row.setup / forecast) / assisted.decisions,
    );
  }
  return {
    row,
    forecast: delta(row.forecast),
    single: delta(1),
    entry:
      normal?.attempted && assisted?.attempted
        ? savings(
            normal.entry / normal.attempted,
            assisted.entry / assisted.attempted,
          )
        : null,
    extraMiss: !!(normal && assisted && assisted.missed > normal.missed),
  };
}
export function decisionPilot(sheet: Sheet) {
  keys(sheet, "incident attempts");
  check(
    typeof sheet.incident === "boolean" &&
      Array.isArray(sheet.attempts) &&
      sheet.attempts.length <= 10,
  );
  const pairs = sheet.attempts.map(evaluate);
  function summarize(cohort: Pair["cohort"]) {
    const selected = pairs.filter((p) => p.row.cohort === cohort);
    check(selected.length <= 5);
    const forecast = median(selected.map((p) => p.forecast));
    const entry = median(selected.map((p) => p.entry));
    const quick = selected.filter(
      ({ row: r }) => r.success && !r.assistedSetup && r.setup <= 15,
    ).length;
    const moreMisses = selected.filter((p) => p.extraMiss).length;
    const missing = selected.filter(
      (p) => !p.row.normal || !p.row.assisted,
    ).length;
    const byOrder = {
      normal: median(
        selected.filter((p) => p.row.first === "normal").map((p) => p.forecast),
      ),
      assisted: median(
        selected
          .filter((p) => p.row.first === "assisted")
          .map((p) => p.forecast),
      ),
    };
    const normalFirst = selected.filter((p) => p.row.first === "normal").length;
    const balanced =
      Math.abs(2 * normalFirst - selected.length) <= 1 &&
      byOrder.normal.n > 0 &&
      byOrder.assisted.n > 0;
    const assisted = selected.flatMap(({ row }) =>
      row.assisted ? [row.assisted] : [],
    );
    const minutes = {
      entry: median(assisted.map((p) => p.entry)),
      enrichment: median(assisted.map((p) => p.enrichment)),
      review: median(assisted.map((p) => p.review)),
    };
    const costs = Object.entries(minutes).sort(
      (a, b) => (b[1].median ?? 0) - (a[1].median ?? 0),
    );
    const dominant =
      (costs[0][1].median ?? 0) > (costs[1][1].median ?? 0)
        ? costs[0][0]
        : null;
    function nextStep() {
      if (sheet.incident) return "stop";
      if (selected.length < 5 || forecast.n < 3) return "insufficient";
      if (quick < 4) return "repair_setup";
      if (moreMisses) return "review_misses";
      if (
        missing ||
        selected.some((p) => p.row.reference > 0 && p.forecast === null)
      )
        return "incomplete";
      if (!balanced) return "check_order";
      return forecast.median !== null && forecast.median >= 30
        ? "repeat_on_fresh_batch"
        : "investigate_time";
    }
    const decision = nextStep();
    return {
      cohort,
      attempts: selected.length,
      quick,
      failed: selected.filter((p) => !p.row.success).length,
      missing,
      zeroDecisions: selected.filter(
        (p) => p.row.normal?.decisions === 0 || p.row.assisted?.decisions === 0,
      ).length,
      moreMisses,
      forecast,
      single: median(selected.map((p) => p.single)),
      entry,
      byOrder,
      assistedMinutes: minutes,
      dominant,
      manualEntryHalved:
        cohort === "manual" &&
        (decision === "repeat_on_fresh_batch" ||
          decision === "investigate_time") &&
        entry.n === selected.length &&
        entry.median !== null
          ? entry.median >= 50
          : null,
      decision,
    };
  }
  return [summarize("feed"), summarize("manual")];
}
if (import.meta.main) {
  try {
    const file = process.argv[2];
    check(
      process.argv.length === 3 &&
        statSync(file).isFile() &&
        statSync(file).size <= 32768,
    );
    console.log(
      JSON.stringify(decisionPilot(JSON.parse(readFileSync(file, "utf8")))),
    );
  } catch {
    console.error(
      "Check the anonymous input against docs/product/worksheet.md.",
    );
    process.exitCode = 1;
  }
}
