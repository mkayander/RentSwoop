import { test, expect, vi } from "vitest";
import { execute, type CatalogStore } from "../lib/catalog-api.ts";
import {
  housingFields,
  rehearseHousing,
  scheduledHousing,
  type HousingTrial,
} from "../scripts/catalog-housing.ts";

type SiteState = Awaited<ReturnType<HousingTrial["site"]["read"]>>;
function fixture() {
  const origin = "https://housing.example.test";
  const target = {
    workspace: "local",
    installation: "local",
    household: "local",
    epoch: 1,
  };
  const site: SiteState & { manual?: typeof manual; previous?: string[] } = {
    selection: {
      origin,
      target: structuredClone(target),
      source: "notion",
      generation: 2,
      revision: 7,
    },
  };
  const manual = { cards: ["other"], notes: ["keep"], tasks: ["move"] };
  site.manual = manual;
  site.previous = ["notion"];
  const id = (n: number) => String(n).repeat(32);
  const link = "https://example.test/building";
  const items = [1, 2, 3].map((n) => ({
    page: id(n),
    listing: "demo:" + n,
    version: 1,
    home: id(n === 3 ? 1 : n),
    inactive: false,
    created: "2026-01-01",
    edited: "2026-01-02",
    fields: {
      "Listing ID": "demo:" + n,
      URL: link,
      Stage: n === 1 ? "History" : "New",
      Check: "Review",
      Fees: null,
      Parking: 0,
    },
  }));
  const remote = { items, total: 3, watermark: 7, after: null };
  const store: CatalogStore = {
    async page() {
      return remote;
    },
    async apply() {
      throw Error("unexpected mutation");
    },
    async receipt() {
      throw Error("unexpected receipt");
    },
  };
  const transport = vi.fn<typeof fetch>(async (_, init) =>
    Response.json(
      await execute(store, "housing", JSON.parse(init?.body as string).command),
    ),
  );
  const replaceImported = vi.fn<HousingTrial["site"]["replaceImported"]>(
    async (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(site.selection))
        return false;
      delete site.previous;
      site.imported = structuredClone(next);
      site.selection.revision++;
      return true;
    },
  );
  const trial: HousingTrial = {
    access: {
      origin,
      target,
      token: "rsc1_" + "b".repeat(64),
      role: "housing",
    },
    transport,
    site: {
      async read() {
        return structuredClone(site);
      },
      replaceImported,
    },
  };
  let captured = Date.now() - 10000;
  const blank = housingFields({
    id: id(1),
    url: "",
    created_time: "2026-01-01",
    last_edited_time: "2026-01-01",
    properties: {},
  });
  const reference = vi.fn<Parameters<typeof rehearseHousing>[1]>(async () => ({
    complete: true,
    captured: ++captured,
    rows: remote.items.map(({ page, listing, home, fields }) => ({
      id: page,
      listing,
      home,
      fields: {
        ...blank,
        stage: fields.Stage,
        check: fields.Check,
        parking: 0,
        link,
      },
    })),
  }));
  async function select() {
    const result = await rehearseHousing(trial, reference);
    if (result.state !== "equal") throw Error(result.state);
    site.selection.source = "d1";
    site.selection.generation++;
    return result.proof;
  }
  return {
    site,
    manual,
    remote,
    trial,
    transport,
    reference,
    select,
    replaceImported,
  };
}
test("two complete comparisons precede a guarded D1 handoff, rollback check and replay", async () => {
  const { trial, reference, select, remote, site, manual, replaceImported } =
    fixture();
  const proof = await select();
  expect(reference).toHaveBeenCalledTimes(2);
  expect(replaceImported).not.toHaveBeenCalled();
  expect(await scheduledHousing(trial)).toEqual({ state: "stale" });
  const commit = replaceImported.getMockImplementation()!;
  replaceImported.mockImplementationOnce(async (...args) => {
    await commit(...args);
    throw Error("lost");
  });
  expect(await scheduledHousing(trial, proof)).toEqual({
    state: "confirmed",
    revision: 8,
    reconciled: true,
  });
  expect(site.imported?.cards).toHaveLength(2);
  expect(site.imported?.cards[0].sources).toMatchObject([
    {
      listing: "demo:1",
      fields: { stage: "History", check: "Review", fees: null, parking: 0 },
    },
    { listing: "demo:3", fields: { stage: "New" } },
  ]);
  expect(await scheduledHousing(trial)).toEqual({
    state: "unchanged",
    revision: 8,
  });
  remote.items[0].fields.Stage = "New";
  remote.items.splice(1, 1);
  remote.total--;
  expect(await scheduledHousing(trial)).toEqual({ state: "stale" });
  remote.watermark++;
  expect(await scheduledHousing(trial)).toMatchObject({
    state: "confirmed",
    revision: 9,
  });
  expect(site.imported?.cards).toHaveLength(1);
  expect(site.imported?.cards[0].sources[0].fields.stage).toBe("New");
  expect(await rehearseHousing(trial, reference, "d1")).toMatchObject({
    state: "equal",
  });
  expect(replaceImported).toHaveBeenCalledTimes(2);
  expect(site.manual).toBe(manual);
  expect(manual).toEqual({
    cards: ["other"],
    notes: ["keep"],
    tasks: ["move"],
  });
  remote.watermark--;
  expect(await scheduledHousing(trial)).toEqual({ state: "stale" });
});
test("reject repeated, changed, partial or mismatched shadows", async () => {
  const { trial, remote, reference, replaceImported } = fixture();
  remote.watermark = -1;
  expect(await rehearseHousing(trial, reference)).toEqual({ state: "stale" });
  remote.watermark = 7;
  const same = await reference();
  expect(await rehearseHousing(trial, async () => same)).toEqual({
    state: "stale",
  });
  expect(
    await rehearseHousing(trial, async () => ({ ...same, complete: false })),
  ).toEqual({ state: "stale" });
  expect(
    await rehearseHousing(trial, async () => {
      remote.watermark++;
      return reference();
    }),
  ).toEqual({ state: "stale" });
  remote.items[2].home = remote.items[2].page;
  remote.items[1].fields.Stage = "History";
  expect(await rehearseHousing(trial, async () => same)).toMatchObject({
    state: "different",
    report: { aliasesChanged: 1, fields: { stage: 1 } },
  });
  expect(replaceImported).not.toHaveBeenCalled();
});
test("reject expired parity, target drift, source changes, partial or denied reads and competing revisions", async () => {
  const { site, remote, trial, select, transport, replaceImported } = fixture();
  const proof = await select();
  const stale = { state: "stale" };
  site.selection.target.epoch++;
  transport.mockClear();
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  expect(transport).not.toHaveBeenCalled();
  site.selection.target.epoch--;
  expect(await scheduledHousing(trial, { ...proof, captured: 0 })).toEqual(
    stale,
  );
  site.selection.generation++;
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  site.selection.generation--;
  remote.total++;
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  remote.total--;
  transport.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  const send = transport.getMockImplementation()!;
  transport.mockImplementationOnce(async (...args) => {
    site.selection.source = "notion";
    return send(...args);
  });
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  site.selection.source = "d1";
  expect(replaceImported).not.toHaveBeenCalled();
  const commit = replaceImported.getMockImplementation()!;
  replaceImported.mockImplementationOnce(async (...args) => {
    site.selection.revision++;
    return commit(...args);
  });
  expect(await scheduledHousing(trial, proof)).toEqual(stale);
  expect(site.imported).toBeUndefined();
  expect(site.previous).toEqual(["notion"]);
});

