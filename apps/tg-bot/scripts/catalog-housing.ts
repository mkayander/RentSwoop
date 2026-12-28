// Rehearsal only. No credentials, scheduler, writes or dashboard transport.
import type { catalogCall } from "../src/catalog-client.ts";
import { compact, keyOf, type SourcePage } from "../src/catalog.ts";

type Guard = { source: "notion" | "d1"; revision: number; generation: number };
type Read = (input: {
  op: "read";
  after: string;
  workspace: string;
  epoch: number;
}) => ReturnType<typeof catalogCall>;

export function housingFields(row: SourcePage) {
  const p = row.properties;
  const number = (field: string) => {
    const n = p[field]?.number;
    if (n == null) return null;
    if (!Number.isFinite(n) || n < 0) throw Error("Malformed number");
    return n;
  };
  const date = (field: string) => {
    const d = p[field]?.date?.start;
    if (d == null) return null;
    if (!Number.isFinite(Date.parse(d))) throw Error("Malformed date");
    return d;
  };
  return {
    stage: p.Stage?.select?.name ?? null,
    check: p.Check?.select?.name ?? null,
    title: p.Apartment?.title?.map((v) => v.plain_text).join("") ?? null,
    link: p.URL?.url ?? null,
    firstSeen: date("First seen"),
    checked: date("Checked"),
    rent: number("Rent"),
    fees: number("Fees"),
    parking: number("Parking"),
    garage: p.Garage?.select?.name ?? null,
    pets: p.Pets?.select?.name ?? null,
    beds: number("Beds"),
    useful: number("Useful"),
    built: number("Built"),
    officeCar: number("Office car"),
    officeTransit: number("Office transit"),
    beachCar: number("Beach car"),
    beachTransit: number("Beach transit"),
  };
}

type Fields = ReturnType<typeof housingFields>;
type RecordRow = { id: string; home: string; listing: string; fields: Fields };
type Feed = { rows: RecordRow[]; complete: boolean; captured: number };
const maxAge = 15 * 60 * 1000;

function index(rows: RecordRow[]) {
  const ids = new Map(rows.map((r) => [r.id, r]));
  const listings = new Set(rows.map((r) => r.listing));
  if (ids.size !== rows.length || listings.size !== rows.length)
    throw Error("Duplicate source");
  for (const r of rows) {
    if (!r.listing || !r.id || ids.get(r.home)?.home !== r.home)
      throw Error("Unresolved alias");
  }
  return ids;
}

function compare(before: RecordRow[], rows: RecordRow[]) {
  const old = index(before),
    current = index(rows);
  const fields: Partial<Record<keyof Fields, number>> = {};
  let extra = 0,
    aliasesChanged = 0;
  for (const r of rows) {
    const prior = old.get(r.id);
    if (!prior) {
      extra++;
      continue;
    }
    if (prior.listing !== r.listing) throw Error("Identity changed");
    if (prior.home !== r.home) aliasesChanged++;
    for (const field of Object.keys(r.fields) as (keyof Fields)[])
      if (prior.fields[field] !== r.fields[field])
        fields[field] = (fields[field] ?? 0) + 1;
  }
  const aliases = (xs: RecordRow[]) => xs.filter((r) => r.id !== r.home).length;
  return {
    missing: before.filter((r) => !current.has(r.id)).length,
    extra,
    fields,
    aliasesChanged,
    previousAliases: aliases(before),
    aliases: aliases(rows),
  };
}

// The existing Site job supplies its already completed reference capture.
// Only the catalog is traversed here. The result cannot publish a revision.
export async function housingShadow(
  target: { workspace: string; epoch: number },
  reference: Feed,
  read: Read,
  guard: () => Promise<Guard>,
) {
  try {
    const start = { ...(await guard()) };
    const check = async () => {
      const state = await guard();
      const age = Date.now() - reference.captured;
      if (
        !Number.isSafeInteger(state.revision) ||
        !Number.isSafeInteger(state.generation) ||
        !reference.complete ||
        !Number.isFinite(age) ||
        age < 0 ||
        age > maxAge ||
        state.source !== start.source ||
        state.generation !== start.generation ||
        state.revision !== start.revision
      )
        throw Error("Stale");
    };
    await check();
    const rows: RecordRow[] = [];
    let after = "",
      stamp: number | undefined,
      total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const result = await read({ ...target, op: "read", after });
      await check();
      if (
        typeof result === "number" ||
        !("watermark" in result) ||
        result.items.length > 20 ||
        !Number.isSafeInteger(result.total) ||
        !Number.isSafeInteger(result.watermark)
      )
        throw Error("Invalid page");
      stamp ??= result.watermark;
      total ??= result.total;
      if (stamp !== result.watermark || total !== result.total)
        throw Error("Catalog changed");
      for (const item of result.items) {
        if (!("home" in item)) throw Error("Missing canonical home");
        const { row, home } = item;
        const id = compact(row.id);
        if (id <= after || row.archived || row.in_trash)
          throw Error("Invalid page order or inactive row");
        after = id;
        rows.push({
          id,
          home,
          listing: keyOf(row),
          fields: housingFields(row),
        });
      }
      if (result.after === null) {
        if (rows.length !== total) throw Error("Incomplete");
        const report = compare(reference.rows, rows);
        return {
          state: "shadow" as const,
          report,
          rows,
          expected: start,
          watermark: stamp,
        };
      }
      if (result.after !== after || result.items.length !== 20)
        throw Error("Incomplete");
    }
  } catch {
    // Never surface remote errors containing tokens, private IDs or payloads.
  }
  return { state: "stale" as const };
}
