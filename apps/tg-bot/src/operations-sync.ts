import { journalQueue } from "./catalog-read.ts";
import { provision, type Access } from "./direct.ts";
import { type Apartment } from "@rentswoop/housing";
import { ordered, requireValid, type Entry } from "../lib/journal.ts";
import {
  backup,
  commitOperations,
  latest,
  prepareOperations,
  unpack,
  type Work,
} from "./operations.ts";
import { readPages } from "./scan-query.ts";
import { notion, type Env } from "./transport.ts";

const marker = "RentSwoop D1",
  receipt = "D1 receipt";
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
const valid = (s: string) => /^[a-f0-9]{32}$/.test(s);
const plain = (parts?: { plain_text: string }[]) => {
  requireValid(
    Array.isArray(parts) &&
      parts.length < 100 &&
      parts.every((p) => typeof p.plain_text === "string"),
  );
  return parts.map((p) => p.plain_text).join("");
};
type Page = Apartment & {
  created_time: string;
  parent: { data_source_id: string };
};
function readSource(
  e: Env,
  source: string,
  fields: string[],
  query: object = {},
) {
  const path =
    "data_sources/" +
    source +
    "/query?" +
    fields.map((f) => "filter_properties=" + encodeURIComponent(f)).join("&");
  return readPages<Page>(
    e,
    path,
    query,
    Error("Incomplete operational snapshot"),
    source,
  ).then((rows) => {
    requireValid(
      rows.every(
        (p) =>
          valid(compact(p.id)) &&
          compact(p.parent.data_source_id) === compact(source) &&
          !p.archived &&
          !p.in_trash,
      ),
    );
    return rows;
  });
}
export function request({
  properties: p,
  created_time,
}: Pick<Page, "properties" | "created_time">): Work {
  const key = plain(p.Request.title);
  requireValid(
    key === plain(p.Batch.rich_text) + ":" + plain(p.Apartment.rich_text),
  );
  return {
    request: key,
    listing: plain(p["Listing ID"].rich_text),
    attempts: p.Attempts?.number ?? 0,
    requested: new Date(created_time).toISOString(),
    state: p.State.select!.name,
    result: plain(p.Result.rich_text),
  };
}
function event({ properties: p }: Page): Entry {
  return {
    Event: plain(p.Event.title),
    Kind: p.Kind.select!.name as Entry["Kind"],
    Basis: p.Basis.select!.name as Entry["Basis"],
    Observed: plain(p.Observed.rich_text),
    Subject: plain(p.Subject.rich_text),
    Detail: plain(p.Detail.rich_text),
  };
}