test("Housing refuses same-generation scope swaps and rollback against stale imported cards", async () => {
  for (const change of [
    { epoch: 2 },
    { household: "other" },
    { installation: "other" },
    { workspace: "other" },
  ]) {
    const {
      site,
      trial,
      select,
      remote,
      reference,
      replaceImported,
      transport,
    } = fixture();
    const proof = await select();
    expect((await scheduledHousing(trial, proof)).state).toBe("confirmed");
    Object.assign(site.selection.target, change);
    Object.assign(trial.access.target, change);
    remote.watermark++;
    transport.mockClear();
    expect(await scheduledHousing(trial)).toEqual({ state: "stale" });
    expect(await rehearseHousing(trial, reference, "d1")).toEqual({
      state: "stale",
    });
    expect(transport).not.toHaveBeenCalled();
    expect(replaceImported).toHaveBeenCalledTimes(1);
  }
  const { site, trial, select, remote, reference } = fixture();
  const proof = await select();
  expect(await rehearseHousing(trial, reference, "d1")).toEqual({
    state: "stale",
  });
  expect((await scheduledHousing(trial, proof)).state).toBe("confirmed");
  remote.watermark++;
  expect(await rehearseHousing(trial, reference, "d1")).toEqual({
    state: "stale",
  });
  remote.watermark--;
  site.imported!.cards.pop();
  expect(await rehearseHousing(trial, reference, "d1")).toEqual({
    state: "stale",
  });
});
