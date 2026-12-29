import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { parseArgs } from "node:util";
import { assistant, type AgentCandidate } from "./assistant.ts";
import { requireValid } from "../lib/journal.ts";

type Limits = {
  minutes: number;
  batch: number;
  daily: number;
  available: boolean;
};
const day = 86400000;
function transaction<T>(db: DatabaseSync, fn: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
// Local to a single household. No addresses, prompts or raw evidence on disk.
export function budget(
  db: DatabaseSync,
  rows: AgentCandidate[] | undefined,
  limits: Limits,
  now: number,
  reserve = false,
  scope?: string,
) {
  const { minutes, batch, daily, available } = limits;
  requireValid(
    [minutes, batch, daily, now].every(Number.isSafeInteger) &&
      minutes >= 5 &&
      minutes <= 1440 &&
      batch >= 1 &&
      batch <= 50 &&
      daily >= 0 &&
      daily <= 1000 &&
      typeof available === "boolean",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS attempts(ticket TEXT PRIMARY KEY,home TEXT NOT NULL,basis TEXT NOT NULL,started INTEGER NOT NULL,expires INTEGER NOT NULL,outcome TEXT CHECK(outcome IN ('done','retry'))); CREATE INDEX IF NOT EXISTS attempts_home ON attempts(home,started DESC)",
  );
  return transaction(db, () => {
    if (scope) {
      const fingerprint = createHash("sha256").update(scope).digest("hex");
      db.exec(
        "CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1),fingerprint TEXT NOT NULL)",
      );
      if (!reserve)
        db.prepare("INSERT OR IGNORE INTO binding VALUES(1,?)").run(
          fingerprint,
        );
      requireValid(
        db.prepare("SELECT fingerprint FROM binding WHERE id=1").get()
          ?.fingerprint === fingerprint,
      );
    }
    const start = Math.floor(now / day) * day;
    const last = Number(
      db.prepare("SELECT max(started) AS t FROM attempts").get()?.t ?? 0,
    );
    requireValid(last <= now);
    const used = Number(
      db
        .prepare("SELECT count(*) AS n FROM attempts WHERE started>=?")
        .get(start)?.n,
    );
    const next = last ? last + minutes * 60000 : now;
    const reason = !rows
      ? "incomplete"
      : !available
        ? "offline"
        : used >= daily
          ? "quota"
          : next > now
            ? "cadence"
            : null;
    const hash = (v: unknown) =>
      createHash("sha256").update(JSON.stringify(v)).digest("hex");
    const seen = new Map<string, string>();
    let cached = 0,
      waiting = 0;
    const jobs = [];
    const previous = db.prepare(
      "SELECT basis,expires,outcome FROM attempts WHERE home=? ORDER BY started DESC LIMIT 1",
    );
    for (const { page, listing, brief, deadline, basis } of rows ?? []) {
      const home = hash([page, listing]),
        key = hash([home, basis, brief, deadline]);
      requireValid(
        Number.isFinite(deadline) &&
          (!seen.has(home) || seen.get(home) === key),
      );
      if (seen.has(home)) continue;
      seen.set(home, key);
      const prior = previous.get(home);
      if (
        prior?.outcome === "done" &&
        prior.basis === key &&
        Number(prior.expires) > now
      ) {
        cached++;
        continue;
      }
      if (prior?.outcome === null) {
        waiting++;
        continue;
      }
      if (
        reason ||
        jobs.length >= Math.min(batch, daily - used) ||
        deadline <= now
      )
        continue;
      const ticket = reserve ? randomUUID() : undefined;
      if (ticket)
        db.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,NULL)").run(
          ticket,
          home,
          key,
          now,
          Math.min(deadline, now + day),
        );
      jobs.push({ ticket, listing, page, brief, deadline });
    }
    if (reserve)
      db.prepare(
        "DELETE FROM attempts WHERE outcome IS NOT NULL AND started<?",
      ).run(now - day * 2);
    const booked = reserve ? jobs.length : 0;
    const runs = Math.ceil(1440 / minutes);
    return {
      reason,
      runsPerDay: runs,
      maxReviewsPerDay: Math.min(daily, batch * runs),
      usedBefore: used,
      reset: start + day,
      nextEligibleAt: Math.max(
        used + booked >= daily ? start + day : now,
        booked ? now + minutes * 60000 : next,
      ),
      asOf: now,
      eligible: rows ? seen.size : null,
      cached,
      waiting,
      pending: rows ? seen.size - cached - jobs.length : null,
      jobs,
      tokens: null,
      providerCost: null,
    };
  });
}
export function settle(db: DatabaseSync, ticket: string, outcome: string) {
  requireValid(
    typeof ticket === "string" &&
      ticket.length === 36 &&
      (outcome === "done" || outcome === "retry"),
  );
  transaction(db, () => {
    db.prepare(
      "UPDATE attempts SET outcome=? WHERE ticket=? AND outcome IS NULL",
    ).run(outcome, ticket);
    requireValid(
      db.prepare("SELECT outcome FROM attempts WHERE ticket=?").get(ticket)
        ?.outcome === outcome,
    );
  });
}
if (import.meta.main) {
  try {
    process.umask(0o077);
    const {
      positionals: [mode, path, ...extra],
      values,
    } = parseArgs({
      allowPositionals: true,
      options: {
        live: { type: "boolean" },
        offline: { type: "boolean" },
        history: { type: "string" },
        minutes: { type: "string" },
        batch: { type: "string" },
        daily: { type: "string" },
      },
    });
    requireValid(
      !extra.length &&
        path &&
        path.startsWith("/") &&
        ["preview", "reserve", "pending", "done", "retry"].includes(mode) &&
        (mode === "preview" || existsSync(path)),
    );
    const db = new DatabaseSync(path);
    try {
      if (mode === "pending") {
        requireValid(!process.stdout.isTTY);
        console.log(
          JSON.stringify(
            db
              .prepare(
                "SELECT ticket,started,expires FROM attempts WHERE outcome IS NULL",
              )
              .all(),
          ),
        );
      } else if (mode === "done" || mode === "retry")
        settle(db, readFileSync(0, "utf8").trim(), mode);
      else {
        const now = Date.now();
        let rows: AgentCandidate[] | undefined, scope: string | undefined;
        requireValid(!values.history || values.history.startsWith("/"));
        process.chdir(fileURLToPath(new URL("../", import.meta.url)));
        requireValid(
          mode === "preview" ||
            (values.live && values.history && !process.stdout.isTTY),
        );
        await assistant(
          [
            "verify",
            ...(values.live ? ["--live"] : []),
            ...(values.history ? ["--file", values.history] : []),
          ],
          now,
          (r, source) => {
            rows = r;
            scope = source;
          },
        );
        const result = budget(
          db,
          rows,
          {
            minutes: Number(values.minutes ?? 360),
            batch: Number(values.batch ?? 3),
            daily: Number(values.daily ?? 6),
            available: !values.offline,
          },
          now,
          mode === "reserve",
          scope,
        );
        const { jobs, ...summary } = result;
        console.log(
          JSON.stringify({
            ...summary,
            selected: jobs.length,
            jobs: mode === "reserve" ? jobs : undefined,
          }),
        );
      }
    } finally {
      db.close();
    }
  } catch {
    console.error(
      "Review budget held. Keep inputs pending and inspect access, history and local state.",
    );
    process.exitCode = 1;
  }
}
