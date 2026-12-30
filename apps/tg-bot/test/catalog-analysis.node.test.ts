import type * as FS from "node:fs";
import { test, expect, vi, afterEach } from "vitest";
import { assistant, liveProfile } from "../scripts/assistant.ts";
import { atlasSource, snapshot } from "../scripts/atlas.ts";
import { runEnrichment } from "../scripts/enrich.ts";
import { readAnalysis } from "../scripts/catalog-analysis.ts";
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof FS>()),
  existsSync: () => false,
  readFileSync: () =>
    JSON.stringify({
      vars: {
        CATALOG_SELECTION: { workspace: "demo", epoch: 2, mode: "d1" },
        START: "2026-01-01",
      },
    }),
}));
vi.mock("../scripts/geocoder.ts", () => ({
  loadGeocoder: async () => ({
    exact: () => null,
    area: () => null,
    street: () => null,
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const now = Date.parse("2026-03-02");
const page = "a".repeat(32),
  listing = "idealista:100";
const item = {
  page,
  listing,
  home: page,
  version: 1,
  inactive: false,
  created: "2026-03-01",
  edited: "2026-03-01",
  fields: {
    Apartment: "Example",
    "Listing ID": listing,
    URL: "https://www.idealista.com/inmueble/100/",
    "First seen": "2026-03-01",
    Rent: 1200,
    Fees: null,
    Parking: null,
    Beds: 2,
    Stage: "New",
    Check: "Verified",
    Score: 95,
    "Office transit": 10,
    "Beach transit": 10,
    Rating: 5,
  },
};
function fixture(drift = false) {
  vi.stubEnv("RENTSWOOP_ANALYSIS_TOKEN", "rsc1_" + "1".repeat(64));
  vi.stubEnv("RENTSWOOP_CATALOG_ORIGIN", "https://catalog.example.test");
  vi.stubEnv("RENTSWOOP_HOUSEHOLD", "test");
  vi.stubEnv("RENTSWOOP_INSTALLATION", "test");
  const mock = vi.fn<(url: string, opts: RequestInit) => Promise<Response>>(
    async (url, opts) => {
      expect(url).toBe("https://catalog.example.test/api/catalog/v1");
      const { target, command } = JSON.parse(opts.body as string);
      expect(target).toEqual({
        workspace: "demo",
        epoch: 2,
        household: "test",
        installation: "test",
      });
      if (command.op === "capabilities")
        return Response.json({
          version: 1,
          role: "analysis",
          ratingProperty: "Rating",
          operations: ["read", "queue"],
          pageSize: 20,
          receipts: false,
          projection: false,
        });
      if (command.op === "read")
        return Response.json({
          watermark: 3,
          total: 1,
          items: [item],
          after: null,
        });
      if (command.op === "queue")
        return Response.json({
          watermark: drift ? 4 : 3,
          total: 0,
          items: [],
          after: null,
        });
      throw Error("Unexpected operation");
    },
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}
test("D1 analysis powers local Atlas and assistant while holding legacy writers", async () => {
  const mock = fixture();
  expect(() => liveProfile()).toThrow("Hold all writes");
  const config = liveProfile(true).CATALOG_SELECTION!;
  expect(
    (await readAnalysis(config, undefined, now)).rows[0].properties.Fees.number,
  ).toBeNull();
  const data = await assistant(["status", "--live"], now);
  expect(data.source).toBe("d1");
  const atlas = await snapshot(true, "k".repeat(32), now);
  expect(atlas.homes[0].monthly).toMatchObject({
    rent: 1200,
    fees: null,
    parking: null,
  });
  expect(await runEnrichment(["--live"])).toMatchObject({
    mode: "preview",
    source: "d1",
    writeEnabled: false,
    active: 1,
  });
  await expect(runEnrichment(["--live", "--apply"])).rejects.toThrow(
    "D1 preview only",
  );
  await expect(runEnrichment(["--live", "--upgrade"])).rejects.toThrow(
    "D1 preview only",
  );
  expect(mock).toHaveBeenCalledTimes(12);
});
test("drift and missing credentials fail closed without Notion", async () => {
  const mock = fixture(true);
  await expect(
    readAnalysis(liveProfile(true).CATALOG_SELECTION!, "Another rating"),
  ).rejects.toThrow("Rating mismatch");
  mock.mockClear();
  await expect(snapshot(true, "k".repeat(32), now)).rejects.toThrow(
    "Catalog drift",
  );
  vi.stubEnv("RENTSWOOP_ANALYSIS_TOKEN", "");
  await expect(assistant(["status", "--live"], now)).rejects.toThrow(
    "D1 catalog unavailable",
  );
  expect(mock).toHaveBeenCalledTimes(3);
});

test("D1 photo scope is checked without a Notion read and a changed household ends the listener", async () => {
  const mock = fixture();
  const guard = atlasSource("k".repeat(32));
  await guard.authorizePhoto();
  expect(mock).toHaveBeenCalledTimes(1);
  mock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(guard.authorizePhoto()).rejects.toThrow("403");
  vi.stubEnv("RENTSWOOP_HOUSEHOLD", "other");
  await expect(guard.authorizePhoto()).rejects.toThrow("Atlas source changed");
  vi.stubEnv("RENTSWOOP_HOUSEHOLD", "test");
  expect(() => guard.check()).toThrow("Atlas source changed");
  expect(mock).toHaveBeenCalledTimes(2);
});
