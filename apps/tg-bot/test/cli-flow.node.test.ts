import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { expect, test } from "vitest";

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const startedAt = "2026-03-07T10:00:00.000Z";
const now = "2026-03-07T10:03:00.000Z";
const keys = Array.from("0123456789");
type Ref = { page: string; providerId: string };
const ref = (key: string): Ref => ({
  page: key.repeat(32),
  providerId: "demo:" + key,
});
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });

function home(key: string) {
  const { page, providerId } = ref(key);
  return {
    id: page,
    url: "https://example.test/private/" + page,
    parent: { data_source_id: "homes" },
    properties: {
      Apartment: { title: [{ plain_text: "Private flat " + key }] },
      URL: { url: "https://example.test/flat/" + key },
      "Listing ID": rich(providerId),
      "First seen": { date: { start: "2026-03-06" } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 1200 },
      Beds: { number: 3 },
      "Office transit": { number: key === "2" ? null : 24 },
      "Beach car": { number: 15 },
    },
  };
}

function request(key: string) {
  const { page, providerId } = ref(key);
  return {
    created_time: "2026-03-06T10:00:00.000Z",
    parent: { data_source_id: "queue" },
    properties: {
      Request: { title: [{ plain_text: "batch:" + page }] },
      Apartment: rich(page),
      Batch: rich("batch"),
      "Listing ID": rich(providerId),
      State: { select: { name: "Failed" } },
      Result: rich("private-note"),
    },
  };
}
function pages(source: string, rows: object[], broken = false) {
  const cursor = "private-" + source;
  const middle = rows.length / 2;
  return [
    {
      source,
      response: {
        results: rows.slice(0, middle),
        has_more: true,
        next_cursor: cursor,
      },
    },
    {
      source,
      cursor,
      response: {
        results: rows.slice(middle),
        has_more: broken,
        next_cursor: null,
      },
    },
  ];
}
test("CLI replays a ten-home plan across refreshed inventory and a broken queue", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rentswoop-flow-"));
  const file = join(cwd, "observations.json");
  const save = (data: unknown) => writeFileSync(file, JSON.stringify(data));
  const inventory = keys.map(home);
  const queue = ["a", "b"].map(request);
  const invoke = (
    args: string[],
    scenario: "normal" | "broken" | "invalid",
  ) => {
    const responses =
      scenario === "invalid"
        ? []
        : [
            ...pages("homes", inventory),
            ...pages("queue", queue, scenario === "broken"),
          ];
    writeFileSync(
      join(cwd, "pages.json"),
      JSON.stringify({ now, pages: responses }),
    );
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=" + path("../../../"),
        "--allow-fs-read=" + cwd,
        "--import",
        path("fixtures/cli-notion.mjs"),
        path("../scripts/assistant.ts"),
        ...args,
        "--live",
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          HOME: cwd,
          XDG_CONFIG_HOME: cwd,
          RENTSWOOP_NOTION: "private-token",
        },
      },
    );
    expect(stdout + stderr).not.toMatch(/private-(token|note|homes|queue)/);
    return { status, stdout, stderr };
  };
  const run = (args: string[], scenario: "normal" | "broken" = "normal") => {
    const { status, stdout, stderr } = invoke(args, scenario);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    const summary = args.includes("--details") ? "" : stdout;
    expect(summary).not.toMatch(
      /demo:|example\.test|Private flat|"(page|providerId|ranked|plan|findings)"|[a-f0-9]{32}/,
    );
    return JSON.parse(stdout);
  };
  const reject = (args: string[], scenario: "normal" | "invalid") => {
    const { status, stdout, stderr } = invoke(args, scenario);
    expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
    expect(stderr).toMatch(/Check command/);
    expect(stderr).not.toMatch(/demo:|private|example\.test/);
  };
  try {
    writeFileSync(
      join(cwd, "wrangler.live.json"),
      JSON.stringify({
        vars: {
          NOTION_SOURCE: "homes",
          VERIFICATION_SOURCE: "queue",
          START: "2026-03-01",
          SEARCH_POLICY: { officeMinutes: 30 },
        },
      }),
    );
    expect(run(["status"])).toMatchObject({
      active: 10,
      queue: { status: "ok", total: 2, pending: 0 },
    });
    const recheck = ["recheck", "--limit", "10", "--details"];
    const planned = run(recheck);
    expect(planned).toMatchObject({ limit: 10, complete: true, backlog: 10 });
    const refs = planned.plan.map(({ page, providerId }: Ref) => ({
      page,
      providerId,
    })) as Ref[];
    expect(refs).toEqual(keys.map(ref));

    // Operator input is keyed by exact plan references. Keep two homes unchecked.
    const observations = refs.slice(0, 8).map(({ page, providerId }) => ({
      page,
      providerId,
      observedId: providerId,
      observed: "2026-03-07T10:01:00.000Z",
      status: 200,
      destination: "detail",
      rental: true,
      areaMatches: true,
      layoutMatches: true,
      rent: 1200,
      ...(providerId === "demo:1" ? { notice: "suspicious" } : {}),
    }));
    save({ observations });
    const previous = run([...recheck, "--file", file]);
    expect(previous).toMatchObject({
      requests: 8,
      reviewed: 8,
      complete: true,
    });
    expect(previous.findings).toContainEqual(
      expect.objectContaining({ ...ref("1"), next: "do_not_contact" }),
    );
    inventory.reverse();
    // A later publication cannot resolve the earlier warning. The serialized
    // detailed recheck report travels unchanged in the checked run.
    const current = observations.map(({ notice: _notice, ...sample }) => ({
      ...sample,
      observed: "2026-03-07T10:02:00.000Z",
      ...(sample.providerId === "demo:2"
        ? { estimates: { office: { car: [20, 35] } } }
        : {}),
      ...(sample.providerId === "demo:3" ? { destination: "search" } : {}),
    }));
    save({ version: 1, startedAt, observations: current, previous });
    const checked = ["--file", file, "--limit", "10"];
    const summary = run(["top", ...checked]);
    expect(summary).toMatchObject({
      complete: true,
      returned: 5,
      shortfall: 5,
      unchecked: 2,
      borderlineCount: 1,
      unverifiedCount: 2,
    });
    for (const mode of ["top", "compare", "recommend"]) {
      const result = run([mode, ...checked, "--details"]);
      expect(result).toMatchObject({ mode, returned: 5, shortfall: 5 });
      expect(
        result.ranked.map(({ page, providerId }: Ref) => ({
          page,
          providerId,
        })),
      ).toEqual(Array.from("04567", ref));
      expect(result.borderline).toMatchObject([
        { ...ref("2"), reasons: ["office_borderline"] },
      ]);
      expect(result.unverified).toContainEqual(
        expect.objectContaining({ ...ref("1"), contact: "do_not_contact" }),
      );
      expect(result.unverified).toContainEqual(
        expect.objectContaining({ ...ref("3"), publication: "redirect" }),
      );
    }
    expect(run(["status"], "broken").queue).toMatchObject({
      status: "unavailable",
      pending: null,
      total: null,
    });
    const partial = run(["top", ...checked, "--details"], "broken");
    expect(partial).toMatchObject({
      complete: false,
      ranked: [],
      returned: 0,
      shortfall: null,
    });
    expect(partial.unverified).toContainEqual(
      expect.objectContaining({ ...ref("1"), contact: "do_not_contact" }),
    );

    save({
      version: 1,
      startedAt,
      observations: current,
      previous: { ...previous, historyVersion: "private-token" },
    });
    const diagnostic = invoke(["top", ...checked], "invalid");
    expect(diagnostic).toMatchObject({ status: 1, stdout: "" });
    expect(diagnostic.stderr).toMatch(/^Invalid previous report/);
    expect(diagnostic.stderr).not.toMatch(/demo:|example\.test|[a-f0-9]{32}/);
    save({ version: 1, startedAt, observations: current, previous });
    inventory[2].properties["Listing ID"] = rich("demo:changed");
    reject(["top", ...checked], "normal");
    writeFileSync(file, '{"private":');
    reject(["top", ...checked], "invalid");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
