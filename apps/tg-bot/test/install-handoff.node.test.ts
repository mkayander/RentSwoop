import { expect, test } from "vitest";
import {
  hash,
  templates,
  example,
  type State,
} from "../scripts/installation.ts";
import {
  handoff,
  disconnectPlan,
  submitHandoff,
  type SchedulerCheckpoint,
  type ProviderAudit,
} from "../scripts/install-handoff.ts";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";

const now = Date.now();
const profile = { ...example, rights: true };
const state: State = {
  target: hash([profile.account, profile.bot, profile.installation]),
  sources: { inventory: "1".repeat(32), queue: "2".repeat(32) },
  worker: true,
};
const audit: ProviderAudit = {
  version: 2,
  target: state.target,
  principal: "private",
  revision: "r1",
  complete: true,
  gmail: true,
  clock: true,
  write: true,
  exclusive: true,
  managed: [],
  tasks: [],
  inspectedAt: now,
};
function stage(
  data: ProviderAudit,
  operation = "prepare",
  prior?: SchedulerCheckpoint,
) {
  return handoff(profile, state, data, prior, "mail", operation, now);
}
test("a lost response, repeated approval, paused update, separate activation and disconnect preserve one job", async () => {
  const data = structuredClone(audit);
  let writes = 0,
    lost = true;
  const custom = "private instructions";
  type Host = Parameters<typeof submitHandoff>[3];
  const host: Host = {
    inspect: async () => structuredClone(data),
    applyOnce: async (request, change) => {
      expect(change.revision).toBe(data.revision);
      expect(change.id).toBe(data.tasks[0]?.id ?? null);
      expect(change.expected).toBe(data.tasks[0]?.digest ?? null);
      const task = {
        id: "owned",
        custom,
        installation: profile.installation,
        role: "mail",
        trigger: "gmail" as const,
        configuredAt: now,
        paused: change.paused,
        digest: change.desired,
      };
      data.tasks = [task];
      data.managed = [task.id];
      data.revision = "r" + (++writes + 1);
      data.change = {
        request,
        task: task.id,
        revision: data.revision,
        outcome: "applied",
      };
      if (lost) {
        lost = false;
        throw Error("lost");
      }
    },
  };
  const first = stage(data).checkpoint!;
  const apply = (saved: SchedulerCheckpoint) =>
    submitHandoff(profile, state, saved, host, () => now);
  await expect(apply(first)).rejects.toThrow("lost");
  const restarted = JSON.parse(JSON.stringify(first));
  expect(await apply(restarted)).toBe("confirmed");
  expect(writes).toBe(1);
  expect(data.tasks[0].paused).toBe(true);
  const reconciled = stage(data, "prepare", restarted).checkpoint!;
  expect(stage(data, "prepare", reconciled).status).toBe("paused");
  for (const operation of ["enable", "pause"]) {
    const next = stage(data, operation, reconciled).checkpoint!;
    expect(await apply(next)).toBe("confirmed");
    expect(data.tasks[0].paused).toBe(operation === "pause");
    expect(data.tasks[0]).toMatchObject({ custom });
  }
  expect(writes).toBe(3);
  expect(data.tasks).toHaveLength(1);
});
test("stale, revoked, ambiguous and cross-household approvals never invoke the adapter", async () => {
  const saved = stage(audit).checkpoint!;
  let writes = 0;
  for (const delta of [
    { gmail: false },
    { revision: "r2" },
    { principal: "other" },
    { exclusive: false },
    { write: false },
    { complete: false },
    { target: "other" },
    { inspectedAt: 1 },
  ]) {
    await expect(
      submitHandoff(
        profile,
        state,
        saved,
        {
          inspect: async () => ({ ...audit, ...delta }),
          applyOnce: async () => {
            writes++;
          },
        },
        () => now,
      ),
    ).rejects.toThrow(/held/);
  }
  expect(writes).toBe(0);
  const task = {
    id: "task",
    role: "mail",
    installation: profile.installation,
    trigger: "gmail" as const,
    digest: hash("older"),
    configuredAt: now,
    paused: false,
  };
  const live = { ...audit, tasks: [task], managed: ["task"] };
  expect(() => stage(live)).toThrow(/held/);
  expect(() => stage({ ...live, tasks: [task, task] })).toThrow(/held/);
  expect(() => stage({ ...live, managed: [] }, "pause")).toThrow(/held/);
  expect(stage({ ...live, tasks: [{ ...task, paused: true }] }).status).toBe(
    "change",
  );
  expect(stage(audit, "prepare", saved).status).toBe("pending");
  expect(
    stage(
      {
        ...audit,
        change: {
          request: saved.pending!.request,
          revision: audit.revision,
          task: null,
          outcome: "rejected",
        },
      },
      "prepare",
      saved,
    ).status,
  ).toBe("rejected");
});
test("CLI persists a single private intent without service credentials, refuses stale inventory and suppresses repeat writes", () => {
  const root = mkdtempSync(join(tmpdir(), "scheduler-"));
  try {
    const cwd = join(root, "apps", "tg-bot"),
      dir = join(cwd, ".rentswoop");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const save = (file: string, value: unknown) =>
      writeFileSync(join(dir, file + ".json"), JSON.stringify(value), {
        mode: 0o600,
      });
    writeFileSync(join(root, ".nvmrc"), process.versions.node);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ packageManager: "pnpm@12.30.1" }),
    );
    save("profile", profile);
    save("state", state);
    save("templates", templates(profile, state.sources));
    save("tasks", audit);
    const run = (...args: string[]) => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../scripts/install.ts", import.meta.url)),
          "setup",
          ...(args[0] === "disconnect"
            ? []
            : ["schedule", "--role", "mail", "--operation", "prepare"]),
          ...args,
        ],
        {
          cwd,
          env: {
            PATH: process.env.PATH,
            npm_config_user_agent: "pnpm/12.30.1",
          },
          encoding: "utf8",
        },
      );
      expect(result.stdout).not.toContain(profile.mailFilter);
      expect(result.stdout).not.toContain(state.target);
      return JSON.parse(result.stdout);
    };
    const { approval } = run();
    expect(approval).toBeTruthy();
    save("tasks", { ...audit, revision: "stale" });
    expect(run("--approve", approval).exit).toBe(1);
    save("tasks", audit);
    expect(run("--approve", approval).status).toBe("pending");
    expect(run("--approve", approval).exit).toBe(1);
    const pending = JSON.parse(
      readFileSync(join(dir, "scheduler.json"), "utf8"),
    ).pending;
    expect(pending.request).toBe(approval);
    expect(pending.change.paused).toBe(true);
    expect(run("disconnect").exit).toBe(1);
    save("scheduler", { account: hash([state.target, audit.principal]) });
    expect(run("disconnect")).toMatchObject({
      next: "verify_drain_and_worker_schedule",
      exit: 0,
    });
    expect(run("disconnect", "--approve", approval).exit).toBe(1);
    expect(run("disconnect", "--demo").exit).toBe(1);
    save("tasks", { ...audit, principal: "other" });
    expect(run("disconnect").exit).toBe(1);
    save("tasks", audit);
    writeFileSync(
      join(cwd, "wrangler.live.json"),
      JSON.stringify({
        name: "rentswoop-" + profile.bot,
        vars: {
          INSTALLATION: profile.installation,
          NOTION_SOURCE: state.sources.inventory,
          CATALOG_SELECTION: { mode: "d1" },
        },
      }),
    );
    expect(run().exit).toBe(1);
  } finally {
    rmSync(root, { recursive: true });
  }
});
test("rescheduling changes only a paused review and a denied request needs a new approval", () => {
  const role = "review";
  const template = templates(profile, state.sources)[1];
  const timed = {
    ...audit,
    gmail: false,
    managed: ["timer"],
    tasks: [
      {
        id: "timer",
        installation: profile.installation,
        role,
        trigger: "clock" as const,
        paused: true,
        digest: hash(template),
        configuredAt: now,
      },
    ],
  };
  const changed = { ...profile, schedule: "10:30" };
  const review = (data: ProviderAudit, checkpoint?: SchedulerCheckpoint) =>
    handoff(changed, state, data, checkpoint, role, "prepare", now);
  const next = review(timed);
  expect(next.checkpoint?.pending?.change).toMatchObject({
    id: "timer",
    expected: hash(template),
    template: { time: "10:30" },
    paused: true,
  });
  const rejected = review(
    {
      ...timed,
      change: {
        request: next.approval!,
        revision: timed.revision,
        task: "timer",
        outcome: "rejected",
      },
    },
    next.checkpoint,
  );
  expect(rejected.status).toBe("rejected");
  expect(review(timed, rejected.checkpoint).approval).not.toBe(next.approval);
  expect(() => review({ ...timed, clock: false })).toThrow(/held/);
});
test("a stale profile, malformed local checkpoint or duplicate unselected task ID holds all action", () => {
  const saved = stage(audit).checkpoint!;
  const task = {
    id: "shared",
    role: "review",
    installation: profile.installation,
    trigger: "clock" as const,
    digest: hash("older"),
    configuredAt: now,
    paused: true,
  };
  expect(() =>
    stage({ ...audit, tasks: [task, { ...task, role: "photos" }] }),
  ).toThrow(/held/);
  for (const malformed of [
    null,
    { account: saved.account, pending: false },
    { account: saved.account, previous: 5 },
  ]) {
    expect(() =>
      stage(audit, "prepare", malformed as unknown as SchedulerCheckpoint),
    ).toThrow(/held/);
  }
  expect(() =>
    handoff(
      { ...profile, schedule: "12:00" },
      state,
      audit,
      saved,
      "mail",
      "prepare",
      now,
    ),
  ).toThrow(/held/);
  expect(() =>
    handoff(
      profile,
      { ...state, db: "other" },
      audit,
      saved,
      "mail",
      "prepare",
      now,
    ),
  ).toThrow(/held/);
});

