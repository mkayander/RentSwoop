import { collect } from "../src/evidence.ts";
import { notion } from "../src/transport.ts";
import { validateNotionSchema, scanProperties } from "../src/notion-schema.ts";
import {
  compact,
  control,
  identity,
  keyOf,
  persist,
  readPage,
  type Catalog,
  type SourcePage,
} from "../src/catalog.ts";
import { eligibilityBlockers, type SearchPolicy } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import { promising, trial } from "@rentswoop/housing/promising";

const queueFields = {
  Request: "title",
  Batch: "rich_text",
  Apartment: "rich_text",
  "Listing ID": "rich_text",
  State: "select",
  Result: "rich_text",
};
type Snapshot = {
  inventory: SourcePage[];
  reviews: SourcePage[];
  started: number;
};
export async function sourceSnapshot(
  e: { NOTION: string; NOTION_SOURCE: string; VERIFICATION_SOURCE: string },
  rating = "Rating",
): Promise<Snapshot> {
  const started = Date.now();
  if (compact(e.NOTION_SOURCE) === compact(e.VERIFICATION_SOURCE))
    throw Error("Ambiguous source");
  async function load(source: string, queue: boolean) {
    if (!/^[a-zA-Z0-9-]+$/.test(source)) throw Error("Invalid source");
    const path = "data_sources/" + source;
    const { properties } = await notion<{
      properties: Record<string, { type: string }>;
    }>(e, path, undefined, "GET");
    if (queue) {
      for (const [name, type] of Object.entries(queueFields))
        if (properties[name]?.type !== type) throw Error("Queue schema");
    } else validateNotionSchema(properties, rating);
    const fields = queue
      ? Object.keys(queueFields)
      : [
          ...Object.keys(scanProperties),
          rating,
          "Notes",
          "Housing facts",
        ].filter((k) => Object.hasOwn(properties, k));
    const all: SourcePage[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const response: {
        results: SourcePage[];
        has_more: boolean;
        next_cursor: string | null;
      } = await notion(
        e,
        path +
          "/query?" +
          fields
            .map((k) => "filter_properties=" + encodeURIComponent(k))
            .join("&"),
        { page_size: 100, start_cursor: cursor },
      );
      if (!Array.isArray(response.results) || response.results.length > 100)
        break;
      for (const x of response.results) {
        if (!fields.every((k) => Object.hasOwn(x.properties, k)))
          throw Error("Incomplete row");
        all.push({
          id: x.id,
          url: x.url,
          archived: x.archived,
          in_trash: x.in_trash,
          created_time: x.created_time,
          last_edited_time: x.last_edited_time,
          properties: Object.fromEntries(
            fields.map((k) => [k, x.properties[k]]),
          ),
        });
      }
      if (response.has_more === false && response.next_cursor === null)
        return all;
      if (
        response.has_more !== true ||
        !response.next_cursor ||
        seen.has(response.next_cursor)
      )
        break;
      cursor = response.next_cursor;
      seen.add(cursor);
    }
    throw Error("Incomplete source");
  }
  return {
    started,
    inventory: await load(e.NOTION_SOURCE, false),
    reviews: await load(e.VERIFICATION_SOURCE, true),
  };
}
const expired = (snap: Snapshot, now: number) =>
  !Number.isFinite(snap.started) ||
  !Number.isFinite(now) ||
  snap.started > now ||
  now - snap.started > 900000;
