import { enqueueMany } from "./catalog-ledger.ts";
import { savedResult } from "./operations-sync.ts";
import { priorityNotes } from "./priority.ts";
import { newMetrics, trackSend, type ScanMetrics } from "./metrics.ts";
import { cleanReview } from "@rentswoop/housing/evidence";
import { reviewMedia, reviewSources } from "./listing-media.ts";
import {
  reviewDetail,
  reviewSummary,
  isReviewState,
  type ReviewState as State,
} from "@rentswoop/housing/review";
import { defaultPolicy } from "@rentswoop/housing";
import { dashboard, reviewLeads } from "@rentswoop/housing/dashboard";
import { apartments } from "./scan-query.ts";
import {
  emphasis,
  assertGroup,
  notion,
  NotionRateLimit,
  requestTimeoutMs,
  tg,
  type Env,
} from "./transport.ts";

type Lead = { page: string; listing: string };
type Entry = Lead & { batch: string; terminal: string | null };
const lang = (e: Env) => (e.SEARCH_POLICY?.language === "ru" ? 1 : 0);
const key = (r: Entry) => r.batch + ":" + r.page;

const normalize = (s: string) => s.replaceAll("-", "").toLowerCase();
function enabled(e: Env) {
  if (e.catalog) return !!e.VERIFICATION_SOURCE;
  return (
    e.VERIFICATION_SOURCE &&
    normalize(e.VERIFICATION_SOURCE) !== normalize(e.NOTION_SOURCE)
  );
}

export async function scheduleEmail(e: Env, scheduled: number) {
  const stamp = new Date(scheduled).toISOString();
  if (stamp.slice(11, 16) !== e.EMAIL_REVIEW_UTC) return;
  await assertGroup(e);
  const policy = e.SEARCH_POLICY ?? defaultPolicy;
  const d = dashboard(await apartments(e, true), e.START, scheduled, policy);
  await enqueue(
    e,
    reviewLeads(d, "email", policy),
    "email" + stamp.slice(0, 10).replaceAll("-", ""),
    true,
  );
}

export async function enqueue(
  e: Env,
  leads: Lead[],
  batch: string,
  automatic = false,
) {
  if (!enabled(e) || !leads.length) return 0;
  if (!/^[a-zA-Z0-9]{1,48}$/.test(batch) || (!automatic && leads.length > 50))
    throw Error("Invalid verification batch");
  // D1 executes the statements in one transaction. Seal even an entirely
  // duplicate batch so its replay cannot queue work after a previous job ends.
  const claims = leads.map(({ page, listing }) => {
    const id = page.replaceAll("-", "").toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(id) || !listing.trim() || listing.length > 2000)
      throw Error("Invalid verification lead");
    return { page: id, listing };
  });
  if (e.catalog)
    return (
      await enqueueMany(
        e.catalog,
        batch,
        claims,
        automatic,
        (await e.catalog.read()).watermark,
      )
    ).length;
  // A single bound JSON array keeps even 50 leads within D1's parameter budget.
  const priority = batch.startsWith("VP");
  const insert = e.DB.prepare(
    `
    INSERT OR IGNORE INTO verification_requests(batch,page,listing)
    SELECT ?,json_extract(value,'$.page'),json_extract(value,'$.listing')
    FROM json_each(?) AS candidate
    WHERE NOT EXISTS (SELECT 1 FROM verification_batches WHERE batch=?)
    ${
      priority
        ? `AND NOT EXISTS (
      SELECT 1 FROM verification_requests AS open JOIN json_each(?) AS chosen
      ON open.page=json_extract(chosen.value,'$.page') OR open.listing=json_extract(chosen.value,'$.listing')
      WHERE open.terminal IS NULL
    )`
        : ""
    }
    ${
      automatic
        ? `
      AND NOT EXISTS (SELECT 1 FROM verification_requests
        WHERE page=json_extract(candidate.value,'$.page') OR listing=json_extract(candidate.value,'$.listing'))
      AND NOT EXISTS (SELECT 1 FROM alerts
        WHERE page=json_extract(candidate.value,'$.page') OR listing=json_extract(candidate.value,'$.listing'))
      ORDER BY candidate.key LIMIT 9`
        : ""
    }
  `,
  ).bind(
    batch,
    JSON.stringify(claims),
    batch,
    ...(priority ? [JSON.stringify(claims)] : []),
  );
  const seal = e.DB.prepare(
    "INSERT OR IGNORE INTO verification_batches(batch,created) VALUES(?,?)",
  ).bind(batch, Date.now());
  const [inserted] = await e.DB.batch([insert, seal]);
  return inserted.meta.changes;
}