test("two household disconnects find retired photo jobs and never change the other household", () => {
  function fixture(installation: string, marker: string) {
    const p = {
      ...profile,
      installation,
      bot: marker,
      account: marker.repeat(32),
    };
    const target = hash([p.account, p.bot, installation]);
    const local = { ...state, target };
    const principal = "account-" + marker;
    const saved = { account: hash([target, principal]) };
    const task = {
      id: "photo-" + marker,
      installation,
      role: "photos",
      trigger: "clock" as const,
      configuredAt: now,
      paused: false,
      digest: hash("older-template"),
    };
    const data = {
      ...audit,
      target,
      principal,
      tasks: [task],
      managed: [task.id],
    };
    return { p, local, saved, data };
  }
  const left = fixture("first", "1"),
    right = fixture("second", "2");
  const original = structuredClone(right);
  left.data.tasks.push(right.data.tasks[0]);
  const { p, local, saved, data } = left;
  const inspect = () => disconnectPlan(p, local, data, saved, now);
  expect(() => disconnectPlan(p, local, data, right.saved, now)).toThrow(
    /held/,
  );
  expect(() => disconnectPlan(p, local, right.data, saved, now)).toThrow(
    /held/,
  );
  expect(() =>
    disconnectPlan(p, local, { ...data, complete: false }, saved, now),
  ).toThrow(/held/);
  expect(() =>
    disconnectPlan(p, local, { ...data, managed: [] }, saved, now),
  ).toThrow(/held/);
  expect(inspect()).toMatchObject({
    exit: 2,
    roles: [
      { status: "absent" },
      { status: "absent" },
      { status: "pause_required" },
    ],
  });
  expect(JSON.stringify(inspect())).not.toContain(data.principal);
  data.write = false;
  expect(inspect().next).toBe("pause_owned_tasks_in_provider");
  data.write = true;
  const plan = (role: string, op: string) =>
    handoff(p, local, data, saved, role, op, now);
  expect(() => plan("review", "prepare")).toThrow(/held/);
  expect(() => plan("photos", "enable")).toThrow(/held/);
  const pause = plan("photos", "pause");
  expect(pause.checkpoint?.pending?.change).toMatchObject({
    id: data.tasks[0].id,
    paused: true,
    desired: data.tasks[0].digest,
  });
  expect(() => disconnectPlan(p, local, data, pause.checkpoint, now)).toThrow(
    /held/,
  );
  data.tasks[0].paused = true;
  expect(inspect()).toMatchObject({
    exit: 0,
    next: "verify_drain_and_worker_schedule",
  });
  expect(plan("photos", "pause").approval).toBeUndefined();
  expect(plan("review", "prepare").approval).toBeTruthy();
  expect(right).toEqual(original);
  expect(
    disconnectPlan(right.p, right.local, right.data, right.saved, now).exit,
  ).toBe(2);
});

