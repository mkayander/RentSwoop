import { test, expect, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enrichmentSession } from "../scripts/catalog-enrichment.ts";

test("private enrichment plan binds approval, backup, current household and interrupted replay", async () => {
  const root = mkdtempSync(join(tmpdir(), "rs-plan-")),
    path = join(root, "backup.json");
  const now = Date.now(),
    token = "rsc1_" + "2".repeat(64),
    origin = "https://catalog.example.test";
  const choice = { mode: "d1" as const, epoch: 1, workspace: "trial" };
  const prepare = () => enrichmentSession(choice, path);
  const page = "a".repeat(32);
  const before = {
    page,
    home: page,
    listing: "demo:one",
    inactive: false,
    version: 1,
    created: "2026-03-01",
    edited: "2026-03-01",
    fields: { Parking: null, Fees: 123 },
  };
  let lost = true,
    corrupt = false;
  const keys: string[] = [];
  try {
    vi.stubEnv("RENTSWOOP_ENRICHMENT_TOKEN", token);
    vi.stubEnv("RENTSWOOP_CATALOG_ORIGIN", origin);
    vi.stubEnv("RENTSWOOP_HOUSEHOLD", "test");
    vi.stubEnv("RENTSWOOP_INSTALLATION", "demo");
    vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
      expect(url).toBe(origin + "/api/catalog/v1");
      const { command } = JSON.parse(opts.body as string);
      if (command.op === "capabilities")
        return Response.json({
          version: 1,
          role: "enrichment",
          operations: ["read", "enrich"],
          pageSize: 20,
          receipts: true,
          projection: false,
        });
      if (command.op === "read")
        return Response.json({
          total: 1,
          items: [
            keys.length
              ? { ...before, version: 2, fields: { Parking: corrupt ? 40 : 0 } }
              : before,
          ],
          after: null,
        });
      if (command.op === "enrich") {
        keys.push(command.replay);
        if (lost) {
          lost = false;
          throw Error("lost");
        }
      }
      return Response.json({
        receipt: { page, version: 2, replay: command.replay },
      });
    });
    const edit = {
      op: "enrich" as const,
      text: null,
      costs: { Parking: 0 },
      watermark: 1,
    };
    await expect(
      prepare().prepare(before, { ...edit, costs: { Fees: 0 } }, now),
    ).rejects.toThrow("projection");
    const plan = await prepare().prepare(before, edit, now);
    expect(statSync(path).mode & 0o077).toBe(0);
    const raw = readFileSync(path, "utf8");
    expect(JSON.parse(raw).before).toEqual(before);
    expect(raw).not.toContain(token);
    await expect(prepare().prepare(before, edit, now)).rejects.toThrow(
      /EEXIST/,
    );
    const apply = () => prepare().apply(plan.confirmation, now);
    await expect(
      prepare().apply(plan.confirmation, now + 900001),
    ).rejects.toThrow("expired");
    vi.stubEnv("RENTSWOOP_HOUSEHOLD", "foreign");
    await expect(apply()).rejects.toThrow("approval");
    vi.stubEnv("RENTSWOOP_HOUSEHOLD", "test");
    expect(keys).toEqual([]);
    await expect(apply()).rejects.toThrow("unknown");
    expect(await apply()).toMatchObject({ verified: 1, version: 2 });
    expect(
      await prepare().apply(plan.confirmation, now + 900001, true),
    ).toMatchObject({ mode: "check", verified: 1 });
    expect(keys).toEqual([keys[0], keys[0]]);
    corrupt = true;
    await expect(apply()).rejects.toThrow("readback");
    writeFileSync(path, raw + " ");
    await expect(apply()).rejects.toThrow("approval");
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(root, { recursive: true });
  }
});
vi.mock("../scripts/assistant.ts", () => ({
  liveProfile: () => ({
    CATALOG_SELECTION: { mode: "d1", workspace: "trial", epoch: 2 },
  }),
}));
vi.mock("../scripts/geocoder.ts", () => ({
  loadGeocoder: async () => ({
    exact: () => null,
    street: () => null,
    area: () => null,
  }),
}));
test("the selected CLI builds a real cost proposal with both scoped grants and never contacts Notion", async () => {
  const root = mkdtempSync(join(tmpdir(), "rs-cli-")),
    path = join(root, "plan.json"),
    origin = "https://catalog.example.test";
  const page = "b".repeat(32),
    listing = "idealista:1",
    first = new Date(Date.now() - 60000).toISOString();
  const item = {
    page,
    home: page,
    listing,
    version: 1,
    created: first,
    edited: first,
    inactive: false,
    fields: {
      "Listing ID": listing,
      Apartment: "Example",
      URL: "https://www.idealista.com/inmueble/1/",
      Rent: 1250,
      Fees: null,
      Parking: null,
      Garage: "Included",
      "First seen": first,
      Stage: "New",
      Check: "Pending",
    },
  };
  try {
    vi.stubEnv("HOME", root);
    mkdirSync(join(root, ".config", "rentswoop"), {
      recursive: true,
      mode: 0o700,
    });
    vi.stubEnv("RENTSWOOP_ENRICHMENT_TOKEN", "rsc1_" + "2".repeat(64));
    vi.stubEnv("RENTSWOOP_ANALYSIS_TOKEN", "rsc1_" + "1".repeat(64));
    vi.stubEnv("RENTSWOOP_CATALOG_ORIGIN", origin);
    vi.stubEnv("RENTSWOOP_HOUSEHOLD", "test");
    vi.stubEnv("RENTSWOOP_INSTALLATION", "demo");
    vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
      expect(url).toBe(origin + "/api/catalog/v1");
      const { command } = JSON.parse(opts.body as string);
      const write = (
        opts.headers as Record<string, string>
      ).authorization.endsWith("2");
      if (command.op === "capabilities")
        return Response.json({
          version: 1,
          role: write ? "enrichment" : "analysis",
          operations: ["read", write ? "enrich" : "queue"],
          ratingProperty: "Rating",
          pageSize: 20,
          receipts: write,
          projection: false,
        });
      if (command.op === "read")
        return Response.json({
          total: 1,
          items: [item],
          after: null,
          watermark: 7,
        });
      if (command.op === "queue" && !write)
        return Response.json({
          total: 0,
          items: [],
          after: null,
          watermark: 7,
        });
      throw Error("Unexpected request");
    });
    const { runEnrichment } = await import("../scripts/enrich.ts");
    const result = await runEnrichment([
      "--live",
      "--prepare-d1",
      path,
      "--page",
      page,
    ]);
    expect(result).toMatchObject({
      source: "d1",
      mode: "preview",
      planned: 1,
      approval: { fields: ["Parking"], expected: 1 },
    });
    expect(JSON.parse(readFileSync(path, "utf8")).edit).toMatchObject({
      page,
      listing,
      costs: { Parking: 0 },
      watermark: 7,
      expected: 1,
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(root, { recursive: true });
  }
});
