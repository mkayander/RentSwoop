import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  linkSync,
  unlinkSync,
  mkdirSync,
  rmdirSync,
  lstatSync,
} from "node:fs";
import { previewDraft } from "@rentswoop/housing/setup";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import {
  hash,
  checkProfile,
  example,
  planner,
  templates,
  type State,
  type Profile,
} from "./installation.ts";
import { workspace, recoverSource, type Api } from "./install-workspace.ts";
import {
  handoff,
  disconnectPlan,
  type SchedulerCheckpoint,
} from "./install-handoff.ts";
import { schedulerStep } from "./install-scheduler.ts";
import { provision, sameInstallation } from "./install-cloud.ts";
import { credentialStore } from "./credentials.ts";
import { telegramClient } from "./telegram-setup.ts";
import { recoverDatabase } from "./install-recovery.ts";
import { prepareProfile } from "./install-prepare.ts";
import { wrangler } from "./wrangler.ts";

const dir = ".rentswoop",
  file = dir + "/profile.json",
  checkpoint = dir + "/state.json",
  live = "wrangler.live.json";
function save(path: string, data: unknown) {
  const tmp = path + "." + randomUUID();
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(tmp, path);
}
function read(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}
function privateFile(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("permissions");
  return read(path);
}
export function tools(node: string, pnpm: string) {
  return (
    node === readFileSync("../../.nvmrc", "utf8").trim().replace(/^v/, "") &&
    "pnpm@" + pnpm === read("../../package.json").packageManager
  );
}
export function service(base: string, token: string, cloud = false): Api {
  return async <T>(path: string, method = "GET", body?: unknown) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        ...(cloud ? {} : { "Notion-Version": "2026-12-01" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (
      cloud &&
      response.status === 404 &&
      method === "GET" &&
      path.endsWith("/settings")
    ) {
      const missing = await response.json<{ errors: { code: number }[] }>();
      if (missing.errors.some((e) => e.code === 10007)) return null as T;
    }
    if (!response.ok) throw Error("service");
    const data = await response.json<{ success: boolean; result: unknown }>();
    if (cloud && !data.success) throw Error("service");
    return (cloud ? data.result : data) as T;
  };
}
async function ask(question: string) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error("terminal");
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}
function privateDirectory() {
  const stat = lstatSync(dir);
  if (
    !stat.isDirectory() ||
    stat.mode & 0o077 ||
    stat.uid !== process.getuid?.()
  )
    throw Error("directory");
}
async function wizard(fromDraft = false) {
  let preferences;
  if (fromDraft) {
    privateDirectory();
    if (existsSync(file) || existsSync(live) || existsSync(checkpoint))
      throw Error("existing");
    const path = dir + "/draft.json";
    if (lstatSync(path).size > 16384) throw Error("draft");
    preferences = previewDraft(privateFile(path)).profile;
    if (
      (await ask(
        "Confirm you reviewed this household's draft in the browser. Type YES to import its preferences: ",
      )) !== "YES"
    )
      throw Error("cancelled");
  }
  const mode =
    preferences?.mode ?? (await ask("Mode (demo, base, automated) [demo]: "));
  if (!mode || mode === "demo") return false;
  if (!["base", "automated"].includes(mode) || existsSync(file))
    throw Error("mode");
  const data: Record<string, unknown> = { mode, rights: false, ...preferences };
  for (const field of [
    "installation",
    "account",
    "bot",
    "zone",
    "parent",
    "inventory",
    "queue",
    "contacts",
    "areas",
    "operators",
    "policy",
    "schedule",
    "reviewer",
    "mailFilter",
  ]) {
    if (Object.hasOwn(data, field)) continue;
    const array = ["areas", "operators"].includes(field);
    const value = await ask(
      field +
        (array
          ? " (comma separated)"
          : field === "policy"
            ? " (JSON)"
            : field === "schedule"
              ? " (HH:mm)"
              : "") +
        ": ",
    );
    if (value)
      data[field] = array
        ? value.split(",").map((x) => x.trim())
        : field === "policy"
          ? JSON.parse(value)
          : value;
  }
  for (const field of ["monitor", "photos", "rights"])
    data[field] = (await ask(field + " (yes/no): ")) === "yes";
  if (mode === "automated") {
    data.archiveProcessedMail =
      (await ask(
        "Archive completed Gmail rental alerts after sync? (yes/no): ",
      )) === "yes";
    data.rentalChecks =
      (await ask(
        "Check originals, review the shortlist daily and audit mail coverage? (yes/no): ",
      )) === "yes";
  }
  checkProfile(data as Profile);
  if ((await ask("Save private local profile? Type YES: ")) !== "YES")
    throw Error("cancelled");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  return true;
}
function demo() {
  const preview = spawnSync(process.execPath, ["scripts/preview.ts"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH },
  });
  if (preview.status !== 0) throw Error("preview");
  return {
    version: 1,
    installation: "demo",
    actions: [
      {
        id: "preview",
        decision: "reuse",
        depends: [],
        effect: "Synthetic matching only",
        status: "ready",
      },
    ],
    fixture: preview.stdout.trim().split("\n"),
    example,
    exit: 0,
  };
}
function accountState(p: Profile) {
  const target = hash([p.account, p.bot, p.installation]);
  const state: State = existsSync(checkpoint)
    ? privateFile(checkpoint)
    : { target, sources: {} };
  if (state.target !== target) throw Error("target");
  return state;
}
function build(p: Profile, state: State) {
  const { step, result, runs } = planner(p, state);
  async function inspect() {
    let area = "notion";
    try {
      if (
        process.env.CLOUDFLARE_ACCOUNT_ID &&
        process.env.CLOUDFLARE_ACCOUNT_ID !== p.account
      ) {
        step(
          "account",
          "skip",
          "The selected account does not match CLOUDFLARE_ACCOUNT_ID.",
          undefined,
          undefined,
          "failed",
        );
        return;
      }
      const config = existsSync(live) ? read(live) : undefined;
      if (
        config &&
        !sameInstallation(config, p, p.inventory ?? state.sources.inventory)
      ) {
        step(
          "identity",
          "skip",
          "The live config does not match the selected bot and inventory.",
          undefined,
          undefined,
          "failed",
        );
        return;
      }
      const cache = credentialStore();
      const notion =
        process.env.RENTSWOOP_NOTION?.replace(/^Bearer\s+/i, "") ||
        cache.load("notion");
      await workspace(
        p,
        state,
        step,
        service("https://api.notion.com/v1/", notion),
        config?.vars.RATING_PROPERTY,
      );
      if (result().exit) return;
      if (p.mode === "automated") {
        const views = dir + "/views.json";
        const required = ["unfiltered", "Recovery", "Missing dates"];
        const confirmation = existsSync(views) ? privateFile(views) : undefined;
        if (
          confirmation?.inventory !== state.sources.inventory ||
          required.some((k) => confirmation[k] !== true)
        ) {
          step(
            "views",
            "skip",
            "Reuse the unfiltered table. Verify Recovery and Missing dates per docs/product/recovery.md and record checks in views.json.",
            undefined,
            { required },
          );
          return;
        }
        step(
          "views",
          "reuse",
          "Operator confirmed unfiltered inventory and both operational views.",
        );
      }
      area = "cloud";
      const cf = process.env.CLOUDFLARE_API_TOKEN;
      if (!cf || process.env.CLOUDFLARE_ACCOUNT_ID !== p.account)
        throw Error("account");
      const token = process.env.RENTSWOOP_TELEGRAM || cache.load("telegram");
      if (!/^\d+:[\w-]+$/.test(token)) throw Error("bot");
      const services = {
        token,
        notion,
        cloud: service(
          "https://api.cloudflare.com/client/v4/accounts/" + p.account + "/",
          cf,
          true,
        ),
        telegram: telegramClient(token, { log: () => {} }),
        template: read("wrangler.json"),
        schema: readFileSync("schema.sql", "utf8"),
        live: config,
        write: (data: unknown) => save(live, data),
        run: wrangler,
        ask,
      };
      await provision(p, state, step, services);
      if (p.mode === "automated" && state.worker) {
        area = "scheduler";
        const bundle = templates(p, state.sources);
        const path = dir + "/templates.json";
        if (!existsSync(path) || hash(privateFile(path)) !== hash(bundle))
          step(
            "templates",
            "change",
            "Render versioned private tasks locally. No remote writes.",
            async () => save(path, bundle),
          );
        else step("templates", "reuse", "Private templates up to date.");
        const inventory = dir + "/tasks.json";
        const tasks: unknown = existsSync(inventory)
          ? privateFile(inventory)
          : undefined;
        for (const template of bundle) {
          const { decision, status, details } = schedulerStep(
            template,
            state.target,
            tasks,
            Date.now(),
          );
          step(
            "task-" + template.role,
            decision,
            "Inspect all scheduler triggers and history. Preserve custom settings and verify the original run. See setup guide.",
            undefined,
            details,
            status,
          );
        }
      }
    } catch {
      step(
        area,
        "skip",
        area === "notion"
          ? "Check Notion access, selected parent or source IDs and pagination."
          : area === "cloud"
            ? "Check Cloudflare account, free capacity, D1, Worker, BotFather token, CHAT, OWNER_ID and active webhook. Stop on drift."
            : "Verify private task inventory and ownership.",
        undefined,
        undefined,
        "failed",
      );
    }
  }
  return { inspect, result, runs };
}
function prepare(approval?: string) {
  privateDirectory();
  const lock = dir + "/lock";
  mkdirSync(lock, { mode: 0o700 });
  try {
    if (
      [
        checkpoint,
        live,
        dir + "/scheduler.json",
        dir + "/tasks.json",
        dir + "/templates.json",
        dir + "/views.json",
      ].some((path) => existsSync(path))
    )
      throw Error("existing installation");
    const load = (name: string) => {
      const path = dir + "/" + name + ".json";
      if (lstatSync(path).size > 16384) throw Error("input");
      return privateFile(path);
    };
    const plan = prepareProfile(
      load("draft"),
      load("binding"),
      process.env.CLOUDFLARE_ACCOUNT_ID,
    );
    const ready = {
      version: 1,
      exit: 2,
      status: "prepared",
      next: "plan",
      activation: false,
    };
    if (!plan.profile.rights)
      return {
        version: 1,
        exit: 2,
        status: "pending consent",
        next: "notion access",
      };
    if (existsSync(file)) {
      if (hash(privateFile(file)) !== hash(plan.profile))
        throw Error("different profile");
      return ready;
    }
    if (approval === undefined)
      return {
        version: 1,
        exit: 2,
        status: "awaiting approval",
        next: "prepare",
        mode: plan.profile.mode,
        activation: false,
        approval: plan.approval,
      };
    if (approval !== plan.approval) throw Error("approval");
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify(plan.profile, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    try {
      linkSync(tmp, file);
    } finally {
      unlinkSync(tmp);
    }
    return ready;
  } finally {
    rmdirSync(lock);
  }
}
type HostGuard = {
  profile: string;
  beforeWrite: (action: string) => Promise<void>;
};
async function main(args = process.argv.slice(2), guard?: HostGuard) {
  const {
    positionals: [cmd, action, ...extra],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      demo: { type: "boolean" },
      "recover-source": { type: "boolean" },
      "recover-db": { type: "boolean" },
      draft: { type: "boolean" },
      role: { type: "string" },
      operation: { type: "string" },
      approve: { type: "string" },
      activate: { type: "boolean" },
    },
  });
  if (
    (values["recover-source"] && values["recover-db"]) ||
    ((values["recover-db"] || values["recover-source"]) &&
      ((action !== "plan" && action !== "resume") ||
        values.demo ||
        values.activate)) ||
    cmd !== "setup" ||
    (action === "prepare" && (values.demo || values.activate)) ||
    (action === "disconnect" && values.demo) ||
    (action !== "schedule" &&
      (values.role !== undefined || values.operation !== undefined)) ||
    (action === "schedule" &&
      (!values.role || !values.operation || values.demo || values.activate)) ||
    (values.draft && (action || values.demo || existsSync(file))) ||
    (action &&
      ![
        "prepare",
        "plan",
        "apply",
        "resume",
        "doctor",
        "schedule",
        "disconnect",
      ].includes(action)) ||
    extra.length
  )
    throw Error("arguments");
  const changing =
    action === "apply" ||
    action === "resume" ||
    ((action === "schedule" || action === "prepare") &&
      values.approve !== undefined);
  if (
    (changing && (!values.approve || values.demo)) ||
    (!changing && (values.approve || values.activate))
  )
    throw Error("arguments");
  if (
    !tools(
      process.versions.node,
      process.env.npm_config_user_agent?.match(/^pnpm\/([^ ]+)/)?.[1] ??
        spawnSync("pnpm", ["--version"], { encoding: "utf8" }).stdout?.trim(),
    )
  )
    return { version: 1, exit: 1, error: "Use .nvmrc and pinned pnpm" };
  if (action === "prepare") return prepare(values.approve);
  if (
    values.demo ||
    (!action && !existsSync(file) && !(await wizard(values.draft)))
  )
    return demo();
  if (!existsSync(file))
    return {
      version: 1,
      exit: 2,
      next: "Run pnpm rentswoop setup in a private terminal to save your profile.",
    };
  privateDirectory();
  const lock = dir + "/lock";
  if (changing) mkdirSync(lock, { mode: 0o700 });
  try {
    const p = checkProfile(privateFile(file));
    if (
      guard &&
      (guard.profile !== hash(p) ||
        p.account !== process.env.CLOUDFLARE_ACCOUNT_ID)
    )
      throw Error("wrong profile");
    const state = accountState(p);
    const scheduleFile = dir + "/scheduler.json";
    const previous: SchedulerCheckpoint | undefined = existsSync(scheduleFile)
      ? privateFile(scheduleFile)
      : undefined;
    if (action === "disconnect")
      return disconnectPlan(
        p,
        state,
        privateFile(dir + "/tasks.json"),
        previous,
        Date.now(),
      );
    if (action === "schedule") {
      if (existsSync(live)) {
        const config = read(live);
        if (!sameInstallation(config, p, state.sources.inventory))
          throw Error("wrong installation");
      }
      const inventory = privateFile(dir + "/tasks.json");
      if (
        hash(privateFile(dir + "/templates.json")) !==
        hash(templates(p, state.sources))
      )
        throw Error("stale templates");
      const { checkpoint: next, ...report } = handoff(
        p,
        state,
        inventory,
        previous,
        values.role!,
        values.operation!,
        Date.now(),
      );
      if (!changing) return report;
      if (!next || !report.approval || values.approve !== report.approval)
        throw Error("approval");
      save(scheduleFile, next);
      return {
        version: 1,
        exit: next.pending ? 2 : report.exit,
        status: next.pending ? "pending" : report.status,
      };
    }
    if (changing && previous?.pending) throw Error("pending scheduler request");
    if (values["recover-db"] || values["recover-source"]) {
      const cf = process.env.CLOUDFLARE_API_TOKEN;
      if (
        (values["recover-db"] &&
          (!cf || process.env.CLOUDFLARE_ACCOUNT_ID !== p.account)) ||
        existsSync(live) ||
        previous
      )
        throw Error("target");
      const candidate =
        dir + (values["recover-db"] ? "/database-id" : "/notion-database-id");
      const readId = () => {
        const st = lstatSync(candidate);
        if (
          !st.isFile() ||
          st.uid !== process.getuid?.() ||
          st.mode & 0o077 ||
          st.size > 64
        )
          throw Error("private file");
        return readFileSync(candidate, "utf8").trim();
      };
      const id = readId();
      const { checkpoint: recovered, ...report } = values["recover-source"]
        ? await recoverSource(
            p,
            state,
            id,
            service(
              "https://api.notion.com/v1/",
              process.env.RENTSWOOP_NOTION?.replace(/^Bearer\s+/i, "") ||
                credentialStore().load("notion"),
            ),
            values.approve,
          )
        : await recoverDatabase(
            p,
            state,
            id,
            service(
              "https://api.cloudflare.com/client/v4/accounts/" +
                p.account +
                "/",
              cf!,
              true,
            ),
            values.approve,
          );
      if (recovered) {
        if (
          !changing ||
          readId() !== id ||
          existsSync(live) ||
          existsSync(scheduleFile) ||
          hash(privateFile(file)) !== hash(p) ||
          hash(privateFile(checkpoint)) !== hash(state)
        )
          throw Error("drift");
        save(checkpoint, recovered);
      }
      return report;
    }
    const plan = build(p, state);
    await plan.inspect();
    const result = plan.result();
    if (!changing) {
      if (
        action === "doctor" &&
        state.db &&
        result.actions.some(
          (a) => a.id === "activation" && a.decision === "reuse",
        )
      ) {
        try {
          const cloud = service(
            "https://api.cloudflare.com/client/v4/accounts/" + p.account + "/",
            process.env.CLOUDFLARE_API_TOKEN!,
            true,
          );
          const recent = await cloud<
            { success: boolean; results: { runs: number }[] }[]
          >("d1/database/" + state.db + "/query", "POST", {
            sql: "SELECT COUNT(*) AS runs FROM scan_history WHERE finished>=(unixepoch()-3600)*1000 AND failure IS NULL",
          });
          const observed = recent[0]?.success && recent[0].results[0]?.runs > 0;
          return {
            ...result,
            scan: observed ? "observed" : "unconfirmed",
            exit: observed ? result.exit : 2,
          };
        } catch {
          return { ...result, scan: "unavailable", exit: 2 };
        }
      }
      return result;
    }
    if (
      result.next === "pair" &&
      (!process.stdin.isTTY || !process.stderr.isTTY)
    )
      throw Error("needs operator");
    if (hash(checkProfile(privateFile(file))) !== hash(p))
      throw Error("changed profile");
    if (
      result.approval !== values.approve ||
      !result.next ||
      (result.next === "activation" && !values.activate) ||
      result.actions.some((a) => a.status === "failed")
    )
      throw Error("approval");
    const run = plan.runs.get(result.next);
    if (!run) throw Error("manual");
    if (guard) {
      await guard.beforeWrite(result.next);
      if (
        hash(privateFile(file)) !== guard.profile ||
        p.account !== process.env.CLOUDFLARE_ACCOUNT_ID
      )
        throw Error("changed profile");
    }
    state.pending = result.next;
    if (
      (result.next === "inventory" ||
        result.next === "queue" ||
        result.next === "contacts") &&
      result.actions.some(
        (a) => a.id === result.next && a.decision === "create",
      )
    )
      state.sourceRequest = {
        role: result.next,
        profile: hash([p, state.sources]),
        attempt: randomUUID(),
      };
    else delete state.sourceRequest;
    if (result.next === "database" && !state.db)
      state.databaseRequest = {
        plan: values.approve!,
        profile: hash([p, state.sources]),
        attempt: randomUUID(),
      };
    else delete state.databaseRequest;
    save(checkpoint, state);
    await run();
    save(checkpoint, state);
    const check = build(p, state);
    await check.inspect();
    if (
      !check
        .result()
        .actions.some(
          (a) =>
            a.id === result.next &&
            a.decision === "reuse" &&
            a.status === "ready",
        )
    )
      throw Error("unverified");
    state.verified = [...new Set([...(state.verified ?? []), result.next])];
    delete state.pending;
    delete state.sourceRequest;
    delete state.databaseRequest;
    save(checkpoint, state);
    return check.result();
  } finally {
    if (changing) rmdirSync(lock);
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const result = await main();
    console.log(JSON.stringify(result));
    process.exitCode = result.exit;
  } catch {
    console.log(
      JSON.stringify({
        version: 1,
        exit: 1,
        error:
          "Check arguments, private profile, lock and approval. Inspect remote effects before resuming. See docs/setup.md.",
      }),
    );
    process.exitCode = 1;
  }
}

