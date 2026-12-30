import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import { defaultPolicy } from "@rentswoop/housing";
import { actorReport, readiness } from "../scripts/catalog-readiness.ts";
import { hash } from "../scripts/installation.ts";
import { sample } from "./catalog-capacity.ts";

const now = Date.now();
const target = {
  workspace: "private-workspace",
  household: "demo",
  installation: "sample",
  epoch: 2,
};
const origin = "https://trial.example.test";
const envelope = { version: 1, target, origin };
const base = sample(16, now);
const comparison = {
  target,
  watermark: 16,
  policyDigest: hash("policy"),
  first: { ...base, started: now - 1 },
  second: base,
  shadow: base,
  since: now - 86400000,
  delivered: [],
  policy: defaultPolicy,
  rating: "Rating",
  floor: 75,
  cap: 3,
};
const phase = {
  samples: 100,
  reads: 4000,
  writes: 200,
  requests: 300,
  queries: 30,
  external: 10,
  accountBytes: 20000,
  databaseBytes: 15000,
  cpuP95Ms: 2,
  cpuP99Ms: 3,
  cpuMaxMs: 4,
};
const report = {
  hosted: true,
  measuredAt: now,
  storageDays: 99,
  payloadDays: 70,
  steady: phase,
  peak: phase,
  recovery: phase,
};
const bundle = { ...envelope, comparison, capacity: { target, report } };
function actors(source: string) {
  const scheduler = hash("scheduler");
  const tasks = ["mail", "review", "photos"].map((role) => {
    const trigger = role === "mail" ? "gmail" : "clock";
    return {
      id: role,
      role,
      trigger,
      installation: target.installation,
      digest: hash(role),
      paused: false,
      configuredAt: now - 400,
      receipt: {
        task: role,
        trigger,
        digest: hash(role),
        at: now - 200,
        id: "run-" + role,
        success: true,
      },
    };
  });
  const roles = ["mail", "discovery", "reviewer", "recovery", "photo"];
  const proofs = roles.map((actor) => ({
    version: 1,
    source,
    actor,
    scope: hash([
      origin,
      target.installation,
      target.workspace,
      target.household,
      target.epoch,
    ]),
    grant: hash("grant-" + actor),
    command: hash(actor),
    run:
      "run-" +
      (actor === "mail" ? "mail" : actor === "photo" ? "photos" : "review"),
    checkedAt: now,
  }));
  const pins = {
    origin,
    target,
    scheduler,
    since: now - 300,
    actors: Object.fromEntries(
      proofs.map(({ actor, grant, command, run }) => [
        actor,
        { grant, command, run, task: run.slice(4), digest: hash(run.slice(4)) },
      ]),
    ),
  };
  return {
    source,
    pins,
    inventory: {
      version: 2,
      target: scheduler,
      inspectedAt: now - 50,
      complete: true,
      gmail: true,
      clock: true,
      tasks,
    },
    proofs,
  };
}
test("a complete comparison and fresh capacity never authorize external actions", async () => {
  const input = {
    ...bundle,
    actors: actors("original"),
    checks: { fenced: true, reconciled: true },
  };
  const result = await readiness(input, undefined, now);
  expect(result).toMatchObject({
    source: "source_consistent",
    comparison: "equal",
    decision: "hold",
    capacityReasons: [],
    actors: { state: "original", ownership: "unchanged" },
  });
  expect(result.blockers).toEqual([
    "backup",
    "restore",
    "schema",
    "mapping",
    "view",
    "drained",
    "fenced",
    "reconciled",
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /private-workspace|https|idealista|sample/,
  );
  expect(
    actorReport({ ...input, target: { ...target, epoch: 3 } }, now).state,
  ).toBe("blocked");
  expect(actorReport(input, now + 3600000).state).toBe("blocked");
  expect(
    (await readiness({ ...input, actors: actors("simulated") }, undefined, now))
      .blockers,
  ).toContain("actors");
});
test("independent failures and crossed reports remain held", async () => {
  const changed = structuredClone(base);
  changed.inventory[0].properties.Notes = {
    rich_text: [{ plain_text: "private" }],
  };
  const outcome = await readiness(
    {
      ...bundle,
      comparison: { ...comparison, shadow: changed },
      capacity: { target: { ...target, household: "other" }, report },
      restore: { target },
    },
    ["not-used", "not-used"],
    now,
  );
  expect(outcome).toMatchObject({
    comparison: "mismatch",
    capacityReasons: ["invalid"],
    restore: "invalid",
  });
  expect(outcome.blockers).toEqual(
    expect.arrayContaining(["actors", "restore", "parity", "headroom"]),
  );
  for (const evidence of [
    null,
    {},
    { ...bundle, comparison: { ...comparison, first: base } },
    { ...bundle, comparison: { ...comparison, cap: null } },
    { ...bundle, comparison: { ...comparison, floor: 101 } },
    {
      ...bundle,
      comparison: { ...comparison, shadow: { ...base, started: now - 900001 } },
    },
  ])
    expect((await readiness(evidence, undefined, now)).blockers).toContain(
      "parity",
    );
});
test("CLI reserves success for original actor evidence and redacts malformed input", () => {
  const script = fileURLToPath(
    new URL("../scripts/catalog-readiness.ts", import.meta.url),
  );
  for (const [mode, source, status] of [
    ["actors", "original", 0],
    ["actors", "simulated", 2],
    ["report", "original", 2],
    ["--live", "original", 2],
    ["actors", "invalid", 2],
  ] as const) {
    const result = spawnSync(process.execPath, [script, mode], {
      input:
        source === "invalid"
          ? "private-workspace"
          : JSON.stringify({ ...bundle, actors: actors(source) }),
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.status).toBe(status);
    expect(result.stdout + result.stderr).not.toMatch(
      /private-workspace|https|idealista|sample/,
    );
  }
});
