// Node 26 provides Temporal. The workspace still targets ES2023.
declare const Temporal: {
  ZonedDateTime: { from(value: string): { epochMilliseconds: number } };
};
type Kind = "discovery" | "combined" | "queue" | "weekly";
type Schedule = {
  zone: string;
  start: string;
  days: number;
  daily: { time: string; kind: Exclude<Kind, "weekly"> }[];
  weekly: { time: string; weekday: number };
};
type Hit = { alias: string; at: string; uncertain?: boolean };
type Run = {
  scheduled: string;
  kind: Kind;
  status: string;
  reason: string;
  started: string | null;
  finished: string | null;
  minutes: number;
  before: number | null;
  after: number | null;
  hits: Hit[];
};
const day = 86400000;
function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid observation ledger");
}
function instant(value: string) {
  const ms = Date.parse(value);
  check(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
}
export function observationPlan(schedule: Schedule) {
  const { zone, start, days, daily, weekly } = schedule;
  check(
    /^[A-Za-z][A-Za-z0-9_+./-]{0,80}$/.test(zone) &&
      /^\d{4}-\d\d-\d\d$/.test(start) &&
      new Date(start).toISOString().slice(0, 10) === start &&
      Number.isInteger(days) &&
      days > 0 &&
      days <= 31 &&
      Array.isArray(daily) &&
      daily.length &&
      daily.length <= 16 &&
      Number.isInteger(weekly.weekday) &&
      weekly.weekday >= 0 &&
      weekly.weekday <= 6,
  );
  const runs: Record<string, Run> = {};
  function add(date: string, time: string, kind: Kind) {
    check(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time));
    const local = date + "T" + time;
    const key = local + "-" + kind;
    check(!runs[key]);
    const ms = Temporal.ZonedDateTime.from(
      local + "[" + zone + "]",
    ).epochMilliseconds;
    runs[key] = {
      kind,
      scheduled: new Date(ms).toISOString(),
      status: "pending",
      reason: "",
      started: null,
      finished: null,
      minutes: 0,
      before: null,
      after: null,
      hits: [],
    };
  }
  for (let i = 0; i < days; i++) {
    const date = new Date(Date.parse(start) + day * i);
    const local = date.toISOString().slice(0, 10);
    for (const rule of daily) {
      check(["discovery", "combined", "queue"].includes(rule.kind));
      if (
        date.getUTCDay() === weekly.weekday &&
        rule.kind !== "queue" &&
        rule.time === weekly.time
      )
        continue;
      add(local, rule.time, rule.kind);
    }
    if (date.getUTCDay() === weekly.weekday) add(local, weekly.time, "weekly");
  }
  check(
    Object.values(runs).some(
      (r) => r.kind === "discovery" || r.kind === "combined",
    ),
  );
  return {
    version: 2,
    schedule,
    runs,
    mail: [] as Hit[],
    baselineComplete: false,
    incident: false,
    displacedVerification: false,
  };
}
export function observations(
  data: ReturnType<typeof observationPlan>,
  now: number,
) {
  const expected = observationPlan(data.schedule);
  check(
    data.version === 2 &&
      Object.keys(data.runs).length === Object.keys(expected.runs).length &&
      [data.baselineComplete, data.incident, data.displacedVerification].every(
        (v) => typeof v === "boolean",
      ),
  );
  const leads = new Map<string, number>(),
    mail = new Map<string, number>(),
    baseline = new Map<string, number>();
  const unresolved = new Set<string>();
  let scheduled = 0,
    complete = 0,
    missed = 0,
    blocked = 0,
    weekly = 0,
    weeklyDue = 0,
    minutes = 0,
    mentions = 0;
  const close =
    Math.max(...Object.values(expected.runs).map((r) => instant(r.scheduled))) +
    2 * day;
  function record(
    hits: Hit[],
    target: Map<string, number>,
    start = 0,
    end = now,
  ) {
    check(Array.isArray(hits) && hits.length <= 1000);
    for (const hit of hits) {
      const at = instant(hit.at);
      check(
        typeof hit.alias === "string" &&
          /^[\w-]{1,48}$/.test(hit.alias) &&
          at >= start &&
          at <= end &&
          at <= now &&
          at <= close,
      );
      if (hit.uncertain) {
        unresolved.add(hit.alias);
        continue;
      }
      if (target === leads) mentions++;
      target.set(hit.alias, Math.min(target.get(hit.alias) ?? Infinity, at));
    }
  }
  record(data.mail, mail);
  const runs = Object.entries(expected.runs).map(([key, target]) => {
    const r = data.runs[key];
    check(
      r.kind === target.kind &&
        r.scheduled === target.scheduled &&
        ["pending", "missed", "partial", "unavailable", "complete"].includes(
          r.status,
        ),
    );
    check(
      ["complete", "pending"].includes(r.status) ||
        (typeof r.reason === "string" && r.reason.trim()),
    );
    const observed = r.status === "complete" || r.status === "partial";
    check(
      [r.before, r.after].every((n) =>
        n === null ? !observed : Number.isSafeInteger(n) && n >= 0,
      ),
    );
    check(
      Number.isFinite(r.minutes) &&
        r.minutes >= 0 &&
        r.minutes <= 1440 &&
        Array.isArray(r.hits),
    );
    const start = r.started === null ? null : instant(r.started),
      end = r.finished === null ? null : instant(r.finished);
    check(
      (!observed && start === null && end === null) ||
        (start !== null &&
          end !== null &&
          start <= end &&
          end <= now &&
          instant(r.scheduled) <= now),
    );
    if (!observed || r.kind === "queue") check(!r.hits.length);
    else record(r.hits, r.kind === "weekly" ? baseline : leads, start!, end!);
    if (r.kind === "weekly") {
      weeklyDue++;
      if (r.status === "complete") weekly++;
    } else if (r.kind !== "queue") {
      scheduled++;
      minutes += r.minutes;
      if (r.status === "complete") complete++;
      if (r.status === "missed") missed++;
      if (r.reason === "blocked") blocked++;
    }
    return {
      scheduled: r.scheduled,
      kind: r.kind,
      status: r.status,
      activeMinutes: r.minutes,
      elapsedMs: end === null ? null : end - start!,
      before: r.before,
      after: r.after,
    };
  });
  const comparable =
    now >= close &&
    weeklyDue > 0 &&
    weekly === weeklyDue &&
    data.baselineComplete;
  let repeated = 0,
    laterEmail = 0,
    earlierDiscovery = 0,
    gainedMs = 0,
    unique = 0;
  for (const [alias, first] of leads) {
    if (unresolved.has(alias)) continue;
    unique++;
    const email = mail.get(alias) ?? Infinity;
    const prior = Math.min(email, baseline.get(alias) ?? Infinity);
    if (prior <= first) repeated++;
    else if (Number.isFinite(prior)) {
      if (prior === email) laterEmail++;
      else earlierDiscovery++;
      gainedMs += prior - first;
    }
  }
  const incremental = comparable
    ? unique - repeated - laterEmail - earlierDiscovery
    : null;
  const perHour =
    incremental !== null && minutes ? (incremental * 60) / minutes : null;
  const backlogGrowth = runs.some(
    (r) => r.after !== null && r.before !== null && r.after > r.before,
  );
  const decision =
    data.incident || data.displacedVerification
      ? "stop"
      : now < close
        ? "pending"
        : incremental === null || complete / scheduled < 0.9
          ? "adjust"
          : incremental === 0
            ? "stop"
            : incremental >= 2 &&
                perHour !== null &&
                perHour >= 1 &&
                !backlogGrowth
              ? "continue"
              : "adjust";
  return {
    decision,
    closeAt: new Date(close).toISOString(),
    scheduled,
    complete,
    missed,
    blockedShare: blocked / scheduled,
    weekly,
    weeklyDue,
    minutes,
    mentions,
    unique,
    unresolved: unresolved.size,
    repeated,
    laterEmail,
    earlierDiscovery,
    gainedMs,
    incremental,
    perHour,
    displacedVerification: data.displacedVerification,
    backlogGrowth,
    runs,
  };
}
