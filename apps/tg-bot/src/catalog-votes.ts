import {
  control,
  fingerprint,
  keyOf,
  persist,
  readPage,
  type Catalog,
} from "./catalog.ts";
import type { vote } from "./worker.ts";
import { isScanProperty } from "./notion-schema.ts";
import { assertGroup, type Env } from "./transport.ts";

// The historical button represents a hash of the exact displayed page / ID
// pair. Never resolve a callback against the new rank or another alias.
async function menuTarget(
  c: Catalog,
  message: number,
  data: string,
  token: string,
) {
  const card = await c.db
    .prepare(
      "SELECT buttons FROM command_messages WHERE message=? AND created>?",
    )
    .bind(message, Date.now() - 86400000)
    .first<{ buttons: string }>();
  if (!card) return;
  const allowed: unknown = JSON.parse(card.buttons);
  if (!Array.isArray(allowed) || !allowed.includes(data)) return;
  const { results } = await c.db
    .prepare(
      "SELECT page,listing FROM catalog_listings WHERE workspace=? AND stage IN ('New','Review','Shortlist') LIMIT 2001",
    )
    .bind(c.workspace)
    .all<{ page: string; listing: string }>();
  if (results.length > 2000) return;
  const tokens = await Promise.all(
    results.map(({ page, listing }) => fingerprint([[page, listing]])),
  );
  const hits = results.filter((_, i) => tokens[i].startsWith(token));
  if (hits.length !== 1) return;
  return { ...hits[0], buttons: card.buttons };
}

// Isolated host entry point. Returns true only for the first successful write.
// Credentials and callbacks are excluded from the persisted catalog snapshots.
export async function catalogVote(
  c: Catalog,
  e: Env,
  req: Request,
): Promise<boolean> {
  const who = e.RATING_PROPERTY || "Rating";
  if (
    e.DB !== c.db ||
    req.method !== "POST" ||
    new URL(req.url).pathname !== "/telegram" ||
    ![e.HOOK, e.COMMAND_HOOK].some(
      (secret) =>
        !!secret &&
        req.headers.get("X-Telegram-Bot-Api-Secret-Token") === secret,
    ) ||
    isScanProperty(who) ||
    ["Notes", "__proto__", "constructor", "prototype"].includes(who)
  )
    return false;
  const update = await req.json<Parameters<typeof vote>[1]>().catch(() => null);
  const q = update?.callback_query;
  if (
    !update ||
    !q?.message ||
    !q.from?.id ||
    !Number.isSafeInteger(q.from.id) ||
    String(q.from.id) !== (e.OWNER_ID ?? e.MAX) ||
    !Number.isSafeInteger(q.message.chat?.id) ||
    String(q.message.chat.id) !== e.CHAT ||
    !Number.isSafeInteger(update.update_id) ||
    update.update_id < 0 ||
    !Number.isSafeInteger(q.message.message_id) ||
    q.message.message_id <= 0 ||
    typeof q.data !== "string"
  )
    return false;
  const current = await control(c);
  if (current?.mode !== "d1" || current.epoch !== c.epoch) return false;
  const id = update.update_id,
    message = q.message.message_id;
  const regular = /^([a-f0-9]{32}):([1-5])$/.exec(q.data);
  const menu = /^[a-z0-9]+\|rate:([a-f0-9]{24}):([1-5])$/.exec(q.data);
  if (!regular && !menu) return false;
  const target =
    menu && e.VERIFICATION_SOURCE
      ? await menuTarget(c, message, q.data, menu[1])
      : undefined;
  const page = regular?.[1] ?? target?.page;
  if (!page) return false;
  const old = await readPage(c, page);
  if (
    !old ||
    old.row.archived ||
    old.row.in_trash ||
    old.row.id.replaceAll("-", "").toLowerCase() !== page ||
    (target &&
      (keyOf(old.row) !== target.listing ||
        !["New", "Review", "Shortlist"].includes(
          old.row.properties.Stage?.select?.name ?? "",
        )))
  )
    return false;
  if (target) await assertGroup(e);
  const rating = Number((regular ?? menu)![2]);
  const actor = "telegram",
    replay = String(id);
  if (
    await c.db
      .prepare(
        "SELECT 1 FROM votes WHERE update_id=? OR (page=? AND who=? AND update_id>?)",
      )
      .bind(id, page, who, id)
      .first()
  )
    return false;
  old.row.properties[who] = { number: rating };
  try {
    await persist(
      c,
      {
        row: old.row,
        home: old.home,
        actor,
        replay,
        expected: old.version,
        opKey: await fingerprint([c.epoch, id, page, message, who, rating]),
      },
      false,
      "d1",
      {
        who,
        message,
        room: e.CHAT,
        update: id,
        rating,
        buttons: target?.buttons,
        promising: !!e.PROMISING,
      },
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.message === "Conflict") return false;
    throw error;
  }
}
