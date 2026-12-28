import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL, fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { defaultPolicy } from "@rentswoop/housing";
import { daily } from "@rentswoop/housing/daily";
import { assessHome } from "@rentswoop/housing/top";
import { shortlist } from "@rentswoop/housing/ranking";
import { assistant } from "../scripts/assistant.ts";
import { rankedInventory } from "../src/evidence.ts";
import type { Env } from "../src/transport.ts";

// No installed target, cache, database or API access.
vi.mock("node:fs", () => ({
  readFileSync: () =>
    JSON.stringify({
      vars: { NOTION_SOURCE: "inventory", VERIFICATION_SOURCE: "queue" },
    }),
}));
vi.mock("../scripts/wrangler.ts", () => ({
  wrangler: () => {
    throw Error("sentinel");
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("live status exits before network on local failures and redacts every stage", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "private-status-"));
  const run = (withToken = true) => {
    const mock =
      'globalThis.fetch = () => { console.log("fetch"); throw Error("private-exception") }';
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(mock),
        fileURLToPath(new URL("../scripts/assistant.ts", import.meta.url)),
        "status",
        "--live",
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          XDG_CONFIG_HOME: cwd,
          RENTSWOOP_NOTION: withToken ? "private-token" : "",
        },
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("connected Notion view");
    expect(result.stderr + result.stdout).not.toMatch(
      /private|ENOENT|SyntaxError/,
    );
    return result;
  };
  try {
    const file = join(cwd, "wrangler.live.json");
    const missing = run();
    expect(missing.stderr).toContain("Missing live profile");
    expect(missing.stderr).toContain("wrangler.live.json");
    expect(missing.stdout).toBe("");
    for (const invalid of [
      "private-malformed",
      JSON.stringify({ vars: { NOTION_SOURCE: "private/source" } }),
      JSON.stringify({
        vars: {
          NOTION_SOURCE: "private-source",
          VERIFICATION_SOURCE: "private/queue",
        },
      }),
      JSON.stringify({
        vars: {
          NOTION_SOURCE: "private-source",
          VERIFICATION_SOURCE: "PrivateSource",
        },
      }),
    ]) {
      await writeFile(file, invalid);
      const bad = run();
      expect(bad.stderr).toContain("Invalid or unreadable live profile");
      expect(bad.stdout).toBe("");
    }
    await writeFile(
      file,
      JSON.stringify({ vars: { NOTION_SOURCE: "private-source" } }),
    );
    const credentials = run(false);
    expect(credentials.stderr).toContain("Notion credentials unavailable");
    expect(credentials.stdout).toBe("");
    const inventory = run();
    expect(inventory.stderr).toContain("Unable to read Notion inventory");
    expect(inventory.stdout.trim()).toBe("fetch");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("two-page queue distinguishes zero open work from recovery and unknown coverage", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "private-token");
  vi.stubEnv("VERIFICATION_SOURCE", "queue");
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  const home = (letter: string, check: string) => ({
    id: letter.repeat(32),
    properties: {
      Stage: { select: { name: "New" } },
      Check: { select: { name: check } },
      "Listing ID": rich("private:" + letter),
      "First seen": { date: { start: "2026-03-06" } },
    },
  });
  const request = (letter: string, state: string, result = "") => ({
    created_time: "2026-03-06",
    parent: { data_source_id: "queue" },
    properties: {
      Request: { title: [{ plain_text: "batch:" + letter.repeat(32) }] },
      Batch: rich("batch"),
      Apartment: rich(letter.repeat(32)),
      "Listing ID": rich("private:" + letter),
      State: { select: { name: state } },
      Result: rich(result),
    },
  });
  const read = async (second: object) => {
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        Response.json({
          results: [home("a", "Pending"), home("b", "Blocked")],
          has_more: false,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          results: [request("a", "Done", "private-result")],
          has_more: true,
          next_cursor: "private-cursor",
        }),
      )
      .mockResolvedValueOnce(Response.json(second));
    vi.stubGlobal("fetch", fetch);
    const status = await assistant(
      ["status", "--live"],
      Date.parse("2026-03-07"),
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(
      new URL(fetch.mock.calls[1][0]).searchParams.getAll("filter_properties"),
    ).toEqual([
      "Request",
      "Batch",
      "Apartment",
      "Listing ID",
      "State",
      "Result",
    ]);
    expect(JSON.parse(fetch.mock.calls[2][1].body as string)).toEqual({
      start_cursor: "private-cursor",
      page_size: 100,
    });
    expect(status.recovery).toMatchObject({ pending: 1, blocked: 1 });
    expect(JSON.stringify(status)).not.toContain("private");
    return status.queue;
  };
  const terminal = [request("b", "Blocked", "private-note")];
  expect(await read({ results: terminal, has_more: false })).toMatchObject({
    status: "ok",
    total: 2,
    pending: 0,
    states: { Queued: 0, Working: 0, Done: 1, Blocked: 1 },
    invalidKeys: 0,
    emptyResults: 0,
    submissions: "unknown",
  });
  for (const broken of [
    { results: terminal, has_more: true, next_cursor: null },
    { results: terminal, has_more: false, next_cursor: false },
    { results: terminal, has_more: true, next_cursor: " " },
    { results: terminal, has_more: true, next_cursor: "private-cursor" },
    {
      results: [
        { ...terminal[0], parent: { data_source_id: "private-other" } },
      ],
      has_more: false,
    },
  ]) {
    expect(await read(broken)).toMatchObject({
      status: "unavailable",
      total: null,
      pending: null,
      states: null,
      invalidKeys: null,
      emptyResults: null,
      diagnostic: expect.stringContaining("Open requests are unknown"),
    });
  }
  expect(
    await read({
      results: [
        request("b", "Queued"),
        request("c", "Working"),
        request("d", "Manual"),
        request("x", "Done", "text"),
      ],
      has_more: false,
    }),
  ).toMatchObject({
    states: { Queued: 1, Working: 1 },
    pending: 2,
    invalidKeys: 1,
    emptyResults: 1,
  });
});

test("CLI and Worker share risk-adjusted scoring and keep review text private", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  vi.stubEnv("VERIFICATION_SOURCE", "queue");
  vi.stubEnv("RENTSWOOP_TELEGRAM", "123:test");
  const now = Date.now();
  const page = "a".repeat(32);
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  const rows = [
    {
      id: page,
      url: "https://example.test/1",
      properties: {
        Apartment: { title: [{ plain_text: "Example" }] },
        URL: { url: "https://example.test/1" },
        "Listing ID": rich("demo:1"),
        "First seen": {
          date: { start: new Date(now - 6 * 86400000).toISOString() },
        },
        Stage: { select: { name: "New" } },
        Check: { select: { name: "Pending" } },
        Rent: { number: 1200 },
        Beds: { number: 3 },
      },
    },
  ];
  const queue = [
    {
      created_time: new Date(now - 3600000).toISOString(),
      last_edited_time: new Date(now).toISOString(),
      properties: {
        Apartment: rich(page),
        Batch: rich("batch"),
        Request: { title: [{ plain_text: "batch:" + page }] },
        "Listing ID": rich("demo:1"),
        State: { select: { name: "Done" } },
        Result: rich('sentinel\nRS1:{"o":[15,30],"r":["sale"]}'),
      },
    },
  ];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/inventory/query?"))
      return Response.json({ results: rows, has_more: false });
    if (url.includes("/queue/query?"))
      return Response.json({ results: queue, has_more: false });
    throw Error("sentinel");
  });
  const picks = shortlist(
    await rankedInventory(
      {
        NOTION_SOURCE: "inventory",
        VERIFICATION_SOURCE: "queue",
        NOTION: "test",
      } as Env,
      rows,
      defaultPolicy,
      now,
    ),
  );
  const result = await assistant(["today", "--live", "--details"], now);
  expect(result.items?.[0]).toMatchObject({
    score: picks[0].score,
    office: 30,
    risks: ["sale"],
    action: "verify",
  });
  expect(result.brief).toMatchObject({
    urgent: ["demo:1"],
    recent: [],
    newRisks: [{ id: "demo:1", risks: ["sale"] }],
    next: "resolve_review_risks",
  });
  const audit = await assistant(["status", "--live"], now);
  expect(audit.queue?.formats).toMatchObject({ rs1: 1, rs2: 0, missing: 0 });
  expect(audit.shadow).toMatchObject({ held: 0, deferred: 0 });
  queue[0].properties.Result = rich(
    'Source unavailable\nRS2:{"o":[15,30],"b":[10,20],"r":["availability"]}',
  );
  const refreshed = await assistant(["recommend", "--live", "--details"], now);
  const workerPick = shortlist(
    await rankedInventory(
      {
        NOTION_SOURCE: "inventory",
        VERIFICATION_SOURCE: "queue",
        NOTION: "test",
      } as Env,
      rows,
      defaultPolicy,
      now,
    ),
  )[0];
  expect(refreshed).toMatchObject({
    pursue: 1,
    pursueWithEstimates: 1,
    contact: 0,
  });
  expect(workerPick.pursue).toBe(true);
  expect(refreshed.items?.[0]).toMatchObject({
    score: workerPick.score,
    office: 30,
    beach: 20,
    pursue: workerPick.pursue,
    action: workerPick.action,
    confidence: workerPick.confidence,
    next: "confirm_availability_and_cost",
  });
  const scenarioArgs = ["what-if", "--live", "--office-minutes", "29"];
  const aggregate = await assistant(scenarioArgs, now);
  expect(aggregate).toMatchObject({
    pursue: 0,
    scenarioSummary: { lost: 1, gained: 0, benefit: false },
  });
  expect(aggregate.scenario).toBeUndefined();
  expect(JSON.stringify(aggregate)).not.toContain("demo:");
  const scenario = (await assistant([...scenarioArgs, "--details"], now))
    .scenario;
  expect(scenario).toMatchObject({
    entered: [],
    left: [],
    changes: [
      {
        id: "demo:1",
        from: "pursue",
        to: "verify",
        remaining: [{ minimum: 30, estimated: true }],
      },
    ],
  });
  expect(scenario?.text).toContain("No new homes");
  expect(
    (await assistant(["today", "--live", "--details"], now)).brief?.pursue,
  ).toEqual(["demo:1"]);
  queue[0].properties.Result = rich(
    'Public copy unavailable\nRS2:{"o":[15,30],"b":[10,20],"r":[],"original":{"rent":1200,"fees":0,"parking":0,"available":true,"residential":true}}',
  );
  const trialArgs = [
    "promising",
    "--live",
    "--start",
    new Date(now - 7 * 86400000).toISOString().slice(0, 10),
  ];
  const failed = (await assistant(trialArgs, now)).promising;
  expect(failed?.diagnosis).toMatchObject({
    reason: "review_source",
    validation: { source: 1 },
  });
  expect(failed?.additional).toBeUndefined();
  expect(JSON.stringify(failed)).not.toContain("demo:1");
  expect(
    (await assistant([...trialArgs, "--details", "demo:1"], now)).promising
      ?.privateFailure,
  ).toEqual({ listing: "demo:1", reason: "source" });
  const initial = queue[0].properties.Result;
  queue[0].properties.Result = rich(
    'Approximate trips\nRS2:{"o":[15,30],"b":[10,20],"r":[]}',
  );
  expect((await assistant(trialArgs, now)).promising?.diagnosis.reason).toBe(
    "ok",
  );
  queue[0].properties.Result = initial;
  const disputed = (
    await rankedInventory(
      {
        NOTION_SOURCE: "inventory",
        VERIFICATION_SOURCE: "queue",
        NOTION: "test",
      } as Env,
      rows,
      defaultPolicy,
      now,
    )
  )[0];
  const checkpoint = new Date(now - 3600000).toISOString();
  const partial = await assistant(
    ["status", "--live", "--reviews-since", checkpoint],
    now,
  );
  expect(partial.queue?.sinceCheckpoint).toMatchObject({
    assessed: 1,
    rejected: 1,
    reasons: { source: 1 },
    recovered: { reviews: 1, office: 1, beach: 1 },
  });
  // An isolated terms failure must not freeze unrelated rechecks.
  const second = structuredClone(rows[0]);
  second.id = "b".repeat(32);
  second.properties.Check.select.name = "Verified";
  second.properties["Listing ID"] = rich("demo:2");
  rows[0].properties.Check.select.name = "Verified";
  rows.push(second);
  const plan = await assistant(["recheck", "--live", "--details"], now);
  expect(plan.recheck).toMatchObject({
    complete: true,
    backlog: 1,
    plan: [{ providerId: "demo:2" }],
  });
  const old = queue[0].properties.Result;
  queue[0].properties.Result = rich("Broken\nRS2:{");
  expect((await assistant(["recheck", "--live"], now)).recheck?.complete).toBe(
    false,
  );
  queue[0].properties.Result = old;
  rows.pop();
  rows[0].properties.Check.select.name = "Pending";
  const cli = await assistant(["score", "--live", "--details"], now);
  expect(
    (await assistant(["today", "--live", "--details"], now)).brief?.text,
  ).toBe(daily([disputed], defaultPolicy, now, "partial").text);
  expect(disputed).toMatchObject({
    pursue: false,
    office: 30,
    beach: 20,
    conflict: true,
    available: false,
    monthly: { fees: null, parking: null },
    residential: false,
  });
  expect(cli.items?.[0]).toMatchObject({
    office: 30,
    beach: 20,
    score: disputed.score,
    pursue: false,
    action: disputed.action,
  });
  expect(
    assessHome(
      disputed,
      {
        page,
        observed: new Date(now).toISOString(),
        providerId: "demo:1",
        observedId: "demo:1",
        rent: 1200,
        rental: true,
        status: 200,
        areaMatches: true,
        layoutMatches: true,
        destination: "detail",
      },
      defaultPolicy,
      now,
    ),
  ).toMatchObject({
    group: "unverified",
    contact: "hold",
    reasons: expect.arrayContaining(["malformed_review"]),
    routes: { office: { routes: [{ mode: "unspecified", range: [15, 30] }] } },
  });
  const doctor = await assistant(["doctor", "--live"], now);
  expect(doctor.diagnostics).toMatchObject({
    telegram: { status: "unavailable" },
    d1: { status: "unavailable" },
    notion: "ok",
  });
  expect(doctor.queue?.validation?.recovered.reviews).toBe(1);
  expect(doctor.items).toBeUndefined();
  expect(JSON.stringify(doctor)).not.toContain("demo:1");
  expect(JSON.stringify([result, doctor])).not.toContain("sentinel");
  vi.stubGlobal("fetch", async () => {
    throw Error("sentinel");
  });
  await expect(assistant(["doctor", "--live"])).rejects.toThrow(
    "Unable to check Notion inventory.",
  );
});

