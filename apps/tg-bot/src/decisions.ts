import type { Env } from "./transport.ts";

export const reasons = {
  cost: ["Total cost", "Цена"],
  layout: ["Layout", "Планировка"],
  commute: ["Commute", "Дорога"],
  lease: ["Lease", "Договор"],
  pets: ["Pets", "Животные"],
  unavailable: ["Unavailable", "Уже сдано"],
};
type Reason = keyof typeof reasons;
type Choice = "pursue" | "pass" | "undo";
type Entry = {
  home: string;
  revision: number;
  choice: Choice;
  reason: Reason | null;
  created: number;
};

export async function digest(data: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)),
    ).slice(0, 12),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
function scope(e: Env) {
  return digest(
    JSON.stringify([
      e.NOTION_SOURCE,
      e.TOKEN.split(":")[0],
      e.CHAT,
      e.OWNER_ID ?? e.MAX,
    ]),
  );
}
export async function homeKey(e: Env, token: string) {
  return digest((await scope(e)) + token);
}

export async function decisions(e: Env) {
  // A Worker can be upgraded before the additive schema has been applied.
  if (
    !(await e.DB.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='owner_decisions'",
    ).first())
  )
    return;
  const { results } = await e.DB.prepare(
    "SELECT home, max(revision) AS revision, choice, reason, created FROM owner_decisions WHERE installation=? GROUP BY home",
  )
    .bind(await scope(e))
    .all<Entry>();
  return new Map(results.map((x) => [x.home, x]));
}

export async function history(e: Env, home: string) {
  const { results } = await e.DB.prepare(
    "SELECT * FROM owner_decisions WHERE installation=? AND home=? ORDER BY revision DESC LIMIT 6",
  )
    .bind(await scope(e), home)
    .all<Entry>();
  return results;
}

export function describe(x: Entry, ru: boolean) {
  return (
    (x.choice === "undo"
      ? ru
        ? "Отменено"
        : "Undone"
      : x.choice === "pass"
        ? ru
          ? "Пропустить"
          : "Pass"
        : ru
          ? "Рассмотреть"
          : "Pursue") + (x.reason ? " · " + reasons[x.reason][ru ? 1 : 0] : "")
  );
}

// One conditional append. Both concurrent edits and stale keyboards must
// observe the same revision the user saw, even across different messages.
export async function recordDecision(
  e: Env,
  home: string,
  revision: number,
  op: string,
  update: number,
  message: number,
  buttons: string,
) {
  const installation = await scope(e);
  const prev = await e.DB.prepare(
    "SELECT * FROM owner_decisions WHERE installation=? AND home=? ORDER BY revision DESC LIMIT 1",
  )
    .bind(installation, home)
    .first<Entry>();
  if ((prev?.revision ?? 0) !== revision) return false;
  const choice =
    op === "pass" || op === "pursue" || op === "undo" ? op : prev?.choice;
  if (!choice || (choice === "undo" && (!prev || op !== "undo"))) return false;
  const reason = Object.hasOwn(reasons, op) ? op : null;
  if (choice === prev?.choice && reason === prev.reason) return true;
  const now = Date.now();
  const sql =
    "INSERT OR IGNORE INTO owner_decisions(installation,home,update_id,created,choice,reason) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM command_messages WHERE message=? AND buttons=? AND created>?) AND COALESCE((SELECT max(revision) FROM owner_decisions WHERE installation=? AND home=?),0)=?";
  const r = await e.DB.prepare(sql)
    .bind(
      installation,
      home,
      update,
      now,
      choice,
      reason,
      message,
      buttons,
      now - 86400000,
      installation,
      home,
      revision,
    )
    .run();
  return !!r.meta.changes;
}
