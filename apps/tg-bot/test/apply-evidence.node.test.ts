import { createHash } from "node:crypto";
import { test, afterEach, expect, vi } from "vitest";
import { execute, makePlan } from "../scripts/apply-evidence.ts";
import { fieldStore, type FieldPatch } from "../src/field-store.ts";
import { scanProperties } from "../src/notion-schema.ts";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";

afterEach(() => vi.unstubAllGlobals());
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
function fixture(size = 1) {
  const observed = new Date().toISOString();
  const part = { points: 20, basis: "Independent fixture" };
  const records = Array.from({ length: size }, (_, i) => ({
    page: (i + 1).toString().repeat(32),
    listing: "idealista:" + (i + 1),
    observed,
    fields: ["Score", "Office car"],
    score: {
      observed,
      reference: "report",
      source: "external",
      rubric: "external-v1",
      condition: part,
      space: part,
      access: part,
      terms: part,
      value: 80,
    },
    origins: [
      {
        source: "operator",
        precision: "building",
        confirmed: true,
        point: { latitude: 0, longitude: 0 },
      },
    ],
    routes: {
      "Office car": {
        reference: "manual",
        observed,
        source: "measured",
        minutes: 30,
        access: true,
        parking: true,
        direction: "outbound",
        window: "08:00-09:00",
        mode: "car",
      },
    },
  }));
  const rows = records.map((item, i) => ({
    id: item.page,
    url: "https://example.test",
    parent: { data_source_id: "homes" },
    last_edited_time: observed,
    properties: {
      ...Object.fromEntries(
        Object.keys(scanProperties).map((name) => [name, { number: null }]),
      ),
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://www.idealista.com/inmueble/" + (i + 1) + "/" },
      "Listing ID": rich(item.listing),
      "First seen": { date: { start: observed } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rating: { number: 4 },
      Rent: { number: 900 },
      "Beach transit": { number: 15 },
    } as Apartment["properties"],
  }));
  const schema = Object.fromEntries(
    Object.entries({ ...scanProperties, Rating: "number" }).map(
      ([id, type]) => [id, { id, type }],
    ),
  );
  const calls: FieldPatch[] = [];
  const queue: unknown[] = [];
  const failures = new Set<string>();
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { body: string; method: string }) => {
      if (url.endsWith("data_sources/homes"))
        return Response.json({ id: "homes", properties: schema });
      if (url.includes("/query?"))
        return Response.json({
          results: url.includes("queue") ? queue : rows,
          has_more: false,
        });
      const row = rows.find((x) => url.endsWith("pages/" + x.id));
      if (!row) throw Error("unexpected");
      if (init.method === "PATCH") {
        const { properties } = JSON.parse(init.body);
        calls.push(properties);
        if (!failures.has(row.id)) Object.assign(row.properties, properties);
        throw Error("lost response");
      }
      return Response.json(row);
    },
  );
  const store = fieldStore(
    () => ({
      NOTION_SOURCE: "homes",
      VERIFICATION_SOURCE: "queue",
      START: "2020-01-01",
      SEARCH_POLICY: defaultPolicy,
    }),
    "fake",
  );
  const input = { version: 1 as const, records };
  const claims = new Set<string>();
  const run = async (
    plan: Awaited<ReturnType<typeof makePlan>>,
    exclusive = true,
    clock = Date.now,
  ) =>
    execute(
      store,
      input,
      plan,
      createHash("sha256").update(JSON.stringify(plan)).digest("hex"),
      exclusive,
      (key) => {
        if (claims.has(key)) throw Error("claimed");
        claims.add(key);
        return () => {};
      },
      clock,
    );
  return { rows, records, input, calls, queue, store, run, failures };
}
test("dry run, expired approval, missing exclusivity, timeout and replay", async () => {
  const { store, input, run, calls } = fixture();
  const plan = await makePlan(store, input);
  expect(plan.changes[0]).toMatchObject({ after: [], potentialDelivery: true });
  expect((await run(plan, false)).skipped).toBe(1);
  expect((await run(plan, true, () => plan.issued + 301000)).skipped).toBe(1);
  await expect(
    execute(store, input, plan, "wrong", true, () => () => {}),
  ).rejects.toThrow("Refresh");
  expect(calls).toEqual([]);
  expect((await run(plan)).applied).toBe(1);
  expect((await run(plan)).unchanged).toBe(1);
  expect(calls).toEqual([
    { Score: { number: 80 }, "Office car": { number: 30 } },
  ]);
});
test.each(["Rent", "Rating", "Office car"])(
  "refuses drift in %s",
  async (key) => {
    const { store, input, run, calls, rows } = fixture();
    const plan = await makePlan(store, input);
    rows[0].properties[key] = { number: 3 };
    expect((await run(plan)).conflicted).toBe(1);
    expect(calls).toEqual([]);
  },
);
test("stale measurements and new withdrawals cannot be applied", async () => {
  const { store, input, run, calls, queue, records } = fixture();
  const item = records[0],
    route = item.routes["Office car"];
  route.observed = "2020-01-01T00:00:00.000Z";
  await expect(makePlan(store, input)).rejects.toThrow("Refresh");
  route.observed = item.observed;
  const plan = await makePlan(store, input);
  queue.push({
    created_time: item.observed,
    properties: {
      Apartment: rich(item.page),
      Batch: rich("abc"),
      Request: { title: [{ plain_text: "abc:" + item.page }] },
      "Listing ID": rich(item.listing),
      State: { select: { name: "Done" } },
      Result: rich(
        'Withdrawn\nRS2:{"r":[],"original":{"rent":900,"available":false}}',
      ),
    },
  });
  expect((await run(plan)).conflicted).toBe(1);
  expect(calls).toEqual([]);
});
test("uncertain partial batch stops and an unresolved claim blocks retry", async () => {
  const { store, input, run, calls, failures, records } = fixture(2);
  const plan = await makePlan(store, input);
  failures.add(records[1].page);
  expect(await run(plan)).toMatchObject({ applied: 1, uncertain: 1 });
  expect(await run(plan)).toMatchObject({ unchanged: 1, skipped: 1 });
  expect(calls).toHaveLength(2);
});
