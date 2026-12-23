const portals = ["idealista", "fotocasa", "habitaclia", "yaencontre"] as const;
type Portal = (typeof portals)[number];
export type WindowOptions = {
  end: string;
  days?: number;
  coverage: Partial<Record<Portal, "complete" | "partial" | "unknown">>;
  // Keys of messages whose arrival time is unavailable. Never use processing time as discovery.
  undated?: Partial<Record<Portal, string[]>>;
};
export type Observation = {
  eligible?: boolean;
  lease?: "seasonal" | "residential";
  pets?: "yes" | "no";
};
type Mention = Observation & {
  provider: Portal;
  unit: string;
  received: number;
};
type Input = {
  key: string;
  provider: string;
  received: string;
  cards: (Observation & { unit?: string; id?: string; outcome: string })[];
};
export function comparePortals(
  options: WindowOptions,
  events: Input[],
  complete: boolean,
) {
  const end = Date.parse(options.end),
    days = options.days ?? 14;
  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 90 ||
    new Date(end).toISOString() !== options.end ||
    !options.coverage
  )
    throw Error("Invalid window");
  const start = end - days * 86400000;
  const report = portals.map((provider) => {
    const coverage = options.coverage[provider] ?? "unknown",
      keys = options.undated?.[provider] ?? [];
    if (
      !["complete", "partial", "unknown"].includes(coverage) ||
      !Array.isArray(keys) ||
      keys.some(
        (k) =>
          typeof k !== "string" ||
          !/^[\w-]{1,64}$/.test(k) ||
          events.some((e) => e.key === k),
      )
    )
      throw Error("Invalid coverage");
    return {
      provider,
      coverage,
      undated: new Set(keys).size,
      messages: 0,
      mentions: 0,
      listings: 0,
      uncertain: 0,
      homes: 0,
      shared: 0,
      first: 0,
      ties: 0,
      eligible: 0,
      enriched: 0,
      leaseConflicts: 0,
      petConflicts: 0,
    };
  });
  const history = new Map<string, Mention[]>();
  for (const row of report) {
    const listings = new Set<string>();
    for (const e of events) {
      const received = Date.parse(e.received);
      if (e.provider !== row.provider || received >= end) continue;
      if (received >= start) row.messages++;
      for (const c of e.cards) {
        if (
          (c.eligible !== undefined && typeof c.eligible !== "boolean") ||
          (c.lease !== undefined &&
            !["seasonal", "residential"].includes(c.lease)) ||
          (c.pets !== undefined && !["yes", "no"].includes(c.pets))
        )
          throw Error("Invalid observation");
        if (received >= start) {
          row.mentions++;
          if (c.id) listings.add(c.id);
        }
        if (
          !c.unit ||
          !c.id ||
          c.outcome === "ambiguous" ||
          c.outcome === "unmatched"
        ) {
          if (received >= start) row.uncertain++;
          continue;
        }
        const items = history.get(c.unit) ?? [];
        items.push({ ...c, provider: row.provider, unit: c.unit, received });
        history.set(c.unit, items);
      }
    }
    row.listings = listings.size;
  }
  let homes = 0;
  for (const items of history.values()) {
    items.sort((a, b) => a.received - b.received);
    const current = items.filter((m) => m.received >= start);
    if (!current.length) continue;
    homes++;
    const earliest = items[0].received;
    const leaders = new Set(
      items.filter((x) => x.received === earliest).map((x) => x.provider),
    );
    const fields = ["pets", "lease"] as const;
    const enriched = new Set<Portal>();
    const seen = new Map<string, number>();
    for (const m of items) {
      for (const f of fields) {
        if (!m[f]) continue;
        const token = f + ":" + m[f];
        if (!seen.has(token)) seen.set(token, m.received);
        if (
          m.received >= start &&
          m.received > earliest &&
          seen.get(token) === m.received
        )
          enriched.add(m.provider);
      }
    }
    for (const row of report) {
      const own = current.filter((m) => m.provider === row.provider);
      if (!own.length) continue;
      row.homes++;
      if (items.some((m) => m.provider !== row.provider)) row.shared++;
      if (earliest >= start && leaders.has(row.provider)) {
        if (leaders.size > 1) row.ties++;
        else row.first++;
      }
      if (own.some((m) => m.eligible)) row.eligible++;
      if (enriched.has(row.provider)) row.enriched++;
      if (seen.has("pets:yes") && seen.has("pets:no")) row.petConflicts++;
      if (seen.has("lease:seasonal") && seen.has("lease:residential"))
        row.leaseConflicts++;
    }
  }
  return {
    days,
    complete:
      complete &&
      report.every(
        (r) => r.coverage === "complete" && !r.undated && !r.uncertain,
      ),
    homes,
    portals: report,
  };
}