export async function shadowSnapshot(c: Catalog): Promise<Snapshot> {
  const started = Date.now();
  async function read(table: string) {
    const { results } = await c.db
      .prepare(
        `SELECT payload FROM ${table} WHERE workspace=? ORDER BY page LIMIT 2001`,
      )
      .bind(c.workspace)
      .all<{ payload: string }>();
    if (results.length > 2000) throw Error("Incomplete shadow");
    return results.map((r) => JSON.parse(r.payload) as SourcePage);
  }
  return {
    started,
    inventory: await read("catalog_listings"),
    reviews: await read("catalog_reviews"),
  };
}
export async function backfill(
  c: Catalog,
  snapshot: Snapshot,
  mode: "plan" | "isolated-shadow" = "plan",
  limit = 8,
) {
  const writer = mode === "isolated-shadow";
  const state = await control(c);
  if (
    expired(snapshot, Date.now()) ||
    state?.mode !== "shadow" ||
    state.epoch !== c.epoch ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 8
  )
    throw Error("Hold");
  const current = await shadowSnapshot(c);
  let budget = limit;
  async function reconcile(
    rows: SourcePage[],
    previous: SourcePage[],
    queue: boolean,
  ) {
    const report = {
      source: rows.length,
      imported: 0,
      unchanged: 0,
      unresolved: 0,
      mismatched: 0,
      pending: 0,
    };
    const pages = new Set<string>(),
      keys = new Set<string>(),
      dup = new Set<string>();
    const entries = rows.map((row) => {
      try {
        const { page, listing, request } = identity(row, queue),
          key = request ?? listing;
        if (pages.has(page)) dup.add(page);
        if (keys.has(key)) dup.add(key);
        pages.add(page);
        keys.add(key);
        return { row, page, key };
      } catch {
        return null;
      }
    });
    report.mismatched = previous.filter(
      (x) => !pages.has(compact(x.id)),
    ).length;
    const prior = new Map(previous.map((x) => [compact(x.id), x]));
    for (const item of entries) {
      if (!item || dup.has(item.page) || dup.has(item.key)) {
        report.unresolved++;
        continue;
      }
      const { page, row } = item;
      const before = prior.get(page);
      if (
        before &&
        (row.created_time !== before.created_time ||
          keyOf(row) !== keyOf(before) ||
          row.properties["First seen"]?.date?.start !==
            before.properties["First seen"]?.date?.start)
      ) {
        report.unresolved++;
        continue;
      }
      if (JSON.stringify(before) === JSON.stringify(row)) {
        report.unchanged++;
        continue;
      }
      if (
        before &&
        Date.parse(row.last_edited_time) <= Date.parse(before.last_edited_time)
      ) {
        report.unresolved++;
        continue;
      }
      if (!writer || !budget) {
        report.pending++;
        continue;
      }
      budget--;
      const old = await readPage(c, page, queue);
      if (JSON.stringify(old?.row) !== JSON.stringify(before))
        throw Error("Concurrent change");
      try {
        await persist(
          c,
          {
            row,
            home: old?.home,
            actor: "shadow",
            replay: page + ":" + row.last_edited_time,
            expected: old?.version ?? 0,
          },
          queue,
        );
        report.imported++;
      } catch {
        report.unresolved++;
      }
    }
    return report;
  }
  const inventory = await reconcile(
    snapshot.inventory,
    current.inventory,
    false,
  );
  const reviews = await reconcile(snapshot.reviews, current.reviews, true);
  const invalidEvidence = collect(
    snapshot.inventory,
    snapshot.reviews,
    Date.now(),
  ).invalid;
  const ready =
    !invalidEvidence &&
    [inventory, reviews].every(
      (r) => !r.pending && !r.unresolved && !r.mismatched && !r.imported,
    );
  const result = { inventory, reviews, ready, invalidEvidence };
  if (writer)
    await c.db
      .prepare(
        "INSERT OR REPLACE INTO catalog_cursor(workspace,stream,position,detail) SELECT workspace,'backfill',?,? FROM catalog_control WHERE workspace=? AND mode='shadow' AND epoch=?",
      )
      .bind(
        String(snapshot.started),
        JSON.stringify(result),
        c.workspace,
        c.epoch,
      )
      .run();
  return result;
}
export function compare(
  source: Snapshot,
  shadow: Snapshot,
  policy: SearchPolicy,
  now: number,
  since: number,
  delivered: Set<string>,
  rating = "Rating",
) {
  function decisions(s: Snapshot) {
    const rows = s.inventory.toSorted((a, b) => a.id.localeCompare(b.id));
    const evidence = collect(rows, s.reviews, now);
    const ranked = rank(rows, policy, now, rating, evidence.reviews);
    const proposals = promising(ranked, policy, now, since, trial(), true);
    return {
      invalid: evidence.invalid,
      rows: rows.map((r) => [
        r.id,
        keyOf(r),
        eligibilityBlockers(r, since, policy),
        evidence.reason(r),
        evidence.busy.has(compact(r.id)),
        evidence.reviews.get(r.id),
      ]),
      ranked: ranked.map((x) => [x.id, x.score, x.blockers]),
      proposals: proposals.map(({ x, status, reasons, next }) => [
        x.id,
        status,
        reasons,
        next,
        delivered.has(x.id) ||
        delivered.has(compact(x.row.id)) ||
        evidence.held(x.row) ||
        !["regular", "eligible"].includes(status)
          ? null
          : x.id,
      ]),
    };
  }
  if (expired(source, now) || expired(shadow, now)) return "stale";
  if (
    source.inventory.length !== shadow.inventory.length ||
    source.reviews.length !== shadow.reviews.length
  )
    return "incomplete";
  const a = decisions(source),
    b = decisions(shadow);
  if (a.invalid || b.invalid) return "invalid";
  return JSON.stringify(a) === JSON.stringify(b) ? "equal" : "mismatch";
}
