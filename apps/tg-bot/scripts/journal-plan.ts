import { readFileSync } from "node:fs";
import {
  mailKey,
  ordered,
  planDecision,
  requireValid,
  type Decision,
  type Entry,
  type Facts,
} from "./rental-journal.ts";
import { planObservation } from "./rental-timeline.ts";

type Observation = { at: string; basis: Entry["Basis"] } & (
  { mail: Decision } | { listing: string; facts: Facts }
);
export function planJournal(input: {
  rows: Entry[];
  journalComplete: boolean;
  observations: Observation[];
}) {
  const rows = ordered(input.rows);
  requireValid(
    input.journalComplete === true &&
      rows.length === input.rows.length &&
      Array.isArray(input.observations) &&
      input.observations.length <= 500,
  );
  const inserts: Entry[] = [];
  const groups = new Map<string, Entry[]>();
  for (const r of rows) {
    const g = groups.get(r.Subject) ?? [];
    g.push(r);
    groups.set(r.Subject, g);
  }
  for (const o of input.observations.toSorted((a, b) =>
    a.at.localeCompare(b.at),
  )) {
    const Observed = o.at,
      Basis = o.basis;
    if ("mail" in o) {
      const Subject = mailKey(o.mail.provider, o.mail.received);
      const group = groups.get(Subject) ?? [];
      const batch = planDecision(group, {
        Event: "M/" + Subject + "/" + o.mail.position + "/" + Observed,
        Kind: "Mail",
        Subject,
        Observed,
        Basis,
        Detail: JSON.stringify(o.mail),
      });
      inserts.push(...batch);
      group.push(...batch);
      groups.set(Subject, group);
    } else {
      const Subject = o.listing;
      const group = groups.get(Subject) ?? [];
      const batch = planObservation(group, {
        Event: "H/" + Subject + "/" + Observed,
        Kind: "Home",
        Subject,
        Observed,
        Basis,
        Detail: JSON.stringify(o.facts),
      });
      inserts.push(...batch);
      group.push(...batch);
      groups.set(Subject, group);
    }
  }
  return inserts;
}
if (import.meta.main) {
  try {
    requireValid(process.argv.length === 2 && !process.stdin.isTTY);
    const raw = readFileSync(0, "utf8");
    requireValid(Buffer.byteLength(raw) <= 16 * 1024 * 1024);
    console.log(JSON.stringify(planJournal(JSON.parse(raw))));
  } catch {
    console.error("Invalid or incomplete private journal plan.");
    process.exitCode = 1;
  }
}