// Each installation uses one D1 database and one Notion connection.
function hasSubmissionTable(e: Env) {
  return e.DB.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='verification_submission'",
  ).first();
}

export async function progress(e: Env) {
  const pending = await e.DB.prepare(
    "SELECT COUNT(*) queued, COUNT(CASE WHEN created<=? THEN 1 END) stalled FROM verification_requests JOIN verification_batches USING(batch) WHERE terminal IS NULL",
  )
    .bind(Date.now() - 86400000)
    .first<{ queued: number; stalled: number }>();
  const last = await e.DB.prepare(
    "SELECT batch,completed FROM verification_batches WHERE completed IS NOT NULL ORDER BY completed DESC,rowid DESC LIMIT 1",
  ).first<{ batch: string; completed: number }>();
  const retryAt =
    pending?.queued && (await hasSubmissionTable(e))
      ? await e.DB.prepare(
          "SELECT retry_at FROM verification_submission WHERE id=1 AND retry_at>?",
        )
          .bind(Date.now())
          .first<number>("retry_at")
      : null;
  return {
    ...(retryAt ? { retryAt } : {}),
    queued: pending?.queued ?? 0,
    stalled: pending?.stalled ?? 0,
    latest: last?.batch ?? "",
    completed: last?.completed ?? null,
  };
}

export async function isSummary(e: Env, batch: string, message: number) {
  return !!(await e.DB.prepare(
    "SELECT 1 FROM verification_batches WHERE batch=? AND message=?",
  )
    .bind(batch, message)
    .first());
}

type Part = { plain_text: string };
type QueueRecord = {
  parent?: { data_source_id?: string };
  archived?: boolean;
  in_trash?: boolean;
  properties: {
    Request: { title: Part[] };
    Batch: { rich_text: Part[] };
    Apartment: { rich_text: Part[] };
    "Listing ID": { rich_text: Part[] };
    State: { select: { name: string } | null };
    Result: { rich_text: Part[] };
  };
};
const plain = (parts: Part[]) => parts.map((p) => p.plain_text).join("");
const fields = [
  "Request",
  "Batch",
  "Apartment",
  "Listing ID",
  "State",
  "Result",
]
  .map((field) => "filter_properties=" + encodeURIComponent(field))
  .join("&");

async function lookup(e: Env, entries: Entry[]) {
  const response = await notion<{
    results: QueueRecord[];
    has_more: boolean;
    next_cursor?: string | null;
  }>(e, "data_sources/" + e.VERIFICATION_SOURCE + "/query?" + fields, {
    filter: {
      or: entries.map((r) => ({
        property: "Request",
        title: { equals: key(r) },
      })),
    },
  });
  if (
    response.has_more !== false ||
    response.next_cursor != null ||
    !Array.isArray(response.results)
  )
    throw Error("Ambiguous verification records");
  const found = new Map<string, QueueRecord["properties"]>();
  const seen = new Set<string>();
  for (const {
    properties: p,
    parent,
    archived,
    in_trash,
  } of response.results) {
    const id = plain(p.Request.title);
    if (seen.has(id)) {
      found.delete(id);
      continue;
    }
    seen.add(id);
    const entry = entries.find((r) => key(r) === id);
    if (
      entry &&
      !archived &&
      !in_trash &&
      (parent === undefined ||
        normalize(parent?.data_source_id ?? "") ===
          normalize(e.VERIFICATION_SOURCE!)) &&
      plain(p.Batch?.rich_text ?? []) === entry.batch &&
      plain(p.Apartment.rich_text) === entry.page &&
      plain(p["Listing ID"].rich_text) === entry.listing
    )
      found.set(id, p);
  }
  return found;
}

