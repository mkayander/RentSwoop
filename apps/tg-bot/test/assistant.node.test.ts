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

test("what-if compares the same inventory and never mutates the baseline", async () => {
  const result = await assistant([
    "what-if",
    "--budget-delta",
    "200",
    "--office-minutes",
    "60",
  ]);
  expect(result).toMatchObject({
    baselineEligible: 2,
    eligible: 3,
    scenario: { entered: ["demo:2"], left: [] },
  });
  for (const flag of ["--office-minutes", "--beach-minutes"]) {
    expect(
      (await assistant(["what-if", flag, "10"])).scenario?.left,
    ).toHaveLength(2);
    await expect(assistant(["what-if", flag + "=-1"])).rejects.toThrow(
      /Invalid|ambiguous/i,
    );
  }
  await expect(
    assistant(["what-if", "--budget", "2000", "--budget-delta", "100"]),
  ).rejects.toThrow(/Invalid|ambiguous/i);
  expect((await assistant(["status"])).eligible).toBe(2);
});

test("brief prioritizes picks, separates fresh risks from urgency and explains decisions", async () => {
  const today = await assistant(["today"]);
  expect(today.brief).toMatchObject({
    strongest: ["demo:0", "demo:1"],
    pursue: ["demo:0", "demo:1"],
    recent: ["demo:0", "demo:1"],
    newRisks: [],
    urgent: [],
    next: "confirm_availability",
  });
  const rec = await assistant(["recommend"]);
  expect(rec.items).toHaveLength(1);
  expect(rec.decisions?.[0]).toMatchObject({
    winner: "demo:0",
    alternative: "demo:1",
    reason: expect.any(String),
  });
  expect((await assistant(["compare"])).decisions).toEqual(rec.decisions);
  expect((await assistant(["verify"])).items?.[0]).toMatchObject({
    id: "demo:0",
    next: "confirm_availability",
  });
  expect((await assistant(["status"])).coverage).toMatchObject({
    incompleteCosts: 2,
    blockers: { over_budget: 1 },
  });
  expect((await assistant(["today", "--budget", "800"])).brief?.next).toBe(
    "expand_search",
  );
});

test("doctor only reads webhook and queue aggregates and suppresses raw failures", async () => {
  const { telegramHealth, databaseHealth } =
    await import("../scripts/doctor.ts");
  expect((await assistant(["doctor"])).source).toBe("fixture");
  const run = vi.fn<(args: string[]) => string>(() =>
    JSON.stringify([
      {
        success: true,
        results: [{ queued: 2, stalled: 1, private: "sentinel" }],
      },
    ]),
  );
  expect(databaseHealth(run)).toEqual({ status: "ok", queued: 2, stalled: 1 });
  expect(run).toHaveBeenCalledWith(
    expect.arrayContaining([
      "--remote",
      expect.stringMatching(/^SELECT [^;]+$/),
    ]),
    undefined,
    25000,
  );
  expect(
    databaseHealth(() => {
      throw Error("sentinel");
    }),
  ).toEqual({ status: "unavailable" });
  try {
    vi.stubEnv("RENTSWOOP_TELEGRAM", "123:test");
    const request = vi.fn<() => Promise<Response>>(async () =>
      Response.json({
        ok: true,
        result: {
          url: "https://example.test/sentinel",
          pending_update_count: 0,
        },
      }),
    );
    vi.stubGlobal("fetch", request);
    expect(await telegramHealth()).toEqual({ status: "ok", pending: 0 });
    expect(request).toHaveBeenCalledWith(
      expect.stringMatching(/\/getWebhookInfo$/),
      expect.objectContaining({ redirect: "error" }),
    );
    request.mockRejectedValueOnce(Error("sentinel"));
    expect(await telegramHealth()).toEqual({ status: "unavailable" });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

test("follow-up drafts and rating readiness are read-only", async () => {
  const follow = await assistant(["follow-up"]);
  expect(follow.items?.length).toBe(2);
  expect(follow.items?.[1]).toMatchObject({
    monthly: { fees: null, parking: 0 },
    draft: expect.arrayContaining([expect.stringContaining("gastos")]),
  });
  const ratings = await assistant(["ratings"]);
  expect(ratings.coverage.feedback).toEqual({
    liked: 0,
    disliked: 0,
    ready: false,
  });
  expect(ratings.items?.every((x) => x.rating === null)).toBe(true);
});
