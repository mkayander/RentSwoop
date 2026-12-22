import { test, expect, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assistant } from "../scripts/assistant.ts";

test("preview requires an explicit bounded local file, defaults to counts and makes no requests", async () => {
  const dir = mkdtempSync(join(tmpdir(), "preview-"));
  const file = join(dir, "facts.json");
  const observed = new Date().toISOString();
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  try {
    await expect(assistant(["preview"])).rejects.toThrow(/file/);
    const args = ["preview", "--file", file];
    const part = { basis: "Inspection", points: 20 };
    const record = {
      observed,
      page: "0",
      listing: "demo:0",
      score: {
        source: "external",
        rubric: "external-v1",
        condition: part,
        space: part,
        access: part,
        terms: part,
        value: 80,
      },
    };
    writeFileSync(file, JSON.stringify({ version: 1, records: [record] }));
    expect((await assistant(args)).preview).toEqual({
      records: 1,
      scoreOnly: 1,
      routesOnly: 0,
      possibleNewMatches: 1,
      partialCosts: 0,
      disagreements: 0,
    });
    expect((await assistant([...args, "--details"])).preview).toMatchObject({
      plans: [{ listing: "demo:0", remaining: [] }],
    });
    writeFileSync(
      file,
      JSON.stringify({ version: 1, records: Array(21).fill(record) }),
    );
    await expect(assistant(args)).rejects.toThrow(/observations/);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("preparation selects Verified gaps in a preview-compatible private file", async () => {
  const now = Date.now();
  expect((await assistant(["prepare"], now)).preparation).toEqual({
    selected: 1,
    withEstimates: 0,
  });
  const template = (await assistant(["prepare", "--details"], now)).preparation;
  expect(template).toMatchObject({
    version: 1,
    records: [
      {
        page: "0",
        listing: "demo:0",
        score: null,
        routes: {},
        context: { missing: ["score_missing"] },
      },
    ],
  });
  await expect(assistant(["prepare", "--limit", "21"])).rejects.toThrow(
    "Invalid preparation",
  );
  const dir = mkdtempSync(join(tmpdir(), "prepare-"));
  try {
    const file = join(dir, "input.json");
    writeFileSync(file, JSON.stringify(template));
    expect(
      (await assistant(["preview", "--file", file], now)).preview,
    ).toMatchObject({ records: 1, possibleNewMatches: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
