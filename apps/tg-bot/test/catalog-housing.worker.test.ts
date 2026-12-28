import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import migration from "../migrations/0001_catalog.sql?raw";
import { catalogCall, type Grant } from "../src/catalog-client.ts";
import { persist, type SourcePage } from "../src/catalog.ts";
import { housingShadow, housingFields } from "../scripts/catalog-housing.ts";

async function setup(workspace: string) {
  const db = (env as { DB: D1Database }).DB;
  await db.exec(
    migration.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
  );
  await db
    .prepare("INSERT INTO catalog_control(workspace,mode) VALUES(?,'d1')")
    .bind(workspace)
    .run();
  const target = { workspace, epoch: 1 };
  const grant: Grant = {
    workspace,
    actor: "site",
    inventory: "housing",
    operations: new Set(["read"]),
  };
  const c = { db, ...target };
  const auth = vi.fn<() => Promise<Grant>>(async () => grant);
  const read = (input: Parameters<typeof catalogCall>[3]) =>
    catalogCall(c, auth, "synthetic", input);
  const rows: Parameters<typeof housingShadow>[1]["rows"] = [];
  const id = (n: number) => n.toString(16).padStart(32, "0");
  const date = "2026-04-04";
  for (let i = 1; i <= 21; i++) {
    const row: SourcePage = {
      id: id(i),
      url: "",
      created_time: date,
      last_edited_time: date,
      properties: {
        "Listing ID": { rich_text: [{ plain_text: "demo:" + i }] },
        Apartment: { title: [{ plain_text: "Unit " + i }] },
        URL: { url: "https://example.test/building" },
        "First seen": { date: { start: date } },
        Checked: { date: { start: date } },
        Stage: { select: { name: "New" } },
        Check: { select: { name: "Pending" } },
        Notes: { rich_text: [{ plain_text: "private" }] },
        Pets: { select: { name: "Yes" } },
        Fees: { number: null },
        Parking: { number: 0 },
        Rent: { number: 1500 },
        Beds: { number: 2 },
        Built: { number: 90 },
        Useful: { number: 77 },
        "Office transit": { number: 25 },
      },
    };
    const home = i === 21 ? id(1) : row.id;
    await persist(
      c,
      { row, home, actor: "seed", expected: 0, replay: String(i) },
      false,
      "d1",
    );
    rows.push({
      id: row.id,
      home,
      listing: "demo:" + i,
      fields: housingFields(row),
    });
  }
  const state = {
    source: "notion" as "d1" | "notion",
    revision: 8,
    generation: 1,
  };
  const reference = { rows, complete: true, captured: Date.now() };
  const run = (reader: Parameters<typeof housingShadow>[2] = read) =>
    housingShadow(target, reference, reader, async () => state);
  return { auth, grant, read, run, reference, state, target, c };
}

test("housing shadows two scoped pages, retains independent units, aliases and unknowns without dashboard writes", async () => {
  const { auth, grant, read, run, reference, target } = await setup("housing");
  const original = structuredClone(reference);
  const result = await run();
  expect(auth).toHaveBeenCalledTimes(2);
  expect(result.state).toBe("shadow");
  expect(result.report).toEqual({
    extra: 0,
    missing: 0,
    aliases: 1,
    previousAliases: 1,
    aliasesChanged: 0,
    fields: {},
  });
  expect(result.rows?.[0].fields).toMatchObject({
    stage: "New",
    check: "Pending",
    checked: "2026-04-04",
    rent: 1500,
    fees: null,
    parking: 0,
    pets: "Yes",
    officeTransit: 25,
    beachTransit: null,
    beds: 2,
    built: 90,
    useful: 77,
  });
  expect(new Set(result.rows?.map((x) => x.home)).size).toBe(20);
  expect(await run()).toEqual(result);
  expect(reference).toEqual(original);
  reference.rows[0].fields.stage = "History";
  reference.rows[0].fields.check = "Verified";
  reference.rows[0].fields.parking = null;
  reference.rows.splice(1, 1);
  reference.rows.push({
    ...original.rows[1],
    id: "old",
    home: "old",
    listing: "removed",
  });
  expect((await run()).report).toMatchObject({
    missing: 1,
    extra: 1,
    fields: { stage: 1, check: 1, parking: 1 },
  });
  const query = { ...target, op: "read" as const, after: "" };
  expect(JSON.stringify(await read(query))).not.toContain("private");
  await expect(read({ ...query, workspace: "foreign" })).rejects.toThrow(
    "Denied",
  );
  await expect(read({ ...query, epoch: 2 })).rejects.toThrow("Fenced");
  grant.operations = new Set(["read", "queue"]);
  await expect(read({ ...query, op: "queue" })).rejects.toThrow("Denied");
  await expect(read(query)).rejects.toThrow("Denied");
});

test("incomplete or changing snapshots cannot return a partial replacement", async () => {
  const { read, run, reference, state, c } = await setup("housing-failure");
  const stale = { state: "stale" };
  expect(
    await run(async (q) => {
      const page = await read(q);
      if (typeof page === "number") throw Error("Expected read");
      return { ...page, after: null };
    }),
  ).toEqual(stale);
  expect(
    await run(async (q) => {
      const page = await read(q);
      if (
        typeof page === "number" ||
        !("watermark" in page) ||
        page.watermark === undefined
      )
        throw Error("Expected capture");
      return q.after ? { ...page, watermark: page.watermark + 1 } : page;
    }),
  ).toEqual(stale);
  expect(
    await run(async (q) => {
      if (q.after) throw Error("private");
      return read(q);
    }),
  ).toEqual(stale);
  expect(
    await run(async (q) => {
      state.revision++;
      return read(q);
    }),
  ).toEqual(stale);
  expect(
    await run(async (q) => {
      state.source = "d1";
      return read(q);
    }),
  ).toEqual(stale);
  expect(
    await run(async (q) => {
      if (q.after)
        await c.db
          .prepare("UPDATE catalog_control SET epoch=2 WHERE workspace=?")
          .bind(c.workspace)
          .run();
      return read(q);
    }),
  ).toEqual(stale);
  reference.complete = false;
  expect(await run()).toEqual(stale);
});
