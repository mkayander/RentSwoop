import { remoteHousingShadow } from "../scripts/catalog-housing.ts";
import { test, expect, vi } from "vitest";
import { remoteCatalog } from "../scripts/catalog-remote.ts";
import { execute, type CatalogStore } from "../lib/catalog-api.ts";

const access = {
  origin: "https://trial.example.test",
  token: "rsc1_" + "b".repeat(64),
  role: "operator" as const,
  target: {
    installation: "local",
    workspace: "local",
    household: "local",
    epoch: 1,
  },
};
const edit = {
  op: "stage",
  stage: "Review",
  expected: 1,
  replay: "stage",
  page: "a".repeat(32),
  listing: "demo:example",
} as const;
const receipt = { page: edit.page, replay: edit.replay, version: 2 };
const store: CatalogStore = {
  async page() {
    return {
      total: 1,
      items: [
        {
          ...receipt,
          listing: edit.listing,
          fields: { Stage: "Review" },
          home: edit.page,
          inactive: false,
          created: "2026-01-01",
          edited: "2026-01-01",
        },
      ],
      after: null,
      watermark: 7,
    };
  },
  async apply() {
    return 2;
  },
  async receipt() {
    return receipt;
  },
};
test("operator confirms receipt and current row, retains the edit on budget, permission loss, throttle or drift", async () => {
  const transport = vi.fn<typeof fetch>(async (_, init) => {
    expect(init?.redirect).toBe("error");
    return Response.json(
      await execute(
        store,
        "operator",
        JSON.parse(init?.body as string).command,
      ),
    );
  });
  await expect(remoteCatalog(access, 0, transport).apply(edit)).rejects.toThrow(
    "budget",
  );
  expect(transport).not.toHaveBeenCalled();
  await expect(remoteCatalog(access, 2, transport).apply(edit)).rejects.toThrow(
    "budget",
  );
  expect(await remoteCatalog(access, 4, transport).apply(edit)).toMatchObject({
    receipt,
    current: { fields: { Stage: "Review" } },
  });
  for (const status of [401, 403, 429]) {
    transport.mockResolvedValueOnce(new Response(null, { status }));
    await expect(
      remoteCatalog(access, 4, transport).apply(edit),
    ).rejects.toThrow(String(status));
  }
  const run = remoteCatalog(access, 5, transport);
  await run.capabilities();
  transport.mockResolvedValueOnce(
    Response.json({ items: [], total: 2, watermark: 7, after: null }),
  );
  await expect(run.inventory()).rejects.toThrow("Incomplete");
  transport.mockRejectedValueOnce(Error("private failure"));
  await expect(run.apply(edit)).rejects.toThrow("unknown");
  await expect(
    remoteCatalog({ ...access, role: "housing" }, 5, transport).apply(edit),
  ).rejects.toThrow("not granted");
});

test("remote Housing retains null costs and status distinctions, fails closed on changed generation", async () => {
  const client = remoteCatalog(
    { ...access, role: "housing" },
    4,
    async (_, init) =>
      Response.json(
        await execute(
          {
            ...store,
            async page() {
              const page = await store.page({ op: "read", after: "" });
              page.items[0].fields = {
                "Listing ID": edit.listing,
                Stage: "History",
                Check: "Pending",
                Parking: 0,
              };
              return page;
            },
          },
          "housing",
          JSON.parse(init?.body as string).command,
        ),
      ),
  );
  const reference = { rows: [], captured: Date.now(), complete: true };
  const state = { source: "notion" as const, generation: 1, revision: 1 };
  expect(
    await remoteHousingShadow(client, reference, async () => state),
  ).toMatchObject({
    state: "shadow",
    report: { extra: 1 },
    rows: [
      {
        fields: { stage: "History", check: "Pending", parking: 0, fees: null },
      },
    ],
  });
  expect(
    await remoteHousingShadow(client, reference, async () => ({
      ...state,
      generation: ++state.generation,
    })),
  ).toEqual({ state: "stale" });
});

test("only explicit comparison clients can request the private shadow", async () => {
  const transport = vi.fn<typeof fetch>(async (_, init) => {
    expect(new Headers(init?.headers).get("x-catalog-mode")).toBe("shadow");
    return Response.json(
      await execute(store, "housing", JSON.parse(init?.body as string).command),
    );
  });
  expect(() =>
    remoteCatalog({ ...access, shadowOnly: true }, 2, transport),
  ).toThrow("Invalid private catalog configuration");
  const reader = remoteCatalog(
    { ...access, shadowOnly: true, role: "housing" },
    2,
    transport,
  );
  expect((await reader.inventory()).rows).toHaveLength(1);
  expect(transport).toHaveBeenCalledTimes(2);
});