export async function results(e: Env, batch: string, index: number) {
  const ru = lang(e);
  const unavailable = ru ? "Результат недоступен." : "Result unavailable.";
  if (!enabled(e) || !Number.isSafeInteger(index) || index < 0)
    return { text: unavailable, count: 0 };
  const { results: rows } = await e.DB.prepare(
    "SELECT r.* FROM verification_requests r JOIN verification_batches b USING(batch) WHERE batch=? AND completed IS NOT NULL ORDER BY r.rowid",
  )
    .bind(batch)
    .all<Entry>();
  const entry = rows[index];
  if (!entry) return { text: unavailable, count: 0 };
  const state = entry.terminal as State;
  const direct =
    e.catalog &&
    (await e.catalog.read()).records.find(
      (r) =>
        !r.archived &&
        !r.in_trash &&
        r.properties.Request.title?.map((p) => p.plain_text).join("") ===
          key(entry) &&
        r.properties.State.select?.name === state &&
        r.properties["Listing ID"].rich_text
          ?.map((p) => p.plain_text)
          .join("") === entry.listing,
    );
  const saved = e.catalog
    ? (direct?.properties.Result.rich_text?.map((p) => p.plain_text).join("") ??
      "")
    : await savedResult(e, key(entry), entry.listing, state);
  const record =
    saved === undefined
      ? (await lookup(e, [entry])).get(key(entry))
      : undefined;
  const detail =
    saved !== undefined
      ? saved.trim().slice(0, 2000)
      : record?.State.select?.name === state
        ? plain(record.Result?.rich_text ?? [])
            .trim()
            .slice(0, 2000)
        : "";
  const { body, sources } = reviewSources(cleanReview(detail), entry.listing);
  return {
    sources: body && sources.length ? sources : undefined,
    media: body
      ? await reviewMedia(e, entry.page, entry.listing).catch(() => undefined)
      : undefined,
    text: reviewDetail(index + 1, rows.length, state, entry.listing, body, ru),
    count: rows.length,
  };
}

async function submit(e: Env, r: Entry, lease: number, note?: string) {
  // Claim before POST. Even a timeout can mean the page already exists.
  const now = Date.now();
  const claim = await e.DB.prepare(
    `UPDATE verification_requests SET submitted=? WHERE batch=? AND page=? AND submitted IS NULL AND terminal IS NULL
     AND EXISTS (SELECT 1 FROM verification_submission WHERE id=1 AND busy_until=? AND busy_until>? AND retry_at<=?)`,
  )
    .bind(now, r.batch, r.page, lease, now + requestTimeoutMs, now)
    .run();
  if (!claim.meta.changes) return;
  const rich = (content: string) => ({ rich_text: [{ text: { content } }] });
  try {
    await notion(e, "pages", {
      parent: { type: "data_source_id", data_source_id: e.VERIFICATION_SOURCE },
      ...(note
        ? {
            children: [
              {
                object: "block",
                type: "paragraph",
                paragraph: {
                  rich_text: [{ type: "text", text: { content: note } }],
                },
              },
            ],
          }
        : {}),
      properties: {
        Request: { title: [{ text: { content: key(r) } }] },
        Apartment: rich(r.page),
        "Listing ID": rich(r.listing),
        Batch: rich(r.batch),
        State: { select: { name: "Queued" } },
        Attempts: { number: 0 },
      },
    });
  } catch (error) {
    // Never release the claim without also persisting the connection deadline.
    if (error instanceof NotionRateLimit) {
      await e.DB.batch([
        e.DB.prepare(
          "UPDATE verification_submission SET retry_at=MAX(retry_at,?) WHERE id=1",
        ).bind(error.retryAt),
        e.DB.prepare(
          "UPDATE verification_requests SET submitted=NULL WHERE batch=? AND page=? AND submitted=? AND terminal IS NULL",
        ).bind(r.batch, r.page, now),
      ]);
    }
    throw error;
  }
}

async function submitWaiting(e: Env) {
  const { results: waiting } = await e.DB.prepare(
    "SELECT * FROM verification_requests WHERE submitted IS NULL AND terminal IS NULL ORDER BY rowid LIMIT 3",
  ).all<Entry>();
  if (!waiting.length) return;
  // Support installations upgraded before the additive migration runs.
  if (!(await hasSubmissionTable(e)))
    await e.DB.prepare(
      `CREATE TABLE IF NOT EXISTS verification_submission (
 id INTEGER PRIMARY KEY CHECK(id=1), retry_at INTEGER NOT NULL, busy_until INTEGER NOT NULL
)`,
    ).run();
  // Serialize creates, including the very first POST before a 429 is known.
  // The lease covers three 12s timeouts. A crash leaves individual claims intact.
  const now = Date.now(),
    lease = now + 60_000;
  const claim = await e.DB.prepare(
    `INSERT INTO verification_submission(id,retry_at,busy_until) VALUES(1,0,?)
     ON CONFLICT(id) DO UPDATE SET busy_until=excluded.busy_until
     WHERE retry_at<=? AND busy_until<=?`,
  )
    .bind(lease, now, now)
    .run();
  if (!claim.meta.changes) return;
  try {
    const notes = waiting.some((r) => r.batch.startsWith("VP"))
      ? await priorityNotes(e)
      : undefined;
    for (const r of waiting)
      await submit(
        e,
        r,
        lease,
        r.batch.startsWith("VP") ? notes?.(r.page, r.listing) : undefined,
      );
  } finally {
    await e.DB.prepare(
      "UPDATE verification_submission SET busy_until=0 WHERE id=1 AND busy_until=?",
    )
      .bind(lease)
      .run();
  }
}

