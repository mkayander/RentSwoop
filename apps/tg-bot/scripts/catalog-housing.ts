import { remoteCatalog } from "./catalog-remote.ts";
// Rehearsal only. No installed scheduler or dashboard adapter.
import type { Target } from "../lib/catalog-api.ts";

import type { catalogCall } from "../src/catalog-client.ts";
import {
  compact,
  keyOf,
  fingerprint,
  type SourcePage,
} from "../src/catalog.ts";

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
        reference.complete !== true ||
        !Number.isSafeInteger(reference.captured) ||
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
    const { rows, watermark } = await readHousing(client);
    const report = compare(reference.rows, rows);
    const state = await guard(),
      age = Date.now() - reference.captured;
    if (
      reference.complete !== true ||
      !Number.isSafeInteger(reference.captured) ||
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
      watermark,
    };
  } catch {
    return { state: "stale" as const };
  }
}

async function readHousing(client: ReturnType<typeof remoteCatalog>) {
  if ((await client.capabilities()).role !== "housing")
    throw Error("Invalid role");
  const capture = await client.inventory();
  if (capture.watermark < 0) throw Error("Invalid watermark");
  const rows: RecordRow[] = capture.rows.map((item) => {
    const { page: id, listing, home, fields } = item;
    if (
      item.inactive !== false ||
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

  return { rows, watermark: capture.watermark };
}

// A Site adapter owns the revision, source and imported partition. Manual
// cards, private notes and other tasks are deliberately absent from the write.
type Selection = Guard & { origin: string; target: Target };
type Card = { home: string; sources: RecordRow[] };
type Import = {
  scope: string;
  generation: number;
  watermark: number;
  cards: Card[];
};
type State = { selection: Selection; imported?: Import };
export type HousingTrial = {
  access: Parameters<typeof remoteCatalog>[0];
  transport: typeof fetch;
  site: {
    read: () => Promise<State>;
    replaceImported: (expected: Selection, next: Import) => Promise<boolean>;
  };
};
type Parity = {
  expected: Selection;
  captured: number;
  watermark: number;
  digest: string;
};
const bound = (a: Target, b: Target) =>
  a.workspace === b.workspace &&
  a.installation === b.installation &&
  a.household === b.household &&
  a.epoch === b.epoch;
function same(a: Selection, b: Selection) {
  return (
    bound(a.target, b.target) &&
    a.origin === b.origin &&
    a.generation === b.generation &&
    a.source === b.source &&
    a.revision === b.revision
  );
}
function partitionScope({ origin, target }: Selection) {
  return fingerprint([
    origin,
    target.installation,
    target.household,
    target.workspace,
    target.epoch,
  ]);
}
async function startRun(
  { access, transport, site }: HousingTrial,
  source: Guard["source"],
) {
  const config = structuredClone(access);
  const { selection, imported } = structuredClone(await site.read());
  const { target, generation, revision } = selection;
  if (
    typeof transport !== "function" ||
    config.role !== "housing" ||
    config.origin !== selection.origin ||
    !bound(config.target, target) ||
    !Number.isSafeInteger(target.epoch) ||
    target.epoch < 1 ||
    ![target.workspace, target.household, target.installation].every(
      (v) => typeof v === "string" && v.length > 0,
    ) ||
    selection.source !== source ||
    (imported !== undefined &&
      (source !== "d1" ||
        imported.generation !== generation ||
        imported.scope !== (await partitionScope(selection)))) ||
    !Number.isSafeInteger(generation) ||
    generation < 1 ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    throw Error("Stale selection");
  async function guard() {
    const { selection: current } = await site.read();
    if (!same(selection, current)) throw Error("Selection changed");
    return selection;
  }
  return {
    selection,
    site,
    imported,
    guard,
    client: remoteCatalog(config, 202, transport),
  };
}
const stale = { state: "stale" } as const;

// Re-read both sources. A repeated reference or a changed watermark cannot
// establish parity even when the exposed fields happen to match.
export async function rehearseHousing(
  trial: HousingTrial,
  reference: () => Promise<Feed>,
  source: Guard["source"] = "notion",
) {
  try {
    const { selection, guard, client, imported } = await startRun(
      trial,
      source,
    );
    if (source === "d1" && !imported) return stale;
    let first: Parity | undefined;
    for (let pass = 0; pass < 2; pass++) {
      const current = structuredClone(await reference());
      const result = await remoteHousingShadow(client, current, guard);
      if (result.state !== "shadow") return stale;
      const { report, rows, watermark } = result;
      if (
        report.aliasesChanged ||
        report.missing ||
        report.extra ||
        Object.keys(report.fields).length
      )
        return { state: "different" as const, report };
      if (
        imported &&
        (imported.watermark !== watermark ||
          (await fingerprint(imported.cards)) !==
            (await fingerprint(cards(rows))))
      )
        return stale;
      const proof = {
        expected: selection,
        captured: current.captured,
        watermark,
        digest: await fingerprint(rows),
      };
      if (first) {
        if (
          current.captured <= first.captured ||
          Date.now() - first.captured > maxAge ||
          first.watermark !== watermark ||
          first.digest !== proof.digest
        )
          return stale;
        await guard();
        return { state: "equal" as const, proof: first };
      }
      first = proof;
    }
  } catch {
    return stale;
  }
  return stale;
}

function cards(rows: RecordRow[]) {
  index(rows);
  const groups = new Map<string, RecordRow[]>();
  for (const row of rows) {
    const group = groups.get(row.home) ?? [];
    group.push(row);
    groups.set(row.home, group);
  }
  return [...groups].map(([home, sources]) => ({ home, sources }));
}

// The existing job must atomically match the *entire* selection and bump
// revision once. An unknown write is reconciled by an independent read.
export async function scheduledHousing(trial: HousingTrial, parity?: Parity) {
  try {
    const began = Date.now();
    const { site, selection, imported, guard, client } = await startRun(
      trial,
      "d1",
    );
    const { rows, watermark } = await readHousing(client);
    const next: Import = {
      scope: await partitionScope(selection),
      generation: selection.generation,
      watermark,
      cards: cards(rows),
    };
    if (selection.revision >= Number.MAX_SAFE_INTEGER) return stale;
    if (!imported) {
      if (
        !parity ||
        parity.expected.source !== "notion" ||
        !same(selection, {
          ...parity.expected,
          generation: parity.expected.generation + 1,
          source: "d1",
        }) ||
        !Number.isSafeInteger(parity.captured) ||
        parity.captured > began ||
        Date.now() - parity.captured > maxAge ||
        parity.watermark !== watermark ||
        parity.digest !== (await fingerprint(rows))
      )
        return stale;
    } else {
      if (
        !Number.isSafeInteger(imported.watermark) ||
        imported.watermark < 0 ||
        watermark < imported.watermark
      )
        return stale;
      const before = imported.cards.flatMap((c) => c.sources);
      compare(before, rows);
      if (imported.watermark === watermark) {
        if ((await fingerprint(imported)) !== (await fingerprint(next)))
          return stale;
        await guard();
        if (Date.now() - began > maxAge) return stale;
        return { state: "unchanged" as const, revision: selection.revision };
      }
    }
    await guard();
    if (Date.now() - began > maxAge) return stale;
    const digest = await fingerprint(next);
    let uncertain = false;
    try {
      if (!(await site.replaceImported(structuredClone(selection), next)))
        return stale;
    } catch {
      uncertain = true;
    }
    const current = await site.read();
    if (
      !same(current.selection, {
        ...selection,
        revision: selection.revision + 1,
      }) ||
      !current.imported ||
      (await fingerprint(current.imported)) !== digest
    )
      return stale;
    return {
      state: "confirmed" as const,
      revision: current.selection.revision,
      reconciled: uncertain,
    };
  } catch {
    return stale;
  }
}