test("inconsistent inventory pages cannot establish status or authorize queue reads", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  const home = {
    id: "a".repeat(32),
    properties: {},
    parent: { data_source_id: "inventory" },
  };
  for (const broken of [
    { results: [home], has_more: false, next_cursor: "" },
    { results: [home], has_more: true, next_cursor: " " },
    { results: "", has_more: false },
    { results: Array(101).fill(home), has_more: false },
    {
      results: [{ ...home, parent: { data_source_id: "other" } }],
      has_more: false,
    },
  ]) {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({
          results: [],
          has_more: true,
          next_cursor: "first",
        }),
      )
      .mockResolvedValueOnce(Response.json(broken));
    vi.stubGlobal("fetch", fetch);
    await expect(assistant(["status", "--live"])).rejects.toThrow(
      "Incomplete report",
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  }
});

test("Verified status is aggregate by default and fails closed on incomplete inventory", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  const now = Date.parse("2026-03-07");
  const rows = [
    {
      id: "a".repeat(32),
      url: "https://example.com/",
      properties: {
        Apartment: { title: [{ plain_text: "Private example" }] },
        "Listing ID": { rich_text: [{ plain_text: "demo:42" }] },
        URL: { url: "https://example.com/" },
        Check: { select: { name: "Verified" } },
        Stage: { select: { name: "New" } },
        "First seen": { date: { start: "2026-03-06" } },
        Rent: { number: 1200 },
      },
    },
  ];
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({
      results: url.includes("/inventory/") ? rows : [],
      has_more: false,
    }),
  );
  const status = await assistant(["status", "--live"], now);
  expect(status.verified).toMatchObject({
    setupKnown: false,
    current: 1,
    outcomes: { missing: 1 },
    picksWithoutMatch: 1,
  });
  expect(JSON.stringify(status)).not.toMatch(/demo:42|Private example/);
  const details = await assistant(["status", "--live", "--details"], now);
  expect(details.verified?.details?.[0].text).toContain("demo:42");
  const known = await assistant(
    ["status", "--live", "--start", "2026-03-07"],
    now,
  );
  expect(known.verified).toMatchObject({
    setupKnown: true,
    current: 0,
    excluded: { beforeSetup: 1 },
  });
  await expect(assistant(["status", "--start", "2026-02-30"])).rejects.toThrow(
    "Invalid setup date",
  );
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: rows, has_more: true, next_cursor: null }),
  );
  await expect(assistant(["status", "--live"], now)).rejects.toThrow(
    "Incomplete report",
  );
});
test("shadow reports a matched withdrawal separately from a missing queue", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  const page = "c".repeat(32);
  const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
  const now = Date.parse("2026-03-07");
  const row = {
    id: page,
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.test/1" },
      "Listing ID": rich("demo:1"),
      "First seen": { date: { start: "2026-03-06" } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 1200 },
      Score: { number: 80 },
      "Beach car": { number: 15 },
      "Office transit": { number: 20 },
    },
  };
  const review = {
    created_time: "2026-03-07",
    properties: {
      Apartment: rich(page),
      Batch: rich("batch"),
      Request: { title: [{ plain_text: "batch:" + page }] },
      "Listing ID": rich("demo:1"),
      State: { select: { name: "Done" } },
      Result: rich(
        'Removed\nRS2:{"r":[],"original":{"rent":1200,"available":false}}',
      ),
    },
  };
  let complete = true;
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/inventory/")
      ? Response.json({ results: [row], has_more: false })
      : Response.json({ results: [review], has_more: !complete }),
  );
  const args = ["status", "--live"];
  expect(await assistant(args, now)).toMatchObject({
    shadow: {
      matches: 1,
      held: 1,
      deferred: 0,
      activeRS2: 1,
      freshRS2: 1,
      activeWithdrawals: 1,
      assessment: "verify_cutoff",
    },
    queue: { formats: { rs2: 1 } },
    verified: { outcomes: { match: 1 } },
  });
  const known = [...args, "--start", "2026-03-01"];
  expect((await assistant(known, now)).shadow?.assessment).toBe("inspect_hold");
  expect((await assistant(known, now + 86400001)).shadow?.assessment).toBe(
    "await_fresh_rs2",
  );
  review.properties.Result = rich(
    'Safety warning: removed\nRS2:{"r":["conflict"],"original":{"rent":1200,"available":false}}',
  );
  expect((await assistant(known, now)).shadow).toMatchObject({
    held: 1,
    holdReasons: { safety: 0, withdrawal: 0, both: 1 },
  });
  review.properties.State.select.name = "Manual";
  review.properties.Result = rich(
    'Safety warning: do not contact\nRS2:{"r":["conflict","availability"]}',
  );
  expect((await assistant(known, now)).shadow).toMatchObject({
    held: 1,
    activeWithdrawals: 0,
    holdReasons: { safety: 1, withdrawal: 0, both: 0 },
  });
  review.properties.State.select.name = "Done";
  review.properties.Result = rich(
    'Published\nRS2:{"o":[15,20],"r":["availability"]}',
  );
  delete (row.properties as Partial<typeof row.properties>).Score;
  expect(
    (await assistant(["prepare", "--live", "--details"], now)).preparation,
  ).toMatchObject({
    records: [
      {
        routes: {},
        score: null,
        context: { estimatedMinutes: { office: [15, 20] } },
      },
    ],
  });
  expect((await assistant(known, now)).shadow?.assessment).toBe(
    "await_matched_withdrawal",
  );
  review.properties.Result = rich("Legacy");
  expect((await assistant(known, now)).shadow?.assessment).toBe("await_rs2");
  complete = false;
  await expect(assistant(["prepare", "--live"], now)).rejects.toThrow(
    "queue gaps",
  );
  Object.assign(row.properties, { Score: { number: 80 } });
  expect(await assistant(args, now)).toMatchObject({
    shadow: {
      matches: 1,
      held: null,
      deferred: 1,
      assessment: "queue_unavailable",
      activeRS2: null,
    },
    queue: { formats: null, status: "unavailable" },
  });
});
test("trial inventory distinguishes empty, interrupted, and unhealthy safety snapshots", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  const args = ["promising", "--live"];
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: false }),
  );
  const empty = (await assistant(args, 0)).promising;
  expect(empty).toMatchObject({
    homes: 0,
    inventory: "complete",
    assessment: "hold",
  });
  expect((await assistant(args, 0)).promising).toEqual(empty);
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: true }),
  );
  const interrupted = (await assistant(args)).promising;
  expect(interrupted?.inventory).toBe("incomplete");
  expect(interrupted?.homes).toBeUndefined();
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({ results: [], has_more: url.includes("/queue/") }),
  );
  expect((await assistant(args)).promising).toMatchObject({
    safety: "unavailable",
    assessment: "hold",
  });
});