test("conflicting receipt and unchanged inventory retain the pending request without retry", async () => {
  const saved = stage(audit).checkpoint!;
  const original = structuredClone(saved);
  let writes = 0;
  for (const outcome of ["applied", "rejected"] as const) {
    const before = {
      ...audit,
      change: {
        request: saved.pending!.request,
        revision: "other",
        task: "unexpected",
        outcome,
      },
    };
    expect(
      await submitHandoff(
        profile,
        state,
        saved,
        {
          inspect: async () => before,
          applyOnce: async () => {
            writes++;
          },
        },
        () => now,
      ),
    ).toBe("pending");
    expect(stage(before, "prepare", saved).approval).toBeUndefined();
  }
  expect(writes).toBe(0);
  expect(saved).toEqual(original);
});

test("inconsistent ownership blocks preparations and never hides an existing job at disconnect", () => {
  const task = {
    id: "review-job",
    role: "review",
    installation: profile.installation,
    trigger: "clock" as const,
    configuredAt: now,
    paused: false,
    digest: hash("older"),
  };
  const saved = { account: hash([state.target, audit.principal]) };
  const owned = { ...audit, tasks: [task], managed: [task.id] };
  expect(stage(owned).status).toBe("create");
  expect(() => stage({ ...owned, managed: [] })).toThrow(/held/);
  expect(() =>
    stage({
      ...owned,
      tasks: [task, { ...task, id: "other" }],
      managed: [task.id, "other"],
    }),
  ).toThrow(/held/);
  for (const installation of ["", " ", profile.installation + " ", "OTHER"]) {
    const unsafe = { ...audit, tasks: [{ ...task, installation }] };
    expect(() => stage(unsafe)).toThrow(/held/);
    expect(() => disconnectPlan(profile, state, unsafe, saved, now)).toThrow(
      /held/,
    );
  }
  expect(() => disconnectPlan(profile, state, owned, saved, NaN)).toThrow(
    /held/,
  );
  const conflict = {
    ...owned,
    tasks: [
      task,
      {
        ...task,
        role: "mail",
        trigger: "gmail" as const,
        id: "unknown",
        installation: "",
      },
    ],
  };
  expect(
    handoff(profile, state, conflict, saved, "review", "pause", now).approval,
  ).toBeTruthy();
});
