import { readFileSync } from "node:fs";
// Aggregate evidence only. No account IDs, source records or external requests.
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
export function capacity(input: unknown, now = Date.now()) {
  const report = input as Record<(typeof phases)[number], Phase> & {
    hosted: boolean;
    measuredAt: number;
    storageDays: number;
    payloadDays: number;
  };
  const reasons: string[] = [];
  if (
    report?.hosted !== true ||
    !Number.isSafeInteger(report.measuredAt) ||
    report.measuredAt > now ||
    now - report.measuredAt > 86400000
  )
    reasons.push("fresh hosted evidence");
  for (const key of ["storageDays", "payloadDays"] as const)
    if (!Number.isFinite(report?.[key]) || report[key] <= 30) reasons.push(key);
  const utilization = phases.map((name) => {
    const phase = report?.[name];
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
