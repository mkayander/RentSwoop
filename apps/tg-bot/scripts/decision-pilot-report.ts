import {
  check,
  count,
  decisionPilot,
  keys,
  median,
  type Pair,
  type Pass,
} from "./decision-pilot-core.ts";

const routes = ["office", "beach"] as const;
const issues = [
  "access",
  "schema",
  "configuration",
  "preview",
  "other",
  "unknown",
] as const;
type MeasuredPass = Pass & {
  correction: number | null;
  surfaced: number;
  score: number | null;
  office: number | null | "disabled";
  beach: number | null | "disabled";
};
type Attempt = Omit<Pair, "normal" | "assisted"> & {
  setupIssue?: (typeof issues)[number] | null;
  distinct: number;
  sameBatch: boolean;
  normal: MeasuredPass | null;
  assisted: MeasuredPass | null;
};
export type Worksheet = {
  version: 2;
  evidence: "synthetic" | "observed";
  representative: boolean;
  incident: boolean;
  inventedCosts: boolean | null;
  falseVerification: boolean | null;
  attempts: Attempt[];
};

export function template() {
  const pass = {
    attempted: null,
    entry: null,
    correction: null,
    enrichment: null,
    review: null,
    decisions: null,
    missed: null,
    surfaced: null,
    office: null,
    beach: null,
    score: null,
  };
  return {
    version: 2,
    evidence: "synthetic",
    representative: false,
    incident: null,
    inventedCosts: null,
    falseVerification: null,
    attempts: [
      {
        cohort: null,
        first: null,
        forecast: null,
        distinct: null,
        reference: null,
        sameBatch: null,
        setup: null,
        success: null,
        assistedSetup: null,
        setupIssue: null,
        normal: pass,
        assisted: { ...pass },
      },
    ],
  };
}

// Strip only validated measurement fields before reusing the strict paired evaluator.
function pair(row: Attempt): Pair {
  const { distinct, sameBatch, setupIssue, normal, assisted, ...base } = row;
  check(
    setupIssue == null ||
      (issues.includes(setupIssue) &&
        (!row.success || row.assistedSetup || row.setup > 15)),
  );
  check(
    count(distinct, 10) &&
      distinct > 0 &&
      row.reference <= distinct &&
      typeof sameBatch === "boolean",
  );
  function timing(pass: MeasuredPass | null) {
    if (pass === null) return null;
    const { correction, surfaced, office, beach, score, ...timed } = pass;
    check(
      pass.attempted <= distinct &&
        count(surfaced, pass.attempted) &&
        row.reference - pass.missed <= surfaced &&
        surfaced <= distinct - pass.missed &&
        (correction === null ||
          (Number.isFinite(correction) &&
            correction >= 0 &&
            correction <= pass.entry)) &&
        (score === null || count(score, pass.attempted)) &&
        [office, beach].every(
          (n) => n === null || n === "disabled" || count(n, pass.attempted),
        ),
    );
    return timed;
  }
  if (normal && assisted)
    for (const k of routes)
      check((normal[k] === "disabled") === (assisted[k] === "disabled"));
  return { ...base, normal: timing(normal), assisted: timing(assisted) };
}

function measurements(rows: Attempt[], mode: "normal" | "assisted") {
  const observed = rows.flatMap((row) =>
    row[mode] ? [{ pass: row[mode], reference: row.reference }] : [],
  );
  const sum = (value: (pass: MeasuredPass, reference: number) => number) =>
    observed.reduce((n, x) => n + value(x.pass, x.reference), 0);
  const attempted = sum((p) => p.attempted),
    surfaced = sum((p) => p.surfaced),
    missed = sum((p) => p.missed);
  function coverage(key: "office" | "beach" | "score") {
    const eligible = sum((p) => (p[key] === "disabled" ? 0 : p.attempted));
    const missing = sum((p) => (p[key] === null ? p.attempted : 0));
    const confirmed = sum((p) => (typeof p[key] === "number" ? p[key] : 0));
    return {
      eligible,
      confirmed,
      missing,
      fraction: eligible && !missing ? confirmed / eligible : null,
    };
  }
  const correction = median(
    observed.map(({ pass: p }) =>
      p.correction === null || !p.attempted ? null : p.correction / p.attempted,
    ),
  );
  return {
    observed: observed.length,
    attempted,
    surfaced,
    missed,
    reviewYield: surfaced
      ? sum((p, reference) => reference - p.missed) / surfaced
      : null,
    correctionPerHome: correction,
    office: coverage("office"),
    beach: coverage("beach"),
    score: coverage("score"),
  };
}

