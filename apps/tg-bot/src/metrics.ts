import { version } from "../package.json";
import { failureCategory } from "./transport.ts";

function counts() {
  return {
    eligible: 0,
    suppressed: 0,
    deferred: 0,
    claimed: 0,
    accepted: 0,
    failed: 0,
    unknown: 0,
  };
}
type ReadState = "complete" | "empty" | "incomplete" | "limited" | "unused";
export function newMetrics() {
  return {
    regular: counts(),
    promising: counts(),
    availability: counts(),
    summary: counts(),
    inventory: "unused" as ReadState,
    queue: "unused" as ReadState,
  };
}
export type ScanMetrics = ReturnType<typeof newMetrics>;

export async function trackSend<
  T extends { ok: true; result: { message_id: number } } | { ok: false },
>(channel: ReturnType<typeof counts>, send: () => Promise<T>) {
  try {
    const result = await send();
    if (result.ok === false) channel.failed++;
    else {
      if (
        result.ok !== true ||
        !Number.isSafeInteger(result.result?.message_id) ||
        result.result.message_id <= 0
      )
        throw Error("Telegram invalid delivery receipt");
      channel.accepted++;
    }
    return result;
  } catch (error) {
    if (
      error instanceof Error &&
      failureCategory(error) === "telegram" &&
      /^HTTP 4\d\d$/.test(error.message)
    )
      channel.failed++;
    else channel.unknown++;
    throw error;
  }
}

const week = 7 * 86400000;
// Diagnostics are best effort. Never rerun business logic to repair a missing log.
export async function observe(
  db: D1Database,
  scheduled: number,
  run: (metrics: ScanMetrics) => Promise<void>,
) {
  const started = Date.now();
  const m = newMetrics();
  let id: number | undefined;
  try {
    const result = await db
      .prepare(
        "INSERT INTO scan_history(scheduled,started,version) VALUES(?,?,?)",
      )
      .bind(scheduled ?? started, started, version)
      .run();
    id = result.meta.last_row_id;
  } catch {
    /* Existing installations can migrate independently. */
  }
  let failure: string | null = null;
  try {
    await run(m);
  } catch (error) {
    failure = failureCategory(error);
    throw error;
  } finally {
    if (id !== undefined) {
      try {
        const finished = Date.now();
        const { inventory, queue, ...channels } = m;
        await db.batch([
          db
            .prepare(
              "UPDATE scan_history SET finished=?,failure=?,inventory=?,queue=?,counts=? WHERE id=? AND started=?",
            )
            .bind(
              finished,
              failure,
              inventory,
              queue,
              JSON.stringify(channels),
              id,
              started,
            ),
          db
            .prepare(
              "DELETE FROM scan_history WHERE started<? OR id <= (SELECT id FROM scan_history ORDER BY id DESC LIMIT 1 OFFSET 2016)",
            )
            .bind(finished - week),
        ]);
      } catch {
        /* Incomplete heartbeat is visible until retention expires. */
      }
    }
  }
}

type Sample = {
  scheduled: number;
  started: number;
  finished: number | null;
  version: string;
  failure: string | null;
  inventory: ReadState | null;
  queue: ReadState | null;
  counts: string | null;
};
export async function scanHealth(db: D1Database, now: number) {
  const { results } = await db
    .prepare(
      "SELECT scheduled,started,finished,version,failure,inventory,queue,counts FROM scan_history WHERE started>=? ORDER BY started DESC,id DESC LIMIT 2016",
    )
    .bind(now - week)
    .all<Sample>();
  const latest = results[0];
  if (!latest) return { state: "never" } as const;
  const good = results.filter((r) => r.finished !== null && !r.failure);
  const last = (key: "inventory" | "queue") =>
    good.reduce<number | null>(
      (time, r) =>
        r[key] === "complete" || r[key] === "empty"
          ? Math.max(time ?? 0, r.finished!)
          : time,
      null,
    );
  const totals = {
    availability: counts(),
    regular: counts(),
    promising: counts(),
    summary: counts(),
  };
  for (const row of results) {
    if (!row.counts) continue;
    const saved = JSON.parse(row.counts);
    for (const channel of Object.keys(totals) as (keyof typeof totals)[]) {
      for (const key of Object.keys(totals[channel]) as (keyof ReturnType<
        typeof counts
      >)[]) {
        const value = saved[channel]?.[key];
        if (Number.isSafeInteger(value) && value >= 0)
          totals[channel][key] += value;
      }
    }
  }
  return {
    state:
      now - latest.started > 15 * 60000
        ? "stale"
        : !latest.finished || latest.failure
          ? "incomplete"
          : latest.inventory,
    scheduled: latest.scheduled,
    started: latest.started,
    finished: latest.finished,
    duration:
      latest.finished === null ? null : latest.finished - latest.started,
    version: latest.version,
    failure: latest.failure,
    inventory: latest.inventory,
    queue: latest.queue,
    lastInventory: last("inventory"),
    lastQueue: last("queue"),
    runs: results.length,
    interruptions: results.filter((r) => !r.finished || r.failure).length,
    totals,
  };
}
export async function healthText(db: D1Database, now: number, ru: boolean) {
  const h = await scanHealth(db, now);
  if (!h.totals)
    return ru ? "Нет наблюдений за 7 дней" : "No scans observed in seven days";
  const time = (n: number | null) => (n ? new Date(n).toISOString() : "—");
  const label = (en: string, russian: string) => (ru ? russian : en);
  return [
    label("Scheduled scans", "Плановые проверки") +
      " · v" +
      h.version +
      " · " +
      h.state +
      " · " +
      (h.failure ?? "—"),
    label("Scheduled", "По плану") + " " + time(h.scheduled),
    label("Started", "Старт") + " " + time(h.started),
    label("Finished", "Конец") +
      " " +
      time(h.finished) +
      " · " +
      (h.duration ?? "—") +
      " ms",
    label("Last successful inventory", "Последний успех по квартирам") +
      " " +
      time(h.lastInventory) +
      " · " +
      h.inventory,
    label("Last successful queue read", "Последнее чтение очереди") +
      " " +
      time(h.lastQueue) +
      " · " +
      h.queue,
    label("Last 7 days · runs / interruptions", "7 дней · запуски / сбои") +
      " " +
      h.runs +
      " / " +
      h.interruptions,
    label(
      "Eligible / suppressed / deferred / claimed / accepted / rejected / unknown",
      "Подходят / пропущены / отложены / заняты / приняты / отклонены / неизвестно",
    ),
    ...Object.entries(h.totals)
      .filter(
        ([channel, c]) =>
          channel !== "availability" || Object.values(c).some(Boolean),
      )
      .map(([channel, c]) => channel + " · " + Object.values(c).join(" / ")),
    label(
      "Telegram acceptance does not confirm a view.",
      "Приём Telegram не подтверждает просмотр.",
    ),
  ].join("\n");
}
