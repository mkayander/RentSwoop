import { URL } from "node:url";
import { test, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  checkProfile,
  example,
  hash,
  diff,
  planner,
  templates,
  taskStatus,
  schemas,
  type State,
} from "../scripts/installation.ts";
import { provision } from "../scripts/install-cloud.ts";
import { workspace, type Api } from "../scripts/install-workspace.ts";

const inventory = "a".repeat(32),
  queue = "b".repeat(32);
const base = { ...example, mode: "base" as const, rights: true };
const fresh = (): State => ({ target: "test", sources: {} });
test("offline plan includes synthetic preview, ignores credentials and rejects writes", () => {
  for (const args of [
    ["plan", "--demo"],
    ["doctor", "--demo"],
    ["resume", "--demo"],
  ]) {
    const r = spawnSync(
      process.execPath,
      ["scripts/install.ts", "setup", ...args],
      {
        cwd: new URL("../", import.meta.url),
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          npm_config_user_agent: "pnpm/12.30.1",
          RENTSWOOP_NOTION: "sentinel",
        },
      },
    );
    expect(r.stdout).not.toContain("sentinel");
    expect(JSON.parse(r.stdout).exit).toBe(args[0] === "resume" ? 1 : 0);
  }
});
test("one validated profile and deterministic approval with target drift detection", () => {
  for (const patch of [
    { policy: { budget: -1 } },
    { zone: "invalid" },
    { token: "sensitive" },
    { inventory, queue: inventory },
    { bot: "a" },
  ])
    expect(() => checkProfile({ ...example, ...patch })).toThrow(
      /profile|time zone|source|policy/i,
    );
  function plan(p = example) {
    const { step, result } = planner(checkProfile(p), fresh());
    step("inventory", "create", "New table", async () => {});
    return result();
  }
  expect(plan()).toEqual(plan(JSON.parse(JSON.stringify(example))));
  expect(plan({ ...example, account: "a".repeat(32) }).approval).not.toEqual(
    plan().approval,
  );
  expect(JSON.stringify(plan())).not.toContain(example.account);
});
test("role inventory isolates installations and treats incomplete discovery as manual", () => {
  const a = templates(example, { inventory })[0];
  const b = templates(
    { ...example, installation: "other", areas: ["another"] },
    { inventory: queue },
  )[0];
  const task = {
    id: "t",
    role: a.role,
    digest: hash(a),
    installation: a.installation,
    observed: false,
  };
  expect(JSON.stringify(b)).not.toContain(inventory);
  expect(taskStatus(a)).toBe("unsupported");
  expect(taskStatus(a, [task, task])).toBe("ambiguous");
  expect(taskStatus(a, [task])).toBe("configured");
  expect(taskStatus(a, [{ ...task, observed: true }])).toBe("observed");
  expect(taskStatus(b, [task])).toBe("create");
  expect(taskStatus({ ...a, zone: "Europe/Madrid" }, [task])).toBe("change");
});
test("Notion adds only missing fields and rejects ambiguous title or incompatible types", () => {
  const { conflicts, add } = diff(schemas.inventory, {
    Name: { type: "title" },
    Notes: { type: "rich_text" },
    Rent: { type: "url" },
  });
  expect(conflicts).toEqual(["Apartment", "Rent"]);
  expect(add).not.toHaveProperty("Notes");
  expect(add).toHaveProperty("Rating");
});
test("paginate parent, stop after lost creation, verify adoption and unchanged replay", async () => {
  const state = fresh();
  const api = vi.fn<(path: string) => Promise<unknown>>(
    async (path: string) => {
      if (path === "databases") throw Error("lost");
      if (path.startsWith("data_sources/"))
        return {
          id: inventory,
          properties: Object.fromEntries(
            Object.entries(schemas.inventory).map(([k, type]) => [k, { type }]),
          ),
        };
      return {
        results: [],
        has_more: !path.includes("start_cursor"),
        next_cursor: "next",
      };
    },
  );
  const first = planner(base, state);
  await workspace(example, state, first.step, api as Api);
  expect(api).not.toHaveBeenCalled();
  const p = planner(base, state);
  await workspace(base, state, p.step, api as Api);
  expect(api).toHaveBeenCalledTimes(2);
  state.pending = "inventory";
  await expect(p.runs.get("inventory")!()).rejects.toThrow("lost");
  const retry = planner(base, state);
  await workspace(base, state, retry.step, api as Api);
  expect(retry.result().approval).toBeUndefined();
  const adopted = planner(base, state);
  await workspace({ ...base, inventory }, state, adopted.step, api as Api);
  expect(adopted.result().exit).toBe(0);
  expect(adopted.runs.size).toBe(0);
  expect(api.mock.calls.filter(([path]) => path === "databases")).toHaveLength(
    1,
  );
});
test("clean installation verifies each side effect, resumes without repeats and protects the active webhook", async () => {
  const db = new DatabaseSync(":memory:");
  const schema = readFileSync(
    new URL("../schema.sql", import.meta.url),
    "utf8",
  );
  const template = JSON.parse(
    readFileSync(new URL("../wrangler.json", import.meta.url), "utf8"),
  );
  const state: State = { ...fresh(), sources: { inventory } };
  const uuid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  let installation = base.installation,
    selected = false;
  let webhook = "",
    pair = "",
    worker = false,
    created = false;
  const writes: string[] = [];
  let schedules: unknown[] = [],
    secrets: string[] = [];
  type Service = Parameters<typeof provision>[3];
  const service: Service = {
    template,
    schema,
    request: async () => new Response("v1.0.0"),
    token: "never-expose",
    notion: "never-expose",
    ask: async (q) => {
      if (q.includes("/pair")) pair = q.split(": ")[1].trim();
      return "YES";
    },
    write: (config) => {
      writes.push("config");
      service.live = config;
    },
    run: ([method], input) => {
      writes.push(method);
      if (method === "d1") db.exec(schema);
      if (method === "deploy") worker = true;
      if (method === "secret") secrets = Object.keys(JSON.parse(input!));
      return "";
    },
    cloud: (async (path: string, method: string, body: { sql: string }) => {
      if (path === "workers/subdomain") return { subdomain: "example" };
      if (path.endsWith("/settings"))
        return worker
          ? {
              bindings: [
                { name: "DB", id: uuid },
                { name: "NOTION_SOURCE", text: inventory },
                { name: "INSTALLATION", text: installation },
                ...(selected
                  ? [{ name: "CATALOG_SELECTION", type: "json" }]
                  : []),
                ...secrets.map((name) => ({ name, type: "secret_text" })),
              ],
            }
          : null;
      if (path.endsWith("/schedules")) {
        if (method === "PUT") {
          writes.push("schedule");
          schedules = body as unknown as unknown[];
        }
        return { schedules };
      }
      if (path.endsWith("/query"))
        return [{ success: true, results: db.prepare(body.sql).all() }];
      if (path.startsWith("d1/database?")) return created ? [{ uuid }] : [];
      if (path === "d1/database") {
        created = true;
        writes.push("db");
      }
      return { uuid, name: "rentswoop-" + base.bot };
    }) as Api,
    telegram: (async (method: string, body: { url: string }) => {
      const chat = { type: "group", id: -100 },
        from = { id: 1, is_bot: false };
      switch (method) {
        case "getMe":
          return { id: Number(base.bot), username: "example" };
        case "getWebhookInfo":
          return { url: webhook, allowed_updates: ["callback_query"] };
        case "getChat":
          return chat;
        case "getChatMember":
          return { user: from, status: "member" };
        case "getChatMemberCount":
          return 2;
        case "getUpdates":
          return [{ message: { text: pair, chat, from } }];
        case "setWebhook":
          writes.push("hook");
          webhook = body.url;
          return true;
        default:
          throw Error("unexpected call");
      }
    }) as Service["telegram"],
  };
  async function inspect() {
    const p = planner(base, state);
    await provision(base, state, p.step, service);
    return p;
  }
  {
    const cloud = service.cloud;
    service.cloud = (async (path: string, method?: string, body?: unknown) => {
      if (method === "POST") throw Error("free tier exhausted");
      return cloud(path, method, body);
    }) as Api;
    const noCapacity = await inspect();
    await expect(noCapacity.runs.get("database")!()).rejects.toThrow(
      "free tier exhausted",
    );
    expect(writes).toEqual([]);
    service.cloud = cloud;
  }
  for (const id of [
    "database",
    "bindings",
    "schema",
    "worker",
    "pair",
    "webhook",
    "activation",
    "sync",
  ]) {
    const p = await inspect();
    expect(p.result().next).toBe(id);
    expect(p.result().approval).toBeTruthy();
    expect(JSON.stringify(p.result())).not.toContain("never-expose");
    state.pending = id;
    await p.runs.get(id)!();
    const resume = await inspect();
    expect(resume.result().actions.find((a) => a.id === id)?.decision).toBe(
      "reuse",
    );
    delete state.pending;
  }
  expect((await inspect()).runs.size).toBe(0);
  expect(writes).toEqual([
    "db",
    "config",
    "d1",
    "deploy",
    "secret",
    "hook",
    "schedule",
    "config",
  ]);
  installation = "other-household";
  await expect(inspect()).rejects.toThrow("ownership");
  installation = base.installation;
  selected = true;
  await expect(inspect()).rejects.toThrow("ownership");
  selected = false;
  service.live!.vars.CATALOG_SELECTION = { mode: "d1" };
  await expect(inspect()).rejects.toThrow("identity");
  delete service.live!.vars.CATALOG_SELECTION;
  service.live!.vars.INSTALLATION = "stale";
  await expect(inspect()).rejects.toThrow("identity");
  service.live!.vars.INSTALLATION = base.installation;
  const automated = {
    ...base,
    mode: "automated" as const,
    queueConfirmed: true,
  };
  state.sources.queue = queue;
  const { menu } = await import("../scripts/commands.ts");
  const telegram = service.telegram;
  service.telegram = (async (
    method: string,
    body: { language_code: string },
  ) => {
    if (method === "getMyCommands") return menu(body.language_code);
    if (method === "getWebhookInfo")
      return { url: webhook, allowed_updates: ["callback_query", "message"] };
    return telegram(method as "getMe", body);
  }) as Service["telegram"];
  secrets.push("COMMAND_HOOK", "VERIFICATION_SOURCE");
  const upgraded = planner(automated, state);
  await provision(automated, state, upgraded.step, service);
  expect(upgraded.result().exit).toBe(0);
  expect(upgraded.runs.size).toBe(0);
  service.telegram = telegram;
  schedules = [];
  service.live!.triggers.crons = [];
  webhook = "";
  delete state.pair;
  await expect(inspect()).rejects.toThrow("existing credentials");
  expect(writes).toHaveLength(8);
  webhook = "https://unrelated.example/";
  await expect(inspect()).rejects.toThrow("identity");
  db.close();
});
test("adoption preserves custom owner fields and reports missing permissions", async () => {
  const p = { ...base, inventory };
  const fields = Object.fromEntries(
    Object.entries(schemas.inventory).map(([k, type]) => [k, { type }]),
  );
  delete fields.Rating;
  const api = (async () => ({
    id: inventory,
    properties: { ...fields, Private: { type: "number" } },
  })) as Api;
  const plan = planner(p, fresh());
  await workspace(p, fresh(), plan.step, api, "Private");
  expect(plan.result().exit).toBe(0);
  expect(JSON.stringify(plan.result())).not.toContain("Private");
  const missing = planner(p, fresh());
  await workspace(p, fresh(), missing.step, api, "Absent");
  expect(missing.result().approval).toBeUndefined();
  expect(missing.result().exit).toBe(2);
  await expect(
    workspace(p, fresh(), missing.step, async () => {
      throw Error("permission denied");
    }),
  ).rejects.toThrow("permission denied");
});
test("interrupted creation cannot be repeated without observing the original result", () => {
  const state = { ...fresh(), pending: "database" };
  const plan = planner(base, state);
  plan.step("database", "create", "New database", async () => {
    throw Error("capacity");
  });
  expect(plan.result().installation).toBe("interrupted");
  expect(plan.result().approval).toBeUndefined();
  const resumed = planner(base, state);
  resumed.step("database", "reuse", "Verified database ID");
  resumed.step("bindings", "create", "Local config", async () => {});
  expect(resumed.result().approval).toBeTruthy();
});