export function evidenceReport(sheet: Worksheet) {
  keys(
    sheet,
    "version evidence representative incident inventedCosts falseVerification attempts",
  );
  check(
    sheet.version === 2 &&
      ["observed", "synthetic"].includes(sheet.evidence) &&
      typeof sheet.incident === "boolean" &&
      typeof sheet.representative === "boolean" &&
      [sheet.inventedCosts, sheet.falseVerification].every(
        (v) => v === null || typeof v === "boolean",
      ) &&
      Array.isArray(sheet.attempts) &&
      sheet.attempts.length <= 10,
  );
  const incident =
    sheet.incident ||
    sheet.inventedCosts === true ||
    sheet.falseVerification === true;
  const results = decisionPilot({
    incident,
    attempts: sheet.attempts.map(pair),
  });
  const cohorts = results.map((result) => {
    const rows = sheet.attempts.filter((x) => x.cohort === result.cohort);
    const normal = measurements(rows, "normal"),
      assisted = measurements(rows, "assisted");
    const gaps: string[] = [];
    if (sheet.evidence === "synthetic") gaps.push("synthetic");
    if (sheet.inventedCosts === null || sheet.falseVerification === null)
      gaps.push("safety_unknown");
    if (rows.some((r) => !r.sameBatch)) gaps.push("unpaired");
    if (rows.some((r, i) => i > 0 && r.first === rows[i - 1].first))
      gaps.push("order");
    if (
      result.decision !== "repeat_on_fresh_batch" &&
      result.decision !== "investigate_time"
    )
      gaps.push(result.decision);
    if ([normal, assisted].some((m) => m.correctionPerHome.n !== rows.length))
      gaps.push("correction");
    if (
      rows.some((r) =>
        [r.normal, r.assisted].some(
          (p) => p && [p.office, p.beach, p.score].includes(null),
        ),
      )
    )
      gaps.push("coverage");
    if (result.cohort === "manual" && !sheet.representative)
      gaps.push("format");
    if (result.cohort === "manual" && result.entry.n !== rows.length)
      gaps.push("entry_baseline");
    const slow = rows.filter(
      (r) => !r.success || r.assistedSetup || r.setup > 15,
    );
    const setupIssues = Object.fromEntries(
      issues.map((issue) => [
        issue,
        slow.filter((r) => (r.setupIssue ?? "unknown") === issue).length,
      ]),
    );
    return { ...result, setupIssues, normal, assisted, gaps };
  });
  const [feed, manual] = cohorts;
  function next() {
    if (incident) return "stop";
    if (sheet.evidence === "synthetic") return "hold";
    if (sheet.falseVerification === null || sheet.inventedCosts === null)
      return "hold";
    if (cohorts.some((c) => c.attempts === 5 && c.quick < 4))
      return "repair_setup";
    if (cohorts.some((c) => c.moreMisses)) return "review_misses";
    if (cohorts.some((c) => c.gaps.length)) return "hold";
    if (cohorts.some((c) => c.dominant === "enrichment"))
      return "test_incomplete_review";
    if (
      cohorts.some(
        (c) =>
          (c.decision === "investigate_time" && c.dominant === "review") ||
          (c.assisted.reviewYield !== null &&
            c.normal.reviewYield !== null &&
            c.assisted.reviewYield < c.normal.reviewYield),
      )
    )
      return "inspect_relevance";
    if (manual.dominant === "entry" && manual.manualEntryHalved === false)
      return "inspect_intake";
    if (
      feed.decision !== "repeat_on_fresh_batch" ||
      manual.decision !== "repeat_on_fresh_batch"
    )
      return "investigate_time";
    if (manual.dominant === "entry" && manual.manualEntryHalved)
      return "evaluate_local_preview";
    return "repeat_on_fresh_batch";
  }
  return {
    evidence: sheet.evidence,
    incident,
    cohorts,
    next: next(),
    writer: "hold",
  };
}