test("daily recovery covers all pages and keeps unknown dates inside the view", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "test");
  const now = Date.parse("2026-03-08T00:00:00Z");
  const next = "2026-03-08T06:00:00.000Z";
  const args = ["status", "--live", "--next-review", next];
  const home = (
    id: string,
    check: string,
    date?: string,
    stage = "Review",
  ) => ({
    id,
    url: "private",
    properties: {
      Stage: { select: { name: stage } },
      Check: { select: { name: check } },
      "Listing ID": { rich_text: [{ plain_text: "private:" + id }] },
      "First seen": { date: date ? { start: date } : null },
    },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const more =
      url.includes("/inventory/") &&
      !JSON.parse(init.body as string).start_cursor;
    return Response.json({
      results: !url.includes("/inventory/")
        ? []
        : more
          ? [
              home("1", "Pending", "2026-03-01"),
              home("2", "Blocked", next.replace("08T", "01T"), "Shortlist"),
              home("3", "Pending", "2026-03-01T06:00:01Z"),
            ]
          : [
              home("4", "Blocked"),
              home("5", "Pending", "2026-02-28"),
              home("6", "New"),
              home("7", "Verified"),
              home("8", "Blocked", undefined, "Archived"),
              home("1", "Pending", "2026-03-09"),
            ],
      has_more: more,
      next_cursor: more ? "second" : null,
    });
  });
  const result = await assistant(args, now);
  expect(result.recovery).toMatchObject({
    deadline: next,
    setupKnown: false,
    pages: 6,
    pending: 4,
    blocked: 2,
    identityGaps: 1,
    otherChecks: 1,
    current: 3,
    excluded: { missingDate: 1, stale: 1, future: 1 },
    due: { pending: 1, blocked: 1 },
  });
  expect(JSON.stringify(result.recovery)).not.toContain("private");
  for (const invalid of ["bad", "2026-03-08T00:00:00.000Z", "2026-03-09"])
    await expect(
      assistant([...args.slice(0, -1), invalid], now),
    ).rejects.toThrow("UTC");
  await expect(assistant([...args, "demo:1"], now)).rejects.toThrow(
    "unfiltered",
  );
});

