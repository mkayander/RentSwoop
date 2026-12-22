// In-memory rehearsal only. No Notion client, credentials, timers or delivery.
export type Candidate = { providerId: string; url: string; rent: number };
export type RecordView = Candidate & {
  page: string;
  firstSeen: string;
  note: string;
};
type Failure = "allowance" | "throttle" | "timeout" | "permission" | "schema";
type Gap =
  Failure | "cursor" | "cap" | "source" | "stale" | "identity" | "unknown";

export class ReadFailure extends Error {
  reason: Failure;
  retryAt?: number;
  constructor(reason: Failure, retryAt?: number) {
    super(reason);
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

export type Simulation = {
  source: string;
  now(): number;
  checkSchema(): void;
  list(cursor?: string): { rows: RecordView[]; more: boolean; next?: string };
  get(page: string): RecordView | undefined;
  // Models an atomic comparison with the expected record, changing rent only.
  simulate(candidate: Candidate, expected?: RecordView): string | undefined;
};

function identity(row: Candidate) {
  const id = row.providerId
    .trim()
    .replace(
      /^([^:]+):/,
      (_, provider: string) => provider.toLowerCase() + ":",
    );
  const url = URL.parse(row.url);
  if (
    !/^[\w.-]+:[^\s:]+$/.test(id) ||
    url?.protocol !== "https:" ||
    url.username ||
    url.password
  )
    return;
  url.hash = "";
  for (const name of new Set(url.searchParams.keys())) {
    if (/^(utm_.*|gclid|fbclid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return { id, url: url.href };
}

function pageKey(page: string) {
  return page.trim().replaceAll("-", "").toLowerCase();
}

function sameIdentity(a: Candidate, b: Candidate) {
  const left = identity(a);
  const right = identity(b);
  return !!left && left.id === right?.id && left.url === right.url;
}

const ttl = 15 * 60_000;
export function rehearsal(adapter: Simulation, maxPages = 20) {
  const source = adapter.source;
  const observed = adapter.now();
  const cursors = new Set<string>();
  const index = new Map<string, RecordView | null>();
  const processed = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  let complete = false;
  let gap: Gap | undefined;
  let retryAt: number | undefined;
  let failures = 0;
  let schemaChecked = false;
  let conflicts = 0;

  function stop(reason: Gap) {
    complete = false;
    gap = reason;
    retryAt = undefined;
  }
  function fresh() {
    const age = adapter.now() - observed;
    if (source !== adapter.source) stop("source");
    if (age < 0 || age >= ttl) stop("stale");
    return !gap;
  }
  function add(row: RecordView) {
    const key = identity(row);
    const page = pageKey(row.page);
    if (!key || !page) return stop("identity");
    const keys = ["page:" + page, "id:" + key.id, key.url];
    if (keys.some((k) => index.has(k))) conflicts++;
    for (const k of keys) index.set(k, index.has(k) ? null : { ...row });
  }
  function match(item: Candidate) {
    const key = identity(item);
    if (!key) return "conflicting";
    const byId = index.get("id:" + key.id);
    const byURL = index.get(key.url);
    if (byId === undefined && byURL === undefined) return "absent";
    if (
      !byId ||
      !byURL ||
      byId.page !== byURL.page ||
      !index.get("page:" + pageKey(byId.page))
    )
      return "conflicting";
    return byId;
  }
  function scan() {
    if (retryAt !== undefined && adapter.now() >= retryAt) {
      retryAt = undefined;
      gap = undefined;
    }
    if (!fresh() || complete) return;
    try {
      if (!schemaChecked) {
        adapter.checkSchema();
        schemaChecked = true;
      }
      while (fresh()) {
        if (pages >= maxPages || pages >= 20) return stop("cap");
        const result = adapter.list(cursor);
        if (!fresh()) return;
        if (result.rows.length > 100) return stop("cap");
        pages++;
        for (const row of result.rows) {
          add(row);
          if (gap) return;
        }
        if (!result.more && !result.next) {
          complete = true;
          return;
        }
        if (!result.more || !result.next?.trim() || cursors.has(result.next))
          return stop("cursor");
        cursor = result.next;
        cursors.add(cursor);
      }
    } catch (error) {
      if (!(error instanceof ReadFailure)) return stop("unknown");
      stop(error.reason);
      if (
        ["allowance", "throttle", "timeout"].includes(error.reason) &&
        (error.reason !== "allowance" || error.retryAt !== undefined) &&
        ++failures <= 2
      ) {
        retryAt = Math.max(adapter.now() + failures * 1000, error.retryAt ?? 0);
      }
    }
  }

  function run(items: Candidate[]) {
    const counts = {
      attempted: 0,
      confirmed: 0,
      unchanged: 0,
      deferred: 0,
      conflicting: 0,
      uncertain: 0,
    };
    scan();
    for (const item of items) {
      if (!fresh() || !complete) {
        counts.deferred++;
        continue;
      }
      const found = match(item);
      if (
        found === "conflicting" ||
        !Number.isFinite(item.rent) ||
        item.rent <= 0
      ) {
        counts.conflicting++;
        continue;
      }
      const key = identity(item)!;
      const operation = JSON.stringify([key.id, key.url, item.rent]);
      const prior = found === "absent" ? undefined : found;
      if (processed.has(operation) || prior?.rent === item.rent) {
        counts.unchanged++;
        continue;
      }
      if (prior) {
        let current;
        try {
          current = adapter.get(prior.page);
        } catch (error) {
          stop(error instanceof ReadFailure ? error.reason : "unknown");
          counts.deferred++;
          continue;
        }
        if (
          !current ||
          pageKey(current.page) !== pageKey(prior.page) ||
          !sameIdentity(current, prior) ||
          current.rent !== prior.rent ||
          current.firstSeen !== prior.firstSeen ||
          current.note !== prior.note
        ) {
          counts.conflicting++;
          continue;
        }
      }
      if (!fresh()) {
        counts.deferred++;
        continue;
      }
      counts.attempted++;
      let page;
      try {
        page = adapter.simulate(item, prior) ?? prior?.page;
      } catch {
        // Lost update acknowledgments can still be checked by the known page.
        page = prior?.page;
      }
      let verified;
      try {
        if (page && fresh()) verified = adapter.get(page);
      } catch (error) {
        stop(error instanceof ReadFailure ? error.reason : "unknown");
      }
      if (
        !fresh() ||
        !page ||
        !verified ||
        pageKey(verified.page) !== pageKey(page) ||
        !sameIdentity(verified, item) ||
        verified.rent !== item.rent ||
        (prior
          ? pageKey(prior.page) !== pageKey(page) ||
            prior.firstSeen !== verified.firstSeen ||
            prior.note !== verified.note
          : index.has("page:" + pageKey(page)))
      ) {
        counts.uncertain++;
        stop(gap ?? "unknown");
        continue;
      }
      if (prior) {
        index.delete("page:" + pageKey(prior.page));
        index.delete("id:" + key.id);
        index.delete(key.url);
      }
      add(verified);
      processed.add(operation);
      counts.confirmed++;
    }
    fresh();
    return {
      ...counts,
      complete,
      pages,
      conflicts,
      gap,
      retryAt,
      ageMs: adapter.now() - observed,
    };
  }
  function inspect(item: Candidate) {
    if (!fresh() || !complete) return "deferred";
    const found = match(item);
    return typeof found === "string" ? found : "existing";
  }
  return { run, inspect };
}
