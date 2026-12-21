import { expect, test, vi } from "vitest";
import { assistant } from "../scripts/assistant.ts";
test("read-only assistant selects exact fixtures, checks budget scenarios and rejects ambiguous input", async () => {
  for (const mode of [
    "search",
    "score",
    "verify",
    "pick",
    "compare",
    "recommend",
    "analyze",
    "status",
  ])
    expect((await assistant([mode])).source).toBe("fixture");
  expect((await assistant(["verify"])).selected).toBe(2);
  expect(
    (await assistant(["compare", "demo:1", "demo:2"])).items
      ?.map((x) => x.id)
      .sort(),
  ).toEqual(["demo:1", "demo:2"]);
  expect((await assistant(["search", "--query", "example 1"])).selected).toBe(
    1,
  );
  expect((await assistant(["pick", "--budget", "2000"])).eligible).toBe(3);
  expect((await assistant(["pick"])).eligible).toBe(2);
  for (const args of [
    ["pick", "--budget=-1"],
    ["pick", "--limit", "0"],
    ["score", "missing"],
    ["verify", "demo:0", "demo:0"],
    ["send"],
  ])
    await expect(assistant(args)).rejects.toThrow(/Invalid|Missing/);
});

test("only recommendations request the configured rating, with no writes", async () => {
  const { apartments } = await import("../src/scan-query.ts");
  const calls: string[] = [];
  try {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("manual");
      expect(url).toContain("/data_sources/example/query?");
      calls.push(url);
      return Response.json({ results: [], has_more: false });
    });
    const source = {
      NOTION_SOURCE: "example",
      NOTION: "fixture",
      RATING_PROPERTY: "Owner vote",
    };
    await apartments(source);
    await apartments(source, false, true);
    expect(calls[0]).not.toContain("Owner%20vote");
    expect(calls[1]).toContain("filter_properties=Owner%20vote");
  } finally {
    vi.unstubAllGlobals();
  }
});