test("verify prioritizes the same rows as Telegram with optional facts missing and never retries denial", async () => {
  const now = Date.parse("2026-03-08T12:00Z");
  vi.stubEnv("RENTSWOOP_NOTION", "synthetic");
  vi.stubEnv("VERIFICATION_SOURCE", "queue");
  const rows = ["a", "b", "c", "d"].map((letter) => ({
    id: letter.repeat(32),
    url: "https://example.test/",
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      "Listing ID": { rich_text: [{ plain_text: "test:" + letter }] },
      URL: { url: "https://example.test/" },
      Stage: { select: { name: "New" } },
      Check: {
        select: {
          name:
            letter === "b"
              ? "Verified"
              : letter === "c"
                ? "Blocked"
                : "Pending",
        },
      },
      "First seen": { date: { start: "2026-03-08" } },
      Rent: { number: 1200 },
      Beds: { number: 2 },
      ...(letter === "b"
        ? {
            "Beach car": { number: 15 },
            Useful: { number: 75 },
            Fees: { number: 0 },
            Parking: { number: 0 },
          }
        : {}),
    },
  }));
  let error = 400;
  const hits: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    hits.push(url);
    if (url.includes("Housing%20facts"))
      return new Response(null, { status: error });
    return Response.json({
      results: url.includes("/queue/") ? [] : rows,
      has_more: false,
    });
  });
  const result = await assistant(["verify", "--live", "--details"], now);
  expect(result.items?.map((x) => x.id)).toEqual([
    "test:b",
    "test:a",
    "test:d",
  ]);
  expect(result.verificationPlan?.details?.[0]).toMatchObject({
    listing: "test:b",
    estimates: { abstain: ["office"] },
  });
  expect(
    JSON.stringify(await assistant(["verify", "--live"], now)),
  ).not.toContain("test:b");
  hits.length = 0;
  error = 403;
  const denied = await assistant(["verify", "--live", "--details"], now);
  expect(denied.verificationPlan?.complete).toBe(false);
  expect(denied.items).toEqual([]);
  expect(hits).toHaveLength(1);
});