async function synchronize(e: Env, m: ScanMetrics) {
  const { results: pending } = await e.DB.prepare(
    "SELECT * FROM verification_requests WHERE submitted IS NOT NULL AND terminal IS NULL ORDER BY checked,rowid LIMIT 25",
  ).all<Entry>();
  if (!pending.length) return;
  const found = await lookup(e, pending).catch((error) => {
    m.queue = "incomplete";
    throw error;
  });
  if (m.queue === "unused") m.queue = found.size ? "complete" : "empty";
  const now = Date.now();
  await e.DB.batch(
    pending.map((r) => {
      const record = found.get(key(r));
      const state = record?.State.select?.name;
      return e.DB.prepare(
        "UPDATE verification_requests SET checked=?,terminal=? WHERE batch=? AND page=? AND terminal IS NULL",
      ).bind(
        now,
        state &&
          isReviewState(state) &&
          plain(record.Result?.rich_text ?? []).trim()
          ? state
          : null,
        r.batch,
        r.page,
      );
    }),
  );
}

export async function summarize(
  e: Env,
  m: ScanMetrics,
  fence?: { workspace: string; epoch: number },
) {
  const ready = await e.DB.prepare(
    "SELECT batch FROM verification_requests JOIN verification_batches USING(batch) WHERE completed IS NULL GROUP BY batch HAVING COUNT(*)=COUNT(terminal) ORDER BY created LIMIT 1",
  ).first<{ batch: string }>();
  if (!ready) return;
  m.summary.eligible++;
  const { batch } = ready;
  const { results: counts } = await e.DB.prepare(
    "SELECT terminal,COUNT(*) n FROM verification_requests WHERE batch=? GROUP BY terminal ORDER BY terminal",
  )
    .bind(batch)
    .all<{ terminal: State; n: number }>();
  const ru = lang(e);
  await assertGroup(e);
  // Leave a completed batch accessible via results even if Telegram times out.
  const claim = await e.DB.prepare(
    "UPDATE verification_batches SET completed=? WHERE batch=? AND completed IS NULL" +
      (fence
        ? " AND EXISTS (SELECT 1 FROM catalog_control WHERE workspace=? AND epoch=? AND mode='d1')"
        : ""),
  )
    .bind(Date.now(), batch, ...(fence ? [fence.workspace, fence.epoch] : []))
    .run();
  if (!claim.meta.changes) {
    m.summary.suppressed++;
    return;
  }
  m.summary.claimed++;
  const text = reviewSummary(counts, /^email[0-9]{8}$/.test(batch), ru);
  const response = await trackSend(m.summary, () =>
    tg(e, "sendMessage", {
      chat_id: e.CHAT,
      text,
      entities: emphasis(text),
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: ru ? "Результаты" : "Results",
              callback_data: "r:" + batch + ":0",
            },
            { text: ru ? "🏠 Меню" : "🏠 Menu", callback_data: "menu" },
          ],
        ],
      },
    }),
  );
  if (!response.ok) throw Error("Summary delivery needs review");
  await e.DB.prepare("UPDATE verification_batches SET message=? WHERE batch=?")
    .bind(response.result.message_id, batch)
    .run();
}

export async function reconcile(e: Env, scheduled?: number, m = newMetrics()) {
  if (!enabled(e)) return;
  await synchronize(e, m);
  await summarize(e, m);
  await submitWaiting(e);
  if (e.EMAIL_REVIEW_UTC && scheduled !== undefined)
    await scheduleEmail(e, scheduled);
}
