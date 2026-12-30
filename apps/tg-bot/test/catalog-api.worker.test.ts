import { binding, field, rentalColumn } from "@rentswoop/housing/enrichment";
import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import api from "../src/catalog-api.ts";
import {
  catalogPath,
  execute,
  type CatalogStore,
  type Page,
} from "../lib/catalog-api.ts";
import migration from "../migrations/0001_catalog.sql?raw";
import index from "../migrations/0003_catalog_watermark.sql?raw";
import { persist, readPage } from "../src/catalog.ts";
const db = (env as { DB: D1Database }).DB;
const origin = "https://trial.example.test";
const target = {
  workspace: "local",
  epoch: 1,
  installation: "test",
  household: "test",
};
const c = { ...target, db };
const read = { op: "read", after: "" } as const;
const token = (i: number) => "rsc1_" + i.toString(16).padStart(64, "0");
const id = (n: number) => n.toString(16).padStart(32, "0");
const date = "2026-01-02";
const base = { page: id(1), listing: "idealista:1" };
const intake = {
  ...base,
  op: "intake",
  expected: 0,
  replay: "one",
  source: {
    title: "Example",
    created: date,
    edited: date,
    firstSeen: null,
    url: "https://www.idealista.com/inmueble/1/",
    rent: 1250,
  },
} as const;
async function setup() {
  await db.exec(
    migration.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim(),
  );
  await db.exec(index.trim());
  for (const name of ["reviews", "listings", "events", "control"])
    await db.exec("DELETE FROM catalog_" + name);
  await db.exec(
    "INSERT INTO catalog_control(workspace,mode) VALUES('local','d1')",
  );
  const grants = await Promise.all(
    [
      "housing",
      "operator",
      "mail",
      "photo",
      "reviewer",
      "reviewer",
      "analysis",
      "enrichment",
    ].map(async (role, i) => {
      const bytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(token(i)),
      );
      return {
        actor: "actor" + i,
        role,
        digest: Array.from(new Uint8Array(bytes), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
        expires: Date.now() + 60000,
        revoked: false,
      };
    }),
  );
  const cfg = { ...target, origin, ratingProperty: "My rating", grants };
  const send = (
    i: number,
    command: unknown,
    scope = target,
    secret: string | null = JSON.stringify(cfg),
    shadow = false,
  ) =>
    api.fetch(
      new Request(origin + catalogPath, {
        method: "POST",
        headers: {
          ...(shadow ? { "x-catalog-mode": "shadow" } : {}),
          authorization: "Bearer " + token(i),
          "content-type": "application/json",
        },
        body: JSON.stringify({ target: scope, command }),
      }),
      { CATALOG_DB: db, CATALOG_TRIAL: secret ?? undefined },
    );
  return { send, cfg };
}
test("private route fences disabled, foreign, expired, revoked and stale requests including readiness", async () => {
  const { send, cfg } = await setup();
  const probe = { op: "capabilities" };
  expect((await send(0, probe, target, null)).status).toBe(404);
  expect((await send(9, read)).status).toBe(401);
  for (const key of ["household", "workspace", "installation"]) {
    const scope = { ...target, [key]: "foreign" };
    expect((await send(0, read, scope)).status).toBe(403);
    expect((await send(2, intake, scope)).status).toBe(403);
  }
  expect((await send(2, intake, { ...target, epoch: 2 })).status).toBe(409);
  expect((await send(0, { op: "queue" })).status).toBe(403);
  expect((await send(0, intake)).status).toBe(403);
  expect((await send(0, { op: "receipt", replay: "one" })).status).toBe(403);
  expect((await send(1, { op: "read", after: id(1) })).status).toBe(400);
  expect(
    (await send(1, { op: "notes", notes: "x".repeat(66000) })).status,
  ).toBe(413);
  expect(
    (await send(2, { ...intake, source: { ...intake.source, Stage: "New" } }))
      .status,
  ).toBe(400);
  expect(await (await send(1, probe)).json()).toMatchObject({
    ratingProperty: "My rating",
  });
  const result = await send(0, probe);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toMatchObject({
    role: "housing",
    operations: ["read"],
    projection: false,
    receipts: false,
  });
  cfg.grants[0].revoked = true;
  cfg.grants[1].expires = 0;
  expect((await send(0, probe)).status).toBe(401);
  expect((await send(1, probe)).status).toBe(401);
  expect(await readPage(c, id(1))).toBeNull();
  await db.exec("UPDATE catalog_control SET mode='paused'");
  expect((await send(2, intake)).status).toBe(409);
  cfg.ratingProperty = "Rent";
  expect((await send(2, probe)).status).toBe(503);
});
test("operator receipts survive response loss, protect custom ratings, and enforce private edit ownership", async () => {
  const { send } = await setup();
  await send(2, intake);
  const receipt = { page: base.page, replay: "one", version: 1 };
  expect(
    await (await send(2, { op: "receipt", replay: "one" })).json(),
  ).toEqual({ receipt });
  expect(await (await send(2, intake)).json()).toEqual({ receipt });
  expect(
    (
      await send(2, {
        ...intake,
        source: { ...intake.source, title: "Changed" },
      })
    ).status,
  ).toBe(409);
  expect(
    await (await send(1, { op: "receipt", replay: "one" })).json(),
  ).toEqual({ receipt: null });
  const notes = {
    ...base,
    op: "notes",
    notes: "private",
    expected: 1,
    replay: "note",
  };
  expect((await send(2, notes)).status).toBe(403);
  expect((await send(1, notes)).status).toBe(200);
  expect((await send(1, { ...notes, replay: "conflict" })).status).toBe(409);
  expect(
    (
      await send(1, {
        ...base,
        expected: 2,
        replay: "rating",
        op: "rate",
        rating: 5,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(1, {
        ...base,
        expected: 3,
        replay: "stage",
        op: "stage",
        stage: "Review",
      })
    ).status,
  ).toBe(200);
  const photo = {
    ...base,
    expected: 4,
    replay: "photo",
    op: "photo",
    url: "https://img1.idealista.com/blur/abc.jpg",
  };
  expect((await send(3, photo)).status).toBe(200);
  expect(
    (await send(3, { ...photo, expected: 5, replay: "other" })).status,
  ).toBe(409);
  expect(await (await send(1, read)).json()).toMatchObject({
    items: [
      {
        version: 5,
        fields: {
          "My rating": 5,
          Notes: "private",
          Stage: "Review",
          "Photo URL": photo.url,
        },
      },
    ],
  });
  expect(await (await send(0, read)).text()).not.toMatch(
    /private|rating|Photo URL|properties/,
  );
});
test("Housing reads a consistent second page and rejects drift and competing reviewers", async () => {
  const { send } = await setup();
  await send(2, intake);
  const seed = (await readPage(c, id(1)))!.row;
  for (let n = 2; n <= 21; n++)
    await persist(
      c,
      {
        row: {
          ...seed,
          id: id(n),
          properties: {
            ...seed.properties,
            URL: { url: "https://www.idealista.com/inmueble/" + n + "/" },
            "Listing ID": { rich_text: [{ plain_text: "idealista:" + n }] },
          },
        },
        actor: "seed",
        expected: 0,
        replay: String(n),
      },
      false,
      "d1",
    );
  const page = await (await send(0, read)).json<Page>();
  expect(page.items).toHaveLength(20);
  expect(
    await (await send(0, { ...read, exact: id(21) })).json(),
  ).toMatchObject({ total: 1, after: null, items: [{ page: id(21) }] });
  const next = { op: "read", after: page.after, watermark: page.watermark };
  expect(await (await send(0, next)).json()).toMatchObject({
    items: [{ page: id(21) }],
    total: 21,
    after: null,
  });
  const alias = {
    ...base,
    expected: 1,
    replay: "alias",
    op: "alias",
    home: id(2),
    proof: "confirmed-unit",
  };
  expect((await send(1, alias)).status).toBe(200);
  expect((await send(0, next)).status).toBe(409);
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  await persist(
    c,
    {
      actor: "seed",
      expected: 0,
      replay: "queue",
      row: {
        ...seed,
        id: id(22),
        properties: {
          Request: { title: [{ plain_text: "batch:" + base.page }] },
          Batch: rich("batch"),
          Apartment: rich(base.page),
          "Listing ID": rich(base.listing),
          State: { select: { name: "Queued" } },
        },
      },
    },
    true,
    "d1",
  );
  const claim = {
    ...base,
    page: id(22),
    op: "claim",
    expected: 1,
    replay: "claim",
  };
  expect((await send(4, claim)).status).toBe(200);
  expect((await send(5, claim)).status).toBe(409);
  const queue = { op: "queue", after: "" };
  const data = await (await send(1, queue)).json<Page>();
  const owner = data.items[0].owner;
  expect(owner).toBeTruthy();
  expect(await (await send(4, queue)).text()).not.toContain("owner");
  expect(
    (await send(1, { ...claim, op: "recover", owner, expected: 2 })).status,
  ).toBe(200);
  expect((await send(5, { ...claim, expected: 3 })).status).toBe(200);
  expect(
    (
      await send(5, {
        ...claim,
        op: "complete",
        expected: 4,
        result: "Unable to inspect",
        state: "Failed",
        replay: "complete",
      })
    ).status,
  ).toBe(200);
  expect(await (await send(5, queue)).json()).toMatchObject({
    items: [{ fields: { State: "Failed" }, version: 5 }],
  });
});
test("storage-independent contract uses the same receipt and rejects unauthorized operations before I/O", async () => {
  const store: CatalogStore = {
    page: vi.fn<CatalogStore["page"]>(async () => ({
      items: [],
      total: 0,
      watermark: 0,
      after: null,
    })),
    apply: vi.fn<CatalogStore["apply"]>(async () => 1),
    receipt: async () => null,
  };
  await expect(execute(store, "housing", intake)).rejects.toMatchObject({
    status: 403,
  });
  expect(store.apply).not.toHaveBeenCalled();
  expect(await execute(store, "housing", read)).toMatchObject({ total: 0 });
  expect(await execute(store, "mail", intake)).toEqual({
    receipt: { page: base.page, replay: "one", version: 1 },
  });
});
test("analysis grant can read inventory and evidence without writes, owners or receipts", async () => {
  const { send } = await setup();
  expect((await send(2, intake)).status).toBe(200);
  expect((await send(6, read)).status).toBe(200);
  expect((await send(6, { op: "queue", after: "" })).status).toBe(200);
  expect((await send(6, intake)).status).toBe(403);
  expect((await send(6, { op: "receipt", replay: "one" })).status).toBe(403);
  expect(await (await send(6, { op: "capabilities" })).json()).toMatchObject({
    operations: ["read", "queue"],
    receipts: false,
  });
});

test("enrichment writes only supported gaps with a current review watermark and preserves operator fields", async () => {
  const { send } = await setup();
  const now = Date.now(),
    first = new Date(now - 3600000).toISOString();
  await send(2, intake);
  const original = (await readPage(c, base.page))!.row;
  const row = {
    ...original,
    properties: {
      ...original.properties,
      "First seen": { date: { start: first } },
      Garage: { select: { name: "Included" } },
      Fees: { number: 45 },
      Parking: { number: null },
      Notes: { rich_text: [{ plain_text: "operator" }] },
      [rentalColumn]: { rich_text: [] },
    },
  };
  // First seen is immutable. Seed the complete imported page directly in the isolated fixture.
  await db.exec("DELETE FROM catalog_listings;\nDELETE FROM catalog_events");
  await persist(
    c,
    { actor: "shadow", replay: "seed", row, expected: 0 },
    false,
    "d1",
  );
  const watermark = async () =>
    (await db
      .prepare("SELECT max(seq) AS n FROM catalog_events")
      .first<number>("n"))!;
  const estimate = {
    version: 1,
    ...base,
    at: now,
    first,
    rent: 1250,
    binding: binding(row),
    place: {
      precision: "building",
      name: "Sample",
      source: "Municipal",
      input: "address",
      radius: 0,
      latitude: 41.39,
      longitude: 2.16,
    },
    rides: { office: { low: 12, high: 22, path: [] } },
  };
  const command = {
    ...base,
    op: "enrich",
    costs: { Parking: 0 },
    text: JSON.stringify(estimate),
    watermark: await watermark(),
    expected: 1,
    replay: "estimate",
  };
  expect((await send(6, command)).status).toBe(403);
  expect((await send(7, { op: "queue", after: "" })).status).toBe(403);
  expect((await send(7, { ...command, costs: { Rent: 500 } })).status).toBe(
    400,
  );
  for (const patch of [
    { costs: { Fees: 0 } },
    { costs: { Parking: 80 } },
    { watermark: 999 },
    { text: "{}" },
  ])
    expect((await send(7, { ...command, ...patch })).status).toBe(409);
  const receipt = {
    receipt: { page: base.page, replay: "estimate", version: 2 },
  };
  expect(await (await send(7, command)).json()).toEqual(receipt);
  expect(await (await send(7, command)).json()).toEqual(receipt);
  const updated = (await readPage(c, base.page))!.row;
  expect(updated.properties.Parking.number).toBe(0);
  expect(updated.properties.Fees.number).toBe(45);
  expect(field(updated, "Notes")).toBe("operator");
  expect(field(updated, rentalColumn)).toBe(command.text);
  expect(updated.properties["Office car"]).toBeUndefined();
  expect(await (await send(7, read)).text()).not.toContain("operator");
  const renewal = {
    ...command,
    costs: {},
    replay: "renew",
    expected: 2,
    watermark: await watermark(),
    text: JSON.stringify({ ...estimate, at: Date.now() }),
  };
  expect((await send(7, renewal)).status).toBe(200);
  const snapshot = (await readPage(c, base.page))!.row;
  snapshot.properties[rentalColumn] = { rich_text: [{ plain_text: "manual" }] };
  await persist(
    c,
    { actor: "operator", replay: "manual", row: snapshot, expected: 3 },
    false,
    "d1",
  );
  expect(
    (
      await send(7, {
        ...renewal,
        expected: 4,
        replay: "manual",
        watermark: await watermark(),
      })
    ).status,
  ).toBe(409);
  await expect(
    persist(
      c,
      {
        actor: "writer",
        replay: "stale",
        row: snapshot,
        expected: 4,
        watermark: 1,
      },
      false,
      "d1",
    ),
  ).rejects.toThrow("Conflict");
  expect(field((await readPage(c, base.page))!.row, rentalColumn)).toBe(
    "manual",
  );
});

test("shadow comparisons require an explicit read-only host, caller and storage mode", async () => {
  const { send, cfg } = await setup();
  const shadow = {
    ...cfg,
    shadowOnly: true,
    grants: [cfg.grants[0], cfg.grants[6]],
  };
  const secret = JSON.stringify(shadow);
  expect((await send(0, read, target, secret, true)).status).toBe(409);
  await db.exec("UPDATE catalog_control SET mode='shadow'");
  expect((await send(0, read, target, secret)).status).toBe(409);
  expect(
    (
      await send(
        0,
        read,
        target,
        JSON.stringify({ ...cfg, shadowOnly: true }),
        true,
      )
    ).status,
  ).toBe(503);
  expect((await send(0, read, target, secret, true)).status).toBe(200);
  expect(
    (await send(6, { op: "queue", after: "" }, target, secret, true)).status,
  ).toBe(200);
  expect(
    (await send(0, { op: "queue", after: "" }, target, secret, true)).status,
  ).toBe(403);
  expect((await send(6, intake, target, secret, true)).status).toBe(403);
  expect((await send(2, intake, target, secret, true)).status).toBe(401);
  await db.exec("UPDATE catalog_control SET mode='paused'");
  expect((await send(6, read, target, secret, true)).status).toBe(409);
});
