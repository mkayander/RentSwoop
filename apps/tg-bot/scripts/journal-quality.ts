import { readFileSync } from "node:fs";
import { auditIntake, type IntakeAuditInput } from "./intake-audit.ts";
import {
  asEvent,
  listing,
  mailKey,
  ordered,
  requireValid,
  stamp,
  type Decision,
  type Entry,
} from "./rental-journal.ts";
import { timeline } from "./rental-timeline.ts";

type Receipt = Omit<IntakeAuditInput["observed"][number], "key">;
type Window = {
  rows: Entry[];
  inventory: string[];
  observed: Receipt[];
  start: string;
  now: string;
  mailComplete: boolean;
  inventoryComplete: boolean;
  journalComplete: boolean;
};
function totals() {
  return {
    messages: 0,
    expected: 0 as number | null,
    decisions: 0,
    reviewed: 0,
    imported: 0,
    confirmedImports: 0,
    duplicates: 0,
    excluded: 0,
    unresolvedCards: 0,
    rejections: { policy: 0, seasonal: 0, suspect: 0 },
    units: new Set<string>(),
  };
}
function summarize(t: ReturnType<typeof totals>) {
  return {
    ...t,
    units: t.units.size,
    missingCards: t.expected === null ? null : t.expected - t.decisions,
  };
}

