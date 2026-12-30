import { collect, discoverQueue } from "../src/evidence.ts";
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
import {
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
} from "@rentswoop/housing";
import { dashboard, reviewLeads } from "@rentswoop/housing/dashboard";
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
export type Snapshot = {
  inventory: SourcePage[];
  reviews: SourcePage[];
  started: number;
};
export async function sourceSnapshot(
  e: { NOTION: string; NOTION_SOURCE: string; VERIFICATION_SOURCE?: string },
  rating = "Rating",
): Promise<Snapshot> {
  const started = Date.now();
  const queueSource = e.VERIFICATION_SOURCE ?? (await discoverQueue(e));
  if (compact(e.NOTION_SOURCE) === compact(queueSource))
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
          "Location evidence",
          "Rental evidence",
          ...(properties.Checked?.type === "date" ? ["Checked"] : []),
          ...(properties.Built?.type === "number" ? ["Built"] : []),
        ].filter((k) => Object.hasOwn(properties, k));
    const all: SourcePage[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    const pages = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const response: {
        results: SourcePage[];
        request_status?: { type: string };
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
      if (
        response.request_status?.type === "incomplete" ||
        !Array.isArray(response.results) ||
        response.results.length > 100
      )
        break;
      for (const x of response.results) {
        if (!x.id || pages.has(compact(x.id))) throw Error("Incomplete source");
        pages.add(compact(x.id));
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
    reviews: await load(queueSource, true),
  };
}
const expired = (snap: Snapshot, now: number) =>
  !Number.isFinite(snap.started) ||
  !Number.isFinite(now) ||
  snap.started > now ||
  now - snap.started > 900000;
export async function shadowSnapshot(
  c: Catalog,
): Promise<Snapshot & { watermark: number }> {
  const started = Date.now();
  // Read both relations at a single SQLite snapshot. Missing authority is
  // never equivalent to a workspace that genuinely has no records.
  type RecordRow = {
    payload: string;
    page: string;
    listing: string;
    request?: string;
    state?: string;
    stage?: string;
    first_seen?: string | null;
    watermark?: number;
  };
  const [authority, inventory, reviews] = await c.db.batch<RecordRow>([
    c.db
      .prepare(
        "SELECT COALESCE((SELECT MAX(seq) FROM catalog_events WHERE workspace=?),0) AS watermark FROM catalog_control WHERE workspace=? AND epoch=? AND mode='shadow'",
      )
      .bind(c.workspace, c.workspace, c.epoch),
    ...[
      "payload,page,listing,stage,first_seen FROM catalog_listings",
      "payload,page,listing,request,state FROM catalog_reviews",
    ].map((relation) =>
      c.db
        .prepare(
          `SELECT ${relation} WHERE workspace=? ORDER BY page LIMIT 2001`,
        )
        .bind(c.workspace),
    ),
  ]);
  if (
    !authority?.success ||
    authority.results.length !== 1 ||
    !inventory?.success ||
    !reviews?.success
  )
    throw Error("Incomplete shadow");
  const watermark = authority.results[0].watermark;
  if (
    typeof watermark !== "number" ||
    !Number.isSafeInteger(watermark) ||
    watermark < 0
  )
    throw Error("Incomplete shadow");
  function decode({ results }: { results: RecordRow[] }, queue: boolean) {
    if (results.length > 2000) throw Error("Incomplete shadow");
    return results.map((r) => {
      const row = JSON.parse(r.payload) as SourcePage;
      const { page, listing, state, request } = identity(row, queue);
      if (
        page !== r.page ||
        listing !== r.listing ||
        r.request !== request ||
        r.state !== state ||
        (!queue &&
          (r.stage !== (row.properties.Stage?.select?.name ?? "") ||
            r.first_seen !==
              (row.properties["First seen"]?.date?.start ?? null)))
      )
        throw Error("Inconsistent shadow");
      return row;
    });
  }
  return {
    started,
    watermark,
    inventory: decode(inventory, false),
    reviews: decode(reviews, true),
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
  const result = {
    inventory,
    reviews,
    ready,
    invalidEvidence,
    epoch: c.epoch,
    watermark: current.watermark,
  };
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
// Inputs are already captured. No transport, D1 writer, callback or mutable
// service is available to this decision pass. Export aggregates only.
export function compareReport(
  source: Snapshot | undefined,
  shadow: Snapshot | undefined,
  policy: SearchPolicy,
  now: number,
  since: number,
  delivered: ReadonlySet<string>,
  rating = "Rating",
  options = trial(),
) {
  function decisions(s: Snapshot) {
    const byId = (a: SourcePage, b: SourcePage) =>
      a.id.localeCompare(b.id, "en");
    const rows = s.inventory.toSorted(byId);
    const requests = s.reviews.toSorted(byId);
    const unique = (values: string[]) => new Set(values).size === values.length;
    const valid =
      unique(rows.map((r) => identity(r, false).listing)) &&
      unique(rows.map((r) => compact(r.id))) &&
      unique(requests.map((r) => identity(r, true).request!)) &&
      unique(requests.map((r) => compact(r.id)));
    const evidence = collect(rows, requests, now);
    const present = new Set(rows.map((r) => compact(r.id)));
    const dangling = requests.some(
      (r) => !present.has(identity(r, true).target!),
    );
    const active = rows.filter(
      (r) =>
        !r.archived &&
        !r.in_trash &&
        ["New", "Review", "Shortlist"].includes(
          r.properties.Stage?.select?.name ?? "",
        ),
    );
    const ranked = rank(active, policy, now, rating, evidence.reviews);
    const offers = promising(
      ranked,
      policy,
      now,
      since,
      trial(options.floor, options.cap),
      true,
    );
    const report = dashboard(
      active,
      new Date(since).toISOString(),
      now,
      policy,
    );
    const selections = (["pending", "blocked", "email"] as const).map((view) =>
      reviewLeads(report, view, policy).map(({ page, listing, bulk }) => [
        page,
        listing,
        bulk,
        evidence.busy.has(page),
      ]),
    );
    const regular = rows.map((r) => ({
      page: r.id,
      listing: keyOf(r),
      reasons: eligibilityBlockers(r, since, policy),
    }));
    const blocked = (r: Apartment, id: string) =>
      delivered.has(id) || delivered.has(compact(r.id)) || evidence.held(r);
    const alerts = rows
      .filter((r, i) => !regular[i].reasons.length && !blocked(r, keyOf(r)))
      .sort(
        (a, b) =>
          Date.parse(b.properties["First seen"].date!.start) -
            Date.parse(a.properties["First seen"].date!.start) || byId(a, b),
      )
      .slice(0, 4)
      .map((r) => [compact(r.id), keyOf(r)]);
    const provisional = offers
      .filter((d) => d.status === "eligible" && !blocked(d.x.row, d.x.id))
      .slice(0, options.cap)
      .map((d) => [compact(d.x.row.id), d.x.id]);
    return {
      invalid: !valid || dangling || !!evidence.invalid,
      summary: {
        inventory: rows.length,
        active: active.length,
        requests: requests.length,
        pending: evidence.pending,
        invalid: evidence.invalid,
        reviewed: evidence.reviews.size,
        held: rows.filter(evidence.held).length,
        regular: regular.filter((r) => !r.reasons.length).length,
        promising: offers.filter((d) => d.status === "eligible").length,
        regularKeys: alerts.length,
        promisingKeys: provisional.length,
      },
      decisions: {
        // A rank tie must never hide a lost note, changed vote or evidence.
        protectedFields: rows.map((r) => [
          r.id,
          r.created_time,
          r.url,
          Object.entries(r.properties).sort(([a], [b]) =>
            a.localeCompare(b, "en"),
          ),
        ]),
        membership: rows.map((r) => [
          compact(r.id),
          keyOf(r),
          r.properties.Stage?.select?.name,
          r.archived ?? false,
          r.in_trash ?? false,
        ]),
        regular,
        selections,
        evidence: requests.map((r) => [
          r.id,
          r.created_time,
          r.archived ?? false,
          r.in_trash ?? false,
          r.properties.Batch,
          r.properties.Apartment,
          r.properties["Listing ID"],
          r.properties.Request,
          r.properties.State,
          r.properties.Result,
        ]),
        holds: rows.map((r) => [
          r.id,
          evidence.reason(r),
          evidence.reviews.get(r.id),
        ]),
        ranking: ranked.map((x) => [
          x.id,
          x.score,
          x.blockers,
          x.risks,
          x.monthly,
          x.partial,
          x.action,
        ]),
        promising: offers.map(({ x, status, reasons, next, uncertainty }) => [
          x.id,
          status,
          reasons,
          next,
          uncertainty,
        ]),
        delivery: [alerts, provisional],
      },
    };
  }
  if (
    !source ||
    !shadow ||
    source.inventory.length !== shadow.inventory.length ||
    source.reviews.length !== shadow.reviews.length
  )
    return { status: "incomplete", differences: [] };
  if (expired(source, now) || expired(shadow, now))
    return { status: "stale", differences: [] };
  try {
    const a = decisions(source),
      b = decisions(shadow);
    const keys = Object.keys(a.decisions) as (keyof typeof a.decisions)[];
    const differences = keys.filter(
      (k) => JSON.stringify(a.decisions[k]) !== JSON.stringify(b.decisions[k]),
    );
    return {
      status:
        a.invalid || b.invalid
          ? "invalid"
          : differences.length
            ? "mismatch"
            : "equal",
      differences,
      source: a.summary,
      shadow: b.summary,
    };
  } catch {
    return { status: "invalid", differences: [] };
  }
}
export function compare(...args: Parameters<typeof compareReport>) {
  return compareReport(...args).status;
}
