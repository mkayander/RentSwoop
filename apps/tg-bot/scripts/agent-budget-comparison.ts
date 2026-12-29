import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { budget, settle } from "./agent-budget.ts";
import type { AgentCandidate } from "./assistant.ts";

const hour = 3600000,
  start = Date.UTC(2026, 1, 1);
type Policy = { minutes: number; daily: number; batch: number };
type Pass = {
  at: number;
  rows: AgentCandidate[];
  outage?: boolean;
  uncertain?: boolean;
};
const home = (n: number, expiry = 24): AgentCandidate => ({
  page: String(n),
  listing: "demo:" + n,
  deadline: start + expiry * hour,
  brief: "terms",
  basis: { rent: 1200 },
});
const a = home(1),
  b = home(2),
  short = home(3, 3);
const scenarios = {
  duplicate: [{ at: 0, rows: [a, a, b, b] }],
  unchanged: [
    { at: 0, rows: [a, b] },
    { at: 6, rows: [a, b] },
  ],
  changed: [
    { at: 0, rows: [a] },
    { at: 6, rows: [{ ...a, basis: { rent: 1275 } }] },
  ],
  relisted: [
    { at: 0, rows: [a] },
    { at: 6, rows: [{ ...a, page: "new" }] },
  ],
  outage: [
    { at: 0, rows: [short, b], outage: true },
    { at: 6, rows: [short, b] },
  ],
  uncertain: [
    { at: 0, rows: [a], uncertain: true },
    { at: 6, rows: [a] },
  ],
  expiry: [
    { at: 0, rows: [a, b, home(4), short] },
    { at: 6, rows: [short] },
  ],
  reset: [
    { at: 23, rows: [a, b, home(4), home(5, 48)] },
    { at: 30, rows: [home(5, 48)] },
  ],
};
function run(passes: Pass[], policy?: Policy) {
  const db = new DatabaseSync(":memory:");
  const eligible = new Map<string, number>(),
    covered = new Set<string>();
  let calls = 0,
    interventions = 0,
    inputs = 0;
  // An ambiguous simulated outcome requires one manual readback before
  // another pass. A successful readback settles the original reservation.
  let ticket: string | undefined;
  try {
    for (const pass of passes) {
      const now = start + pass.at * hour;
      if (ticket) {
        interventions++;
        if (policy) settle(db, ticket, "done");
        ticket = undefined;
      }
      const current = pass.rows.filter((r) => r.deadline > now);
      inputs += current.length;
      for (const r of current) eligible.set(JSON.stringify(r), r.deadline);
      const jobs = policy
        ? budget(
            db,
            pass.rows,
            { ...policy, available: !pass.outage },
            now,
            true,
          ).jobs
        : pass.outage
          ? []
          : current.map((r) => ({ ...r, ticket: undefined }));
      for (const job of jobs) {
        const home = current.find(
          (r) => r.page === job.page && r.listing === job.listing,
        )!;
        calls++;
        covered.add(JSON.stringify(home));
        if (pass.uncertain) ticket = job.ticket ?? "synthetic";
        else if (job.ticket) settle(db, job.ticket, "done");
      }
    }
    const missed = [...eligible].filter(
      ([key, deadline]) => deadline <= start + 48 * hour && !covered.has(key),
    ).length;
    return {
      inputs,
      opportunities: eligible.size,
      simulatedReviews: calls,
      manualReadbacks: interventions,
      missedByDeadline: missed,
    };
  } finally {
    db.close();
  }
}
export function compare(policy: Policy) {
  return {
    synthetic: true,
    policy,
    modelCalls: 0,
    hostingRequests: 0,
    providerCost: null,
    tokens: null,
    scenarios: Object.fromEntries(
      Object.entries(scenarios).map(([name, passes]) => [
        name,
        { perInput: run(passes), budgeted: run(passes, policy) },
      ]),
    ),
  };
}
if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        minutes: { type: "string" },
        batch: { type: "string" },
        daily: { type: "string" },
      },
    });
    console.log(
      JSON.stringify(
        compare({
          minutes: Number(values.minutes ?? 360),
          batch: Number(values.batch ?? 3),
          daily: Number(values.daily ?? 6),
        }),
        null,
        2,
      ),
    );
  } catch {
    console.error("Invalid synthetic budget settings.");
    process.exitCode = 1;
  }
}
