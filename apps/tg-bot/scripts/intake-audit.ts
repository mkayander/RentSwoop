import { reconcileIntake, type Ledger } from "./intake-report.ts";

type Receipt = {
  key: string;
  provider: string;
  received: string;
  expectedCards?: number;
  labeled?: boolean;
};
const reasons = [
  "missing_event",
  "identity_mismatch",
  "unknown_count",
  "incomplete_cards",
  "unresolved_card",
  "inventory_mismatch",
  "incomplete_scan",
] as const;
type Reason = (typeof reasons)[number];
type Alert = { key: string; reason: Reason };

export type IntakeAuditInput = {
  now: string;
  observed: readonly Receipt[];
  ledger: Ledger;
  graceMinutes?: number;
  previous?: readonly Alert[];
};

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid intake audit");
}
function time(value: string) {
  const ms = Date.parse(value);
  check(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}
function token(value: string) {
  return typeof value === "string" && /^[\w-]{1,64}$/.test(value);
}

type Event = Ledger["events"][number];

// The observation comes from the mailbox, independently of the importer's
// event stream. A digest that omitted its final cards can look complete there.
function gap(
  mail: Receipt,
  attempts: Event[],
  ready: boolean,
): Reason | undefined {
  if (!attempts.length) return "missing_event";
  const first = attempts[0];
  if (first.received !== mail.received || first.provider !== mail.provider)
    return "identity_mismatch";
  const total = attempts.find(
    (a) => a.expectedCards !== undefined,
  )?.expectedCards;
  if (!total || !mail.expectedCards) return "unknown_count";
  if (total !== mail.expectedCards) return "incomplete_cards";
  if (ready) return;
  const cards = new Map<number, Event["cards"][number]>();
  for (const attempt of attempts)
    for (const card of attempt.cards) cards.set(card.position, card);
  if (cards.size !== total) return "incomplete_cards";
  return [...cards.values()].some(
    (c) => !["imported", "duplicate", "rejected"].includes(c.outcome),
  )
    ? "unresolved_card"
    : "inventory_mismatch";
}

/** Audit one complete overlap window. Return only aggregate counts publicly.
 * Pass private state back on the next run to suppress ongoing incidents. */
export function auditIntake({
  now,
  observed,
  ledger,
  graceMinutes = 30,
  previous = [],
}: IntakeAuditInput) {
  const end = time(now);
  check(
    Number.isInteger(graceMinutes) && graceMinutes >= 0 && graceMinutes <= 1440,
  );
  check(Array.isArray(observed) && observed.length <= 1000);
  check(Array.isArray(previous) && previous.length <= 1001);
  const old = new Map<string, Reason>();
  for (const a of previous) {
    check(reasons.includes(a.reason) && !old.has(a.key));
    check(a.reason === "incomplete_scan" ? a.key === "!scan" : token(a.key));
    old.set(a.key, a.reason);
  }
  const seen = new Map<string, Receipt>();
  for (const m of observed) {
    check(
      token(m.key) &&
        typeof m.provider === "string" &&
        /^[a-z][a-z0-9_-]{0,24}$/.test(m.provider),
    );
    check(
      time(m.received) <= end &&
        (m.labeled === undefined || typeof m.labeled === "boolean"),
    );
    check(
      m.expectedCards === undefined ||
        (Number.isInteger(m.expectedCards) &&
          m.expectedCards >= 0 &&
          m.expectedCards <= 100),
    );
    const prior = seen.get(m.key);
    check(
      !prior ||
        (prior.provider === m.provider &&
          prior.received === m.received &&
          prior.expectedCards === m.expectedCards),
    );
    seen.set(m.key, m);
  }
  const { ready } = reconcileIntake(ledger);
  const attempts = new Map<string, Event[]>();
  for (const e of ledger.events.toSorted((a, b) =>
    a.processed.localeCompare(b.processed),
  )) {
    check(time(e.processed) <= end);
    const group = attempts.get(e.key) ?? [];
    group.push(e);
    attempts.set(e.key, group);
  }
  const complete = ledger.mailComplete && ledger.inventoryComplete;
  const state: Alert[] = [];
  const byReason: Partial<Record<Reason, number>> = {};
  let inFlight = 0,
    completed = 0,
    newAlerts = 0;
  function alert(key: string, reason: Reason) {
    state.push({ key, reason });
    byReason[reason] = (byReason[reason] ?? 0) + 1;
    if (old.get(key) !== reason) newAlerts++;
  }
  if (!complete) {
    // A partition cannot establish either resolution or a missed message.
    for (const [key, reason] of old)
      if (reason !== "incomplete_scan") state.push({ key, reason });
    alert("!scan", "incomplete_scan");
  } else {
    for (const mail of seen.values()) {
      const reason = gap(
        mail,
        attempts.get(mail.key) ?? [],
        ready.has(mail.key),
      );
      if (!reason) completed++;
      else if (end - time(mail.received) < graceMinutes * 60000) inFlight++;
      else alert(mail.key, reason);
    }
  }
  return {
    summary: {
      status: complete ? "complete" : "incomplete",
      observed: seen.size,
      inFlight: complete ? inFlight : null,
      completed: complete ? completed : null,
      unresolved: complete ? state.length : null,
      newAlerts,
      byReason,
    },
    state,
  };
}

async function input() {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= 1048576);
    parts.push(chunk);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)),
  );
}

if (import.meta.main) {
  try {
    const privateOutput =
      process.argv.length === 3 && process.argv[2] === "--private";
    check(!process.stdin.isTTY && (process.argv.length === 2 || privateOutput));
    const result = auditIntake(await input());
    console.log(JSON.stringify(privateOutput ? result : result.summary));
  } catch {
    console.error(
      "Supply a valid redacted intake audit on stdin (up to 1 MiB).",
    );
    process.exitCode = 1;
  }
}
