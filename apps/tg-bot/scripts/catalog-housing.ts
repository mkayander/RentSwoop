import type { remoteCatalog } from "./catalog-remote.ts";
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
  return fromFields(
    (key) =>
      key === "Apartment"
        ? (p.Apartment?.title?.map((v) => v.plain_text).join("") ?? null)
        : key === "URL"
          ? (p.URL?.url ?? null)
          : (p[key]?.select?.name ?? null),
    number,
    date,
  );
}
function fromFields(
  text: (key: string) => string | null,
  number: (key: string) => number | null,
  date: (key: string) => string | null,
) {
  return {
    stage: text("Stage"),
    check: text("Check"),
    title: text("Apartment"),
    link: text("URL"),
    firstSeen: date("First seen"),
    checked: date("Checked"),
    rent: number("Rent"),
    fees: number("Fees"),
    parking: number("Parking"),
    garage: text("Garage"),
    pets: text("Pets"),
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

// Compare an authenticated export without exposing a page-shaped source to the Site.
export async function remoteHousingShadow(
  client: ReturnType<typeof remoteCatalog>,
  reference: Feed,
  guard: () => Promise<Guard>,
) {
  try {
    const start = { ...(await guard()) };
    if ((await client.capabilities()).role !== "housing")
      throw Error("Invalid role");
    const capture = await client.inventory();
    const rows: RecordRow[] = capture.rows.map((item) => {
      const { page: id, listing, home, fields } = item;
      if (
        item.inactive ||
        !/^([a-f0-9]{32})$/.test(home) ||
        fields["Listing ID"] !== listing
      )
        throw Error("Invalid identity");
      const text = (key: string) => {
        const v = fields[key];
        if (v == null) return null;
        if (typeof v !== "string") throw Error("Expected text");
        return v;
      };
      const number = (key: string) => {
        const v = fields[key];
        if (v == null) return null;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
          throw Error("Invalid number");
        return v;
      };
      const date = (key: string) => {
        const v = text(key);
        if (v !== null && !Number.isFinite(Date.parse(v)))
          throw Error("Invalid date");
        return v;
      };
      return { id, listing, home, fields: fromFields(text, number, date) };
    });
    const report = compare(reference.rows, rows);
    const state = await guard(),
      age = Date.now() - reference.captured;
    if (
      !reference.complete ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > maxAge ||
      !Number.isSafeInteger(state.revision) ||
      !Number.isSafeInteger(state.generation) ||
      state.source !== start.source ||
      state.generation !== start.generation ||
      state.revision !== start.revision
    )
      throw Error("Stale");
    return {
      state: "shadow" as const,
      report,
      rows,
      expected: start,
      watermark: capture.watermark,
    };
  } catch {
    return { state: "stale" as const };
  }
}
