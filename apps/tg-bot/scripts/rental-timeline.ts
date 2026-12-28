import {
  ordered,
  parseRow,
  requireValid,
  type Entry,
  type Facts,
} from "./rental-journal.ts";

type Field = keyof Facts;
type Difference = { field: Field; before: Facts[Field]; after: Facts[Field] };
type Home = {
  facts: Facts;
  last: string;
  publishedAt?: string;
  fitAt?: string;
};
type Change = {
  listing: string;
  unit: string;
  at: string;
  basis: Entry["Basis"];
  kind: "baseline" | "changed" | "withdrawn" | "relisted";
  changes: Difference[];
};

export function timeline(input: Entry[]) {
  const rows = ordered(input).filter((r) => r.Kind === "Home");
  const aliases = new Map<string, string>();
  for (const r of rows) {
    const d: Facts = JSON.parse(r.Detail);
    if (d.unit) {
      requireValid(
        !aliases.has(r.Subject) || aliases.get(r.Subject) === d.unit,
      );
      aliases.set(r.Subject, d.unit);
    }
  }
  for (const root of aliases.values())
    requireValid(!aliases.has(root) || aliases.get(root) === root);
  const homes = new Map<string, Home>();
  const events: Change[] = [];
  const lastPublication = new Map<string, { state: string; at: string }>();
  for (const r of rows) {
    const d: Facts = JSON.parse(r.Detail);
    const unit = aliases.get(r.Subject) ?? r.Subject;
    const previous = homes.get(r.Subject);
    const facts = { ...previous?.facts };
    const changes: Difference[] = [];
    for (const field of Object.keys(d).sort() as Field[]) {
      const value = d[field];
      // A partial page or a null cost cannot erase supported evidence.
      if (
        value == null ||
        value === "Unknown" ||
        value === "unknown" ||
        value === "Ask"
      )
        continue;
      if (value !== facts[field]) {
        changes.push({ field, before: facts[field] ?? null, after: value });
        Object.assign(facts, { [field]: value });
      }
    }
    const last = lastPublication.get(unit);
    const relisted =
      d.publication === "active" &&
      last?.state === "removed" &&
      last.at < r.Observed;
    if (d.publication === "active" || d.publication === "removed") {
      lastPublication.set(unit, { state: d.publication, at: r.Observed });
    }
    const usable = r.Basis === "Live";
    const publicationTime =
      d.publication === "active" && usable ? r.Observed : previous?.publishedAt;
    // A later failure or changed terms invalidates an earlier positive fit.
    const invalidated = changes.some(
      (c) => c.field !== "unit" && c.field !== "fit",
    );
    homes.set(r.Subject, {
      facts,
      last: r.Observed,
      publishedAt:
        d.publication === "removed" ||
        (d.check !== undefined && d.check !== "Verified")
          ? undefined
          : publicationTime,
      fitAt:
        usable && d.fit && d.fit !== "unknown"
          ? r.Observed
          : invalidated || d.fit
            ? undefined
            : previous?.fitAt,
    });
    if (previous && !changes.length && !relisted) continue;
    const kind = relisted
      ? "relisted"
      : !previous
        ? "baseline"
        : d.publication === "removed" &&
            changes.some((c) => c.field === "publication")
          ? "withdrawn"
          : "changed";
    events.push({
      listing: r.Subject,
      unit,
      at: r.Observed,
      basis: r.Basis,
      kind,
      changes,
    });
  }
  return { homes, events };
}

export function planObservation(rows: Entry[], raw: Entry) {
  const row = parseRow(raw);
  requireValid(row.Kind === "Home");
  const prior = timeline(rows).homes.get(row.Subject);
  const all = timeline([...rows, row]);
  if (!prior) return [row];
  if (rows.some((r) => r.Event === row.Event)) return [];
  requireValid(row.Observed > prior.last && row.Basis !== "Baseline");
  const d: Facts = JSON.parse(row.Detail);
  // Keep one supporting verification per UTC day. It refreshes freshness
  // without adding a material change to the user's timeline.
  const refresh =
    row.Basis === "Live" &&
    ((d.publication === "active" &&
      prior.publishedAt?.slice(0, 10) !== row.Observed.slice(0, 10)) ||
      (d.fit &&
        d.fit !== "unknown" &&
        prior.fitAt?.slice(0, 10) !== row.Observed.slice(0, 10)));
  return refresh ||
    all.events.some((e) => e.listing === row.Subject && e.at === row.Observed)
    ? [row]
    : [];
}