export function quality(w: Window) {
  const start = stamp(w.start),
    now = stamp(w.now);
  requireValid(
    start < now &&
      Array.isArray(w.observed) &&
      Array.isArray(w.inventory) &&
      w.inventory.every(listing),
  );
  const rows = ordered(w.rows);
  // Multiple physical rows with the same event need manual reconciliation.
  const fullyRead =
    w.journalComplete === true &&
    rows.length === w.rows.length &&
    w.mailComplete === true &&
    w.inventoryComplete === true;
  const index = new Map<string, number>();
  for (const id of w.inventory) index.set(id, (index.get(id) ?? 0) + 1);
  const sources = new Map<string, ReturnType<typeof totals>>();
  const total = totals();
  const observed = w.observed.map((r) => {
    requireValid(stamp(r.received) >= start && stamp(r.received) <= now);
    const t = sources.get(r.provider) ?? totals();
    sources.set(r.provider, t);
    for (const scope of [t, total]) {
      scope.messages++;
      scope.expected =
        r.expectedCards === undefined || scope.expected === null
          ? null
          : scope.expected + r.expectedCards;
    }
    return { ...r, key: mailKey(r.provider, r.received) };
  });
  const keys = new Set(observed.map((m) => m.key));
  requireValid(keys.size === observed.length);
  const included = rows.filter((r) => stamp(r.Observed) <= now);
  const unmatchedReceipts = new Set(
    included
      .filter(
        (r) =>
          r.Kind === "Mail" &&
          stamp(JSON.parse(r.Detail).received) >= start &&
          !keys.has(r.Subject),
      )
      .map((r) => r.Subject),
  ).size;
  const complete = fullyRead && unmatchedReceipts === 0;
  const attempts = included.filter(
    (r) => r.Kind === "Mail" && keys.has(r.Subject),
  );
  const events = attempts.map(asEvent);
  const audit = auditIntake({
    now: w.now,
    observed,
    ledger: {
      version: 1,
      mailComplete: complete,
      inventoryComplete: w.inventoryComplete === true,
      inventory: w.inventory.filter((id) => !id.includes(".")),
      events,
    },
  });
  const latest = new Map<string, Entry>();
  const aliases = new Map<string, string>();
  for (const row of attempts) {
    const d: Decision = JSON.parse(row.Detail);
    latest.set(row.Subject + "/" + d.position, row);
    if (d.unit && d.id) {
      const id = d.provider + ":" + d.id;
      requireValid(!aliases.has(id) || aliases.get(id) === d.unit);
      aliases.set(id, d.unit);
    }
  }
  const { homes, events: history } = timeline(included);
  for (const [id, h] of homes)
    if (h.facts.unit) {
      requireValid(!aliases.has(id) || aliases.get(id) === h.facts.unit);
      aliases.set(id, h.facts.unit);
    }
  for (const root of aliases.values())
    requireValid(!aliases.has(root) || aliases.get(root) === root);
  const retained = new Set<string>();
  for (const row of latest.values()) {
    const d: Decision = JSON.parse(row.Detail);
    const id = d.id ? d.provider + ":" + d.id : undefined;
    const unit = id ? (aliases.get(id) ?? id) : undefined;
    const found = id && unit && index.get(id) === 1 && index.get(unit) === 1;
    for (const scope of [total, sources.get(d.provider)!]) {
      scope.decisions++;
      if (row.Basis === "Review") scope.reviewed++;
      if (unit) scope.units.add(unit);
      if (d.outcome === "rejected") {
        scope.excluded++;
        scope.rejections[d.reason as keyof typeof scope.rejections]++;
      } else if (d.outcome === "duplicate" || d.outcome === "imported") {
        if (d.outcome === "duplicate") scope.duplicates++;
        else {
          scope.imported++;
          if (complete && found && row.Basis === "Live")
            scope.confirmedImports++;
        }
        if (found) retained.add(unit);
        else scope.unresolvedCards++;
      } else scope.unresolvedCards++;
    }
  }
  const changes = history.filter(
    (e) => stamp(e.at) >= start && e.kind !== "baseline",
  );
  const discovered = new Set(
    history
      .filter(
        (e) =>
          e.kind === "baseline" &&
          e.basis === "Live" &&
          stamp(e.at) >= start &&
          e.changes.some((c) => c.field === "channel" && c.after === "search"),
      )
      .map((e) => aliases.get(e.listing) ?? e.unit),
  );
  const mailHomes = retained.size;
  for (const id of discovered) if (index.get(id) === 1) retained.add(id);
  const fresh = (at?: string) => !!at && now - stamp(at) < 86400000;
  const fit = { yes: 0, no: 0, unknown: 0 };
  for (const unit of retained) {
    const h = homes.get(unit),
      f = h?.facts;
    if (!h || !f || !fresh(h.fitAt)) fit.unknown++;
    else if (f.fit === "no") fit.no++;
    else if (
      f.fit === "yes" &&
      fresh(h.publishedAt) &&
      f.check === "Verified" &&
      f.publication === "active" &&
      f.pets !== "No" &&
      f.lease === "residential" &&
      f.garage !== "Conflict"
    )
      fit.yes++;
    else fit.unknown++;
  }
  const assessed = fit.yes + fit.no;
  const resolved =
    complete &&
    audit.summary.unresolved === 0 &&
    audit.summary.inFlight === 0 &&
    !total.unresolvedCards;
  return {
    start: w.start,
    end: w.now,
    coverage: audit.summary,
    unmatchedReceipts,
    totals: summarize(total),
    byProvider: Object.fromEntries(
      [...sources].map(([p, t]) => [p, summarize(t)]),
    ),
    searchDiscoveries: complete ? discovered.size : null,
    mailHomes: complete ? mailHomes : null,
    retained: complete ? retained.size : null,
    suitability: complete
      ? {
          ...fit,
          assessed,
          share: resolved && assessed ? fit.yes / assessed : null,
        }
      : null,
    history:
      w.journalComplete === true && rows.length === w.rows.length
        ? {
            changes: changes.length,
            reviewed: changes.filter((e) => e.basis === "Review").length,
            withdrawn: changes.filter((e) => e.kind === "withdrawn").length,
            relisted: changes.filter((e) => e.kind === "relisted").length,
          }
        : null,
  };
}
if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    requireValid(!process.stdin.isTTY);
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 16 * 1024 * 1024);
    const data: Window = JSON.parse(raw);
    if (!args.length) {
      const summary = quality(data);
      console.log(JSON.stringify(summary));
      if (
        summary.coverage.status !== "complete" ||
        summary.coverage.unresolved ||
        summary.totals.unresolvedCards
      )
        process.exitCode = 2;
    } else {
      requireValid(
        args.length === 2 &&
          args[0] === "--timeline" &&
          listing(args[1]) &&
          data.journalComplete === true,
      );
      const events = timeline(data.rows).events.filter(
        (e) => e.unit === args[1] || e.listing === args[1],
      );
      console.log(JSON.stringify(events));
    }
  } catch {
    console.error("Invalid private journal window or timeline request.");
    process.exitCode = 1;
  }
}
