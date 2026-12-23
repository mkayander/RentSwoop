import {
  compact,
  control,
  keyOf,
  readPage,
  type Catalog,
  type SourcePage,
} from "../src/catalog.ts";
import type { Apartment } from "@rentswoop/housing";
type View = {
  read: (page: string) => Promise<Apartment>;
  // Must verify exclusive ownership or reject. No create permission.
  conditionalPatch: (
    page: string,
    expected: Apartment["properties"],
    fields: Apartment["properties"],
  ) => Promise<void>;
};
const fields = [
  "Stage",
  "Notes",
  "Rating",
  "Photo URL",
  "Rent",
  "Fees",
  "Parking",
  "Beds",
  "Useful",
];
const projection = (row: Apartment) =>
  Object.fromEntries(fields.map((k) => [k, row.properties[k] ?? null]));
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export async function project(c: Catalog, view?: View) {
  if (!view) return { state: "disabled" };
  const active = async () => {
    const state = await control(c);
    if (state?.mode !== "d1" || state.epoch !== c.epoch) throw Error("Fenced");
  };
  await active();
  const cursor = await c.db
    .prepare(
      "SELECT position FROM catalog_cursor WHERE workspace=? AND stream='view'",
    )
    .bind(c.workspace)
    .first<string>("position");
  const seq = Number(cursor);
  const { results } = await c.db
    .prepare(
      "SELECT seq,page,snapshot,version FROM catalog_events WHERE workspace=? AND seq>? AND actor!='shadow' ORDER BY seq LIMIT 8",
    )
    .bind(c.workspace, seq)
    .all<{ seq: number; page: string; snapshot: string; version: number }>();
  let position = seq;
  async function finish(state: string) {
    const lag = await c.db
      .prepare(
        "SELECT COUNT(*) AS events,COUNT(DISTINCT page) AS pages FROM catalog_events WHERE workspace=? AND seq>? AND actor!='shadow'",
      )
      .bind(c.workspace, position)
      .first();
    await c.db
      .prepare(
        `INSERT INTO catalog_cursor(workspace,stream,position,detail) SELECT workspace,'view',?,? FROM catalog_control WHERE workspace=? AND mode='d1' AND epoch=?
 ON CONFLICT(workspace,stream) DO UPDATE SET position=excluded.position,detail=excluded.detail WHERE position IS ?`,
      )
      .bind(
        String(position),
        JSON.stringify({ state, lag }),
        c.workspace,
        c.epoch,
        cursor,
      )
      .run();
    return { state, lag };
  }
  for (const event of results) {
    const { page, version } = event;
    const row = JSON.parse(event.snapshot) as SourcePage;
    if (await readPage(c, page)) {
      const before = await c.db
        .prepare(
          "SELECT snapshot FROM catalog_events WHERE workspace=? AND page=? AND version=?",
        )
        .bind(c.workspace, page, version - 1)
        .first<string>("snapshot");
      const old = before ? projection(JSON.parse(before) as Apartment) : null;
      const wanted = projection(row);
      const read = async () => {
        const remote = await view.read(page);
        if (
          compact(remote.id) !== page ||
          keyOf(remote) !== keyOf(row) ||
          remote.in_trash ||
          remote.archived
        )
          return null;
        return projection(remote);
      };
      let actual;
      try {
        actual = await read();
      } catch {
        return finish("unavailable");
      }
      if (!equal(actual, wanted)) {
        if (!actual || !equal(actual, old)) return finish("conflict");
        const changes = Object.fromEntries(
          fields
            .filter((k) => !equal(actual[k], wanted[k]))
            .map((k) => [k, wanted[k]]),
        );
        if (Object.values(changes).some((v) => !v))
          return finish("unsupported");
        await active();
        try {
          await view.conditionalPatch(
            page,
            actual as Apartment["properties"],
            changes as Apartment["properties"],
          );
        } catch {
          // A lost response must be reconciled before considering a retry.
        }
        try {
          if (!equal(await read(), wanted)) return finish("unconfirmed");
        } catch {
          return finish("unconfirmed");
        }
      }
    }
    position = event.seq;
  }
  return finish("ok");
}

// Existing single-installation ledgers must be bound to exactly one workspace.
// Any known delivery state, including uncertain sends, prevents historical replay.
export async function history(c: Catalog) {
  const { results } = await c.db
    .prepare(
      `WITH ledger AS (
 SELECT listing,page FROM alerts UNION ALL SELECT listing,page FROM promising_alerts)
 SELECT l.listing,l.page,s.home,s.listing AS matched,s.page AS original FROM ledger l
 LEFT JOIN catalog_listings s ON s.workspace=? AND (s.page=l.page OR s.listing=l.listing) LIMIT 2001`,
    )
    .bind(c.workspace)
    .all<{
      listing: string;
      page: string;
      matched: string;
      original: string;
      home: string;
    }>();
  if (results.length > 2000) throw Error("Incomplete history");
  const unresolved = results.filter(
    (x) => x.matched !== x.listing || x.original !== x.page,
  ).length;
  const held = new Set(results.map((x) => x.home).filter(Boolean));
  return { unresolved, held };
}
