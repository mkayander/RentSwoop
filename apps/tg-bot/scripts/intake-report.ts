import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  comparePortals,
  type WindowOptions,
  type Observation,
} from "./portals.ts";

const reasons = {
  unmatched: ["parse", "identity"],
  rejected: ["seasonal", "suspect", "policy"],
  duplicate: ["repeat", "cross_post"],
  deferred: ["incomplete", "allowance", "review"],
  imported: ["read_back"],
  ambiguous: ["lost_response", "conflict"],
  unknown: ["missing_history"],
};
type Outcome = keyof typeof reasons;
type Card = Observation & {
  position: number;
  id?: string;
  unit?: string;
  outcome: Outcome;
  reason: string;
};
type Event = {
  key: string;
  provider: string;
  received: string;
  processed: string;
  labeled: boolean;
  expectedCards?: number;
  cards: Card[];
};
export type Ledger = {
  version: 1;
  comparison?: WindowOptions;
  mailComplete: boolean;
  inventoryComplete: boolean;
  inventory: string[];
  events: Event[];
};
function check(value: unknown): asserts value {
  if (!value) throw Error("Invalid intake ledger");
}
function time(value: string) {
  const ms = Date.parse(value);
  check(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}
function token(value: string) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function coverageCounts() {
  const unresolvedOutcomes: Partial<Record<Outcome, number>> = {};
  return {
    complete: 0,
    incomplete: 0,
    unknown: 0,
    missingDecisions: 0,
    unresolved: 0,
    unresolvedOutcomes,
  };
}
function providerCounts() {
  return { labeled: coverageCounts(), unlabeled: coverageCounts() };
}

export function reconcileIntake(data: Ledger) {
  check(
    data.version === 1 &&
      typeof data.mailComplete === "boolean" &&
      typeof data.inventoryComplete === "boolean" &&
      Array.isArray(data.inventory) &&
      data.inventory.length <= 2000 &&
      Array.isArray(data.events) &&
      data.events.length <= 1000,
  );
  const inventory = new Map<string, number>();
  for (const id of data.inventory) {
    check(
      typeof id === "string" && /^[a-z][a-z0-9_-]{0,24}:[\w-]{1,64}$/.test(id),
    );
    inventory.set(id, (inventory.get(id) ?? 0) + 1);
  }
  const arrival = new Map<string, Event>();
  const messages = new Map<string, Event>(),
    latest = new Map<string, Map<number, Card>>();
  const units = new Map<string, { received: number; confirmed?: number }>();
  const aliases = new Map<string, string>();
  let late = 0,
    retries = 0;
  for (const e of data.events) {
    check(
      token(e.key) &&
        typeof e.provider === "string" &&
        /^[a-z][a-z0-9_-]{0,24}$/.test(e.provider) &&
        typeof e.labeled === "boolean" &&
        Array.isArray(e.cards) &&
        e.cards.length <= 100,
    );
    const received = time(e.received),
      processed = time(e.processed);
    check(processed >= received);
    const first = arrival.get(e.key);
    if (!first || processed < time(first.processed)) arrival.set(e.key, e);
    const prior = messages.get(e.key);
    if (prior)
      check(prior.provider === e.provider && prior.received === e.received);
    if (e.expectedCards !== undefined)
      check(
        Number.isSafeInteger(e.expectedCards) &&
          e.expectedCards >= 0 &&
          e.expectedCards <= 100 &&
          (prior?.expectedCards === undefined ||
            prior.expectedCards === e.expectedCards),
      );
    messages.set(e.key, {
      ...(!prior || processed >= time(prior.processed) ? e : prior),
      expectedCards: e.expectedCards ?? prior?.expectedCards,
    });
    const positions = new Set<number>();
    for (const c of e.cards) {
      check(
        Number.isSafeInteger(c.position) &&
          c.position >= 0 &&
          c.position < 100 &&
          !positions.has(c.position) &&
          typeof c.outcome === "string" &&
          Object.hasOwn(reasons, c.outcome) &&
          reasons[c.outcome].includes(c.reason),
      );
      positions.add(c.position);
      check(
        (c.id === undefined || token(c.id)) &&
          (c.unit === undefined || token(c.unit)) &&
          (c.outcome !== "imported" || !!c.id),
      );
      if (c.id && c.unit) {
        const id = e.provider + ":" + c.id;
        check(!aliases.has(id) || aliases.get(id) === c.unit);
        aliases.set(id, c.unit);
      }
    }
  }
  const outcomes: Partial<Record<Outcome, number>> = {};
  const unresolved = new Map<string, number>();
  let missing = 0,
    conflicts = 0,
    unknown = 0;
  for (const e of data.events.toSorted(
    (a, b) => time(a.processed) - time(b.processed),
  )) {
    const received = time(e.received),
      processed = time(e.processed);
    // Any attempt can supply the message total, even in an unordered replay.
    check(
      e.cards.length > 0 || messages.get(e.key)?.expectedCards !== undefined,
    );
    const cards = latest.get(e.key) ?? new Map<number, Card>();
    latest.set(e.key, cards);
    for (const c of e.cards) {
      const prior = cards.get(c.position);
      if (prior) {
        check(!prior.id || prior.id === c.id);
        retries++;
      }
      if (!c.id) {
        cards.set(c.position, c);
        continue;
      }
      const id = e.provider + ":" + c.id;
      const confirmed = aliases.get(id);
      cards.set(c.position, confirmed ? { ...c, unit: confirmed } : c);
      const alias = confirmed ?? id;
      const unit = units.get(alias) ?? { received };
      unit.received = Math.min(unit.received, received);
      if (c.outcome === "imported") unit.confirmed ??= processed;
      units.set(alias, unit);
    }
  }
  const ready = new Set<string>();
  const coverage = coverageCounts();
  const byProvider = new Map<string, ReturnType<typeof providerCounts>>();
  let mentions = 0;
  for (const { key, provider, labeled, expectedCards } of messages.values()) {
    const cards = latest.get(key)!;
    mentions += cards.size;
    // Without a total, the last observed position proves only a lower bound.
    const observed = Math.max(-1, ...cards.keys()) + 1;
    check(expectedCards === undefined || observed <= expectedCards);
    const gaps = (expectedCards ?? observed) - cards.size;
    const status = gaps
      ? "incomplete"
      : expectedCards === undefined
        ? "unknown"
        : "complete";
    // A label or an empty digest never proves that processing succeeded.
    // The importer includes verified alternative IDs in the inventory index.
    if (
      data.mailComplete &&
      data.inventoryComplete &&
      status === "complete" &&
      cards.size > 0 &&
      [...cards.values()].every((card) => {
        const count = card.id
          ? (inventory.get(provider + ":" + card.id) ?? 0)
          : 0;
        if (card.outcome === "rejected") return count <= 1;
        return (
          (card.outcome === "imported" || card.outcome === "duplicate") &&
          count === 1
        );
      })
    )
      ready.add(key);
    const groups = byProvider.get(provider) ?? providerCounts();
    byProvider.set(provider, groups);
    const group = labeled ? groups.labeled : groups.unlabeled;
    const totals = [coverage, group];
    for (const total of totals) {
      total[status]++;
      total.missingDecisions += gaps;
    }
    for (const c of cards.values()) {
      outcomes[c.outcome] = (outcomes[c.outcome] ?? 0) + 1;
      const count = c.id ? (inventory.get(provider + ":" + c.id) ?? 0) : 0;
      if (c.id && count === 0) {
        if (data.inventoryComplete) missing++;
        else unknown++;
      }
      if (count > 1) conflicts++;
      if (
        ["unmatched", "unknown", "deferred", "ambiguous"].includes(c.outcome) ||
        count > 1 ||
        (c.outcome === "imported" && count !== 1)
      ) {
        unresolved.set(provider, (unresolved.get(provider) ?? 0) + 1);
        for (const total of totals) {
          total.unresolved++;
          const { unresolvedOutcomes } = total;
          unresolvedOutcomes[c.outcome] =
            (unresolvedOutcomes[c.outcome] ?? 0) + 1;
        }
      }
    }
  }
  let high = -Infinity,
    labeled = 0;
  for (const m of [...arrival.values()].toSorted(
    (a, b) => time(a.processed) - time(b.processed),
  )) {
    if (messages.get(m.key)?.labeled) labeled++;
    if (time(m.received) < high) late++;
    high = Math.max(high, time(m.received));
  }
  const times = [...units.values()]
    .flatMap((u) =>
      u.confirmed === undefined ? [] : [u.confirmed - u.received],
    )
    .sort((a, b) => a - b);
  const n = times.length;
  const status = coverage.incomplete
    ? "incomplete"
    : coverage.unknown || !messages.size
      ? "unknown"
      : "complete";
  const report = {
    archiveEligible: ready.size,
    ...(data.comparison
      ? {
          comparison: comparePortals(
            data.comparison,
            [...messages.values()].map((e) => ({
              ...e,
              cards: [...latest.get(e.key)!.values()],
            })),
            data.mailComplete &&
              data.inventoryComplete &&
              status === "complete",
          ),
        }
      : {}),
    mailComplete: data.mailComplete,
    inventoryComplete: data.inventoryComplete,
    messages: messages.size,
    labeled,
    unlabeled: messages.size - labeled,
    late,
    mentions,
    cardCoverage: {
      status,
      ...coverage,
      byProvider: Object.fromEntries(byProvider),
    },
    retries,
    unique: units.size,
    outcomes,
    unresolved: Object.fromEntries(unresolved),
    missing,
    unknown,
    conflicts,
    lagMs: {
      sample: n,
      median: n
        ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2
        : null,
      p95: n ? times[Math.ceil(n * 0.95) - 1] : null,
    },
  };
  return { report, ready };
}

// The public report never includes message keys or card identifiers.
export function intakeReport(data: Ledger) {
  return reconcileIntake(data).report;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const file = process.argv[2],
      info = statSync(file);
    check(process.argv.length === 3 && info.isFile() && info.size <= 1048576);
    console.log(
      JSON.stringify(intakeReport(JSON.parse(readFileSync(file, "utf8")))),
    );
  } catch {
    console.error(
      "Check the redacted intake ledger against docs/product/intake-decisions.md.",
    );
    process.exitCode = 1;
  }
}