import { auditLocations } from "../scripts/location.ts";
test("audit is read-only and additive upgrade is repeatable without touching manual columns", async () => {
  const source = { NOTION: "test", NOTION_SOURCE: "inventory" };
  const properties: Record<string, { type: string }> = {
    "Housing facts": { type: "rich_text" },
    Fees: { type: "number" },
  };
  const original = structuredClone(properties);
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      writes.push(JSON.parse(init.body as string));
      properties["Location evidence"] = { type: "rich_text" };
    }
    return Response.json(
      url.includes("/query")
        ? { results: [], has_more: false }
        : { properties },
    );
  });
  expect((await auditLocations(source, 0)).schema.location).toBe("missing");
  expect(writes).toEqual([]);
  for (let i = 0; i < 2; i++)
    expect((await auditLocations(source, 0, true)).schema.location).toBe("ok");
  expect(writes).toEqual([
    { properties: { "Location evidence": { rich_text: {} } } },
  ]);
  delete properties["Location evidence"];
  expect(properties).toEqual(original);
});

test("promising diagnoses schema separately from query rejection, access and interrupted pagination", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "sentinel");
  const args = ["promising", "--live"];
  let code = 400;
  let schema: Record<string, object> = {};
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    expect(["GET", "POST"]).toContain(init.method);
    if (init.method === "GET") return Response.json({ properties: schema });
    if (url.includes("Housing%20facts")) {
      if (code === 500 && !JSON.parse(init.body as string).start_cursor)
        return Response.json({
          results: [],
          has_more: true,
          next_cursor: "sentinel",
        });
      return new Response("sentinel", { status: code });
    }
    return Response.json({ results: [], has_more: false });
  });
  expect((await assistant(["pick", "--live"])).active).toBe(0);
  for (const reason of [
    "housing_missing",
    "housing_wrong_type",
    "query_rejected",
    "access_denied",
    "pagination",
  ]) {
    calls.length = 0;
    if (reason === "housing_wrong_type")
      schema = { "Housing facts": { type: "number" } };
    if (reason === "query_rejected")
      schema = { "Housing facts": { type: "rich_text" } };
    if (reason === "access_denied") code = 403;
    if (reason === "pagination") code = 500;
    const report = (await assistant(args)).promising;
    expect(report).toMatchObject({
      assessment: "hold",
      diagnosis: { reason, stage: "inventory", queue: "not_attempted" },
    });
    expect(report?.additional).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain("sentinel");
    expect(calls.some((url) => url.includes("/queue/"))).toBe(false);
  }
});

test("location CLI resolves the assistant import without hanging before schema inspection", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "location-audit-"));
  try {
    await writeFile(
      join(cwd, "wrangler.live.json"),
      JSON.stringify({ vars: { NOTION_SOURCE: "inventory" } }),
    );
    const init =
      'globalThis.fetch = async (url)=>Response.json(url.includes("/query?")?{results:[],has_more:false}:{properties:{}})';
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(init),
        fileURLToPath(new URL("../scripts/location.ts", import.meta.url)),
        "--audit",
      ],
      {
        cwd,
        encoding: "utf8",
        env: { RENTSWOOP_NOTION: "fixture" },
        timeout: 10000,
      },
    );
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      active: 0,
      schema: { location: "missing" },
    });
  } finally {
    await rm(cwd, { recursive: true });
  }
});