// Private, single-household host boundary. Only the trusted host constructs
// these callbacks. Never expose a raw command runner or a provider token.
const supported = [
  "inventory",
  "queue",
  "contacts",
  "database",
  "bindings",
  "schema",
  "worker",
  "templates",
] as const;
type HostedStep = (typeof supported)[number];
type Consent = {
  step: HostedStep;
  decision: "create" | "change";
  effect: string;
  digest: string;
  expires: number;
};
export type SetupHost = {
  profile: string;
  allowed: readonly HostedStep[];
  authorized: (
    profile: string,
    step: HostedStep | "inspect",
  ) => Promise<boolean>;
  confirm: (request: Readonly<Consent>) => Promise<string | null>;
};
export async function hostStep(host: SetupHost) {
  const blocked = { status: "blocked" } as const;
  try {
    const { profile, authorized, confirm } = host;
    const allowed = new Set(host.allowed);
    if (
      typeof profile !== "string" ||
      !/^[a-f0-9]{64}$/.test(profile) ||
      (await authorized(profile, "inspect")) !== true
    )
      return blocked;
    const inspect = await main(["setup", "plan"], {
      profile,
      beforeWrite: async () => {
        throw Error("read only");
      },
    });
    if (
      !("actions" in inspect) ||
      !Array.isArray(inspect.actions) ||
      !("next" in inspect)
    )
      return blocked;
    const action = inspect.actions.find((a) => a.id === inspect.next);
    if (inspect.actions.some((a) => a.status === "failed"))
      return { status: "reconcile" } as const;
    if (!action)
      return inspect.exit === 0 && inspect.installation !== "interrupted"
        ? ({ status: "ready" } as const)
        : blocked;
    const step = supported.find((x) => x === action.id);
    if (
      !step ||
      !allowed.has(step) ||
      !inspect.approval ||
      (action.decision !== "create" && action.decision !== "change")
    )
      return { status: "manual", step: action.id } as const;
    if ((await authorized(profile, step)) !== true) return blocked;
    const expires = Date.now() + 300000;
    const digest = hash({
      profile,
      step,
      approval: inspect.approval,
      expires,
      nonce: randomUUID(),
    });
    const answer = await confirm(
      Object.freeze({
        step,
        decision: action.decision,
        effect: action.effect,
        digest,
        expires,
      }),
    );
    if (answer === null) return { status: "declined", step } as const;
    if (
      answer !== digest ||
      Date.now() >= expires ||
      (await authorized(profile, "inspect")) !== true
    )
      return blocked;
    const outcome = await main(
      ["setup", "resume", "--approve", inspect.approval],
      {
        profile,
        async beforeWrite(id) {
          if (
            id !== step ||
            (await authorized(profile, "inspect")) !== true ||
            (await authorized(profile, step)) !== true ||
            Date.now() >= expires
          )
            throw Error("authorization changed");
        },
      },
    );
    if (
      !("actions" in outcome) ||
      !Array.isArray(outcome.actions) ||
      !outcome.actions.some(
        (a) => a.id === step && a.status === "ready" && a.decision === "reuse",
      )
    )
      return blocked;
    return { status: "verified", step } as const;
  } catch {
    // A provider may have committed before the failure. Keep the pending
    // checkpoint and never turn this result into a retry instruction.
    return { status: "reconcile" } as const;
  }
}