async function parity(db: D1Database, queue: Work[]) {
  const claims = await db
    .prepare(
      "SELECT batch||':'||page AS request,listing,terminal FROM verification_requests WHERE submitted IS NOT NULL OR terminal IS NOT NULL",
    )
    .all<{ request: string; listing: string; terminal: string | null }>();
  const work = new Map(queue.map((r) => [r.request, r]));
  requireValid(claims.success);
  for (const claim of claims.results) {
    const row = work.get(claim.request);
    requireValid(
      row &&
        row.listing === claim.listing &&
        (!claim.terminal || claim.terminal === row.state),
    );
  }
  return claims.results.length;
}
// The queue integration is already paired. Only a configured private source
// can opt in. Never infer a journal by searching the workspace.
export async function syncOperations(e: Env, now: number) {
  if (e.catalog && (!e.NOTION || !e.NOTION_SOURCE)) return;
  const source = e.VERIFICATION_SOURCE,
    workspace = compact(e.NOTION_SOURCE);
  if (
    !source ||
    !valid(compact(source)) ||
    !valid(workspace) ||
    compact(source) === workspace
  )
    return;
  const meta = await notion<{ properties: Record<string, { type: string }> }>(
    e,
    "data_sources/" + source,
    undefined,
    "GET",
  );
  if (
    meta.properties[marker]?.type !== "rich_text" ||
    meta.properties[receipt]?.type !== "rich_text"
  )
    return;
  // Under D1 authority the anchor still owns configuration and receipts.
  // Read only those fields without enumerating the old queue.
  const pages = e.catalog
    ? await readSource(e, source, [marker, receipt], {
        filter: { property: marker, rich_text: { is_not_empty: true } },
      })
    : await readSource(e, source, [
        "Request",
        "Batch",
        "Apartment",
        "Listing ID",
        "State",
        "Attempts",
        "Result",
        marker,
        receipt,
      ]);
  const config = pages.filter((p) => plain(p.properties[marker].rich_text));
  if (!config.length) return provision(e.DB, workspace, null, now);
  requireValid(config.length === 1);
  const anchor = config[0],
    setting = plain(anchor.properties[marker].rich_text);
  const pairing =
    /^v2:([a-f0-9]{32}):(probe|merge|direct):([a-zA-Z0-9_-]{87})$/.exec(
      setting,
    );
  const access: Access | null = pairing
    ? { mode: pairing[2] as Access["mode"], client: pairing[3] }
    : null;
  const id = pairing?.[1] ?? /^v1:([a-f0-9]{32})$/.exec(setting)?.[1];
  requireValid(id && id !== workspace && id !== compact(source));
  const previous = plain(anchor.properties[receipt].rich_text);
  async function acknowledge(status: string) {
    // Write through the paired Notion API, never through Telegram or public health.
    if (previous === status) return;
    const result = await notion<Page>(
      e,
      "pages/" + anchor.id,
      {
        properties: {
          [receipt]: { rich_text: [{ text: { content: status } }] },
        },
      },
      "PATCH",
    );
    requireValid(
      compact(result.id) === compact(anchor.id) &&
        plain(result.properties[receipt].rich_text) === status,
    );
  }
  let stage = "queue";
  try {
    const queue = e.catalog
      ? (await journalQueue(e.catalog, Date.now())).map(request)
      : pages.map(request);
    const claims = await parity(e.DB, queue);
    stage = "journal";
    const previousBackup = access ? await latest(e.DB, workspace) : null;
    const committed = previousBackup
      ? await unpack(workspace, previousBackup)
      : null;
    requireValid(!access || committed);
    const handoff =
      access?.mode === "direct"
        ? []
        : (
            await readSource(e, id, [
              "Event",
              "Kind",
              "Subject",
              "Basis",
              "Observed",
              "Detail",
            ])
          ).map(event);
    requireValid(access?.mode === "direct" || handoff.length > 0);
    requireValid(new Set(handoff.map((r) => r.Event)).size === handoff.length);
    const rows = committed ? ordered([...committed.rows, ...handoff]) : handoff;
    requireValid(rows.length > 0);
    stage = "validation";
    const snapshot = await backup(
      { workspace, rows, queue },
      e.JOURNAL_CHECKPOINTS === "parts-v2",
    );
    stage = "storage";
    await prepareOperations(e.DB);
    const r = await commitOperations(
      e.DB,
      workspace,
      snapshot,
      false,
      previousBackup?.revision,
    );
    await provision(e.DB, workspace, access, now);
    const channel = access
      ? " mode=" +
        access.mode +
        (access.mode === "probe" &&
        e.ATLAS_ORIGIN &&
        /^https:\/\/[a-z0-9.-]+$/.test(e.ATLAS_ORIGIN)
          ? " api=" + e.ATLAS_ORIGIN
          : "")
      : "";
    stage = "receipt";
    const date = new Date(now).toISOString().slice(0, 13);
    await acknowledge(
      `ok ${date}Z rev=${r.revision} events=${r.events} requests=${r.requests} claims=${claims} added=${r.added} sha256=${r.digest}${channel}`,
    );
    return r;
  } catch (error) {
    if (stage !== "receipt") await acknowledge("hold " + stage);
    throw error;
  }
}
// Fetch only immutable settled work. The original delivery claims and batch
// membership are still checked by the caller before any result is displayed.
export async function savedResult(
  e: Env,
  key: string,
  listing: string,
  state: string,
) {
  const workspace = compact(e.NOTION_SOURCE);
  if (
    !valid(workspace) ||
    !(await e.DB.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='rental_backups'",
    ).first())
  )
    return;
  const b = await latest(e.DB, workspace);
  if (!b) return;
  const row = (await unpack(workspace, b)).queue.find((r) => r.request === key);
  if (!row) return;
  requireValid(row.listing === listing);
  if (row.state === "Working" || row.state === "Queued") return;
  requireValid(row.state === state);
  return row.result;
}
