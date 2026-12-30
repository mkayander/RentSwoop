import { readFileSync } from "node:fs";
// Numeric evidence only. No account IDs, source records or external requests.
const limits = {
  reads: 5000000,
  writes: 100000,
  requests: 100000,
  accountBytes: 5000000000,
  databaseBytes: 500000000,
  queries: 1000,
  external: 50,
  cpuMaxMs: 10,
};
const phases = ["steady", "peak", "recovery"] as const;
type Phase = Record<keyof typeof limits, number> & {
  cpuP95Ms: number;
  cpuP99Ms: number;
  samples: number;
};
type Invocation = {
  sequence: number;
  at: number;
  cpuMs: number;
  queries: number;
  external: number;
  reads: number;
  writes: number;
};
type Raw = Pick<
  Phase,
  "reads" | "writes" | "requests" | "accountBytes" | "databaseBytes"
> & {
  invocations: Invocation[];
};

function summarize(
  phase: Raw,
  measuredAt: number,
  now: number,
  seen: Set<number>,
) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (
    !Array.isArray(phase?.invocations) ||
    phase.invocations.length < 100 ||
    phase.invocations.length > limits.requests ||
    phase.invocations.length > phase.requests ||
    ["queries", "external", "cpuMaxMs", "cpuP95Ms", "cpuP99Ms", "samples"].some(
      (key) => Object.hasOwn(phase, key),
    )
  )
    return;
  const cpu: number[] = [];
  let queries = 0,
    external = 0,
    reads = 0,
    writes = 0;
  for (const row of phase.invocations) {
    if (
      !row ||
      !count(row.sequence) ||
      seen.has(row.sequence) ||
      !count(row.at) ||
      row.at > measuredAt ||
      now - row.at > 86400000 ||
      !Number.isFinite(row.cpuMs) ||
      row.cpuMs < 0 ||
      ![row.queries, row.external, row.reads, row.writes].every(count) ||
      (row.queries === 0 && (row.reads || row.writes))
    )
      return;
    seen.add(row.sequence);
    cpu.push(row.cpuMs);
    queries = Math.max(queries, row.queries);
    external = Math.max(external, row.external);
    reads += row.reads;
    writes += row.writes;
  }
  if (reads > phase.reads || writes > phase.writes || !queries || !reads)
    return;
  cpu.sort((a, b) => a - b);
  const rank = (percent: number) =>
    cpu[Math.ceil((cpu.length * percent) / 100) - 1];
  return {
    queries,
    external,
    cpuMaxMs: rank(100),
    cpuP95Ms: rank(95),
    cpuP99Ms: rank(99),
    samples: cpu.length,
    sampledReads: reads,
    sampledWrites: writes,
  };
}

export function capacity(input: unknown, now = Date.now()) {
  const report = input as Record<(typeof phases)[number], Phase> & {
    hosted: boolean;
    measuredAt: number;
    storageDays: number;
    payloadDays: number;
  };
  const reasons: string[] = [];
  if (
    !Number.isSafeInteger(now) ||
    report?.hosted !== true ||
    !Number.isSafeInteger(report.measuredAt) ||
    report.measuredAt > now ||
    now - report.measuredAt > 86400000
  )
    reasons.push("fresh hosted evidence");
  for (const key of ["storageDays", "payloadDays"] as const)
    if (!Number.isFinite(report?.[key]) || report[key] <= 30) reasons.push(key);
  const raw = phases.some((name) =>
    Object.hasOwn(report?.[name] ?? {}, "invocations"),
  );
  const seen = new Set<number>();
  const observations: Partial<
    Record<(typeof phases)[number], ReturnType<typeof summarize>>
  > = {};
  const utilization = phases.map((name) => {
    let phase = report?.[name];
    if (raw) {
      const summary = summarize(
        phase as unknown as Raw,
        report.measuredAt,
        now,
        seen,
      );
      if (!summary) reasons.push(name + ".invocations");
      else {
        observations[name] = summary;
        phase = { ...phase, ...summary };
      }
    }
    if (
      !Number.isSafeInteger(phase?.samples) ||
      phase.samples < 100 ||
      phase.accountBytes < phase.databaseBytes ||
      ![phase.cpuP95Ms, phase.cpuP99Ms].every(Number.isFinite) ||
      !(
        phase.cpuP95Ms > 0 &&
        phase.cpuP95Ms <= phase.cpuP99Ms &&
        phase.cpuP99Ms <= phase.cpuMaxMs
      )
    )
      reasons.push(name + ".samples");
    return Object.fromEntries(
      (Object.keys(limits) as (keyof typeof limits)[]).map((k) => {
        const value = phase?.[k];
        const valid =
          Number.isFinite(value) &&
          value >= 0 &&
          (k === "cpuMaxMs" || Number.isSafeInteger(value)) &&
          (![
            "databaseBytes",
            "accountBytes",
            "reads",
            "requests",
            "queries",
          ].includes(k) ||
            value > 0);
        const ratio = valid ? value / limits[k] : null;
        if (ratio === null || ratio >= 0.8) reasons.push(name + "." + k);
        return [k, ratio];
      }),
    );
  });
  return {
    ...(raw ? { observations } : {}),
    headroom: reasons.length === 0,
    reasons,
    steady: utilization[0],
    peak: utilization[1],
    recovery: utilization[2],
  };
}
if (import.meta.main) {
  try {
    const result = capacity(JSON.parse(readFileSync(0, "utf8")));
    console.log(JSON.stringify(result));
    if (!result.headroom) process.exitCode = 2;
  } catch {
    console.error("Hold. Missing capacity report.");
    process.exitCode = 2;
  }
}
