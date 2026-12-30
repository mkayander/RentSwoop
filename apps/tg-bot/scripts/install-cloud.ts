import { randomBytes } from "node:crypto";
import { readPairing, type telegramClient } from "./telegram-setup.ts";
import { menu, configureCommands } from "./commands.ts";
import {
  hash,
  type Profile,
  type State,
  type planner,
} from "./installation.ts";
import type { Api } from "./install-workspace.ts";

type Config = {
  name: string;
  d1_databases: {
    binding: string;
    database_name: string;
    database_id: string;
  }[];
  triggers: { crons: string[] };
  vars: {
    NOTION_SOURCE: string;
    SEARCH_POLICY: Record<string, unknown>;
    INSTALLATION?: string;
    CATALOG_SELECTION?: unknown;
  };
};
type Service = {
  cloud: Api;
  request?: typeof fetch;
  telegram: ReturnType<typeof telegramClient>;
  run: (args: string[], input?: string) => string;
  write: (config: Config) => void;
  ask: (question: string) => Promise<string>;
  template: Config;
  live?: Config;
  schema: string;
  token: string;
  notion: string;
};
type Binding = { name: string; id?: string; type: string; text?: string };
type DB = { uuid: string; name: string };
// The setup path owns only unselected Notion installations. A legacy bot may
// have no installation marker, but an explicit marker must never be ignored.
export function sameInstallation(live: Config, p: Profile, source?: string) {
  return (
    live.name === "rentswoop-" + p.bot &&
    live.vars.CATALOG_SELECTION === undefined &&
    (live.vars.INSTALLATION === undefined ||
      live.vars.INSTALLATION === p.installation) &&
    live.vars.NOTION_SOURCE.replaceAll("-", "").toLowerCase() === source
  );
}
export async function provision(
  p: Profile,
  state: State,
  step: ReturnType<typeof planner>["step"],
  s: Service,
) {
  const { cloud, telegram, live, run } = s;
  const bot = await telegram("getMe");
  const info = await telegram("getWebhookInfo");
  const { subdomain } = await cloud<{ subdomain: string }>("workers/subdomain");
  const name = "rentswoop-" + p.bot;
  const origin = "https://" + name + "." + subdomain + ".workers.dev";
  const url = origin + "/telegram";
  const source = state.sources.inventory;
  if (
    !source ||
    !/^[a-z0-9-]+$/.test(subdomain) ||
    String(bot.id) !== p.bot ||
    info.has_custom_certificate ||
    (info.url && info.url !== url) ||
    (live &&
      (!sameInstallation(live, p, source) ||
        live.d1_databases[0]?.binding !== "DB"))
  )
    throw Error("identity");
  const worker = "workers/scripts/" + name;
  const remote = await cloud<{ bindings: Binding[] } | null>(
    worker + "/settings",
  );
  const bindings = remote?.bindings ?? [];
  const get = (k: string) => bindings.find((b) => b.name === k);
  if (
    (remote &&
      (!live ||
        get("DB")?.id !== live.d1_databases[0].database_id ||
        get("NOTION_SOURCE")?.text?.replaceAll("-", "").toLowerCase() !==
          source ||
        get("CATALOG_SELECTION") !== undefined ||
        ((!info.url ||
          live.vars.INSTALLATION !== undefined ||
          get("INSTALLATION") !== undefined) &&
          get("INSTALLATION")?.text !== p.installation))) ||
    (!remote && (info.url || state.worker))
  )
    throw Error("ownership");
  if (remote) state.worker = true;
  step(
    "identity",
    "reuse",
    "Verified selected account, bot, workspace and webhook target.",
  );
  const dbId = state.db ?? live?.d1_databases[0].database_id;
  const dbName = live?.d1_databases[0].database_name ?? name;
  if (dbId) {
    if (!/^[a-f0-9-]{36}$/.test(dbId)) throw Error("database");
    const db = await cloud<DB>("d1/database/" + dbId);
    if (
      db.uuid !== dbId ||
      db.name !== dbName ||
      (live && dbId !== live.d1_databases[0].database_id)
    )
      throw Error("database");
    state.db = dbId;
    step("database", "reuse", "Verified database ID and name.");
  } else {
    const databases = await cloud<DB[]>(
      "d1/database?name=" + encodeURIComponent(name),
    );
    if (databases.length) throw Error("ambiguous database");
    step(
      "database",
      "create",
      "Create one D1 database. Check Free plan capacity before approval.",
      async () => {
        state.db = (await cloud<DB>("d1/database", "POST", { name })).uuid;
      },
    );
    return;
  }
  const config = structuredClone(s.template);
  config.name = name;
  config.d1_databases[0].database_name = dbName;
  config.d1_databases[0].database_id = dbId;
  config.vars.NOTION_SOURCE = source;
  config.vars.INSTALLATION = p.installation;
  Object.assign(config.vars.SEARCH_POLICY, p.policy);
  config.triggers.crons = [];
  if (!live) {
    step(
      "bindings",
      "create",
      "Save local private Worker bindings with cron disabled.",
      async () => s.write(config),
    );
    return;
  }
  if (
    live.triggers.crons.length &&
    hash(live.triggers) !== hash(s.template.triggers)
  )
    throw Error("custom cron");
  if (!info.url && hash(live) !== hash(config)) throw Error("drift");
  if (
    info.url &&
    Object.keys(p.policy).some(
      (k) => p.policy[k] !== live.vars.SEARCH_POLICY[k],
    )
  )
    throw Error("production policy drift");
  step("bindings", "reuse", "Local target matches.");
  const tables = await cloud<
    { results: { name: string }[]; success: boolean }[]
  >("d1/database/" + dbId + "/query", "POST", {
    sql: "SELECT name FROM sqlite_master WHERE type IN ('table','index')",
  });
  if (!tables[0]?.success) throw Error("schema");
  const names = new Set(tables[0].results.map((t) => t.name));
  const missing = Array.from(
    s.schema.matchAll(
      /CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS (\w+)/gi,
    ),
    (m) => m[1],
  ).filter((x) => !names.has(x));
  if (names.has("catalog_versions")) {
    const versions = await cloud<
      { results: { version: number }[]; success: boolean }[]
    >("d1/database/" + dbId + "/query", "POST", {
      sql: "SELECT version FROM catalog_versions",
    });
    if (
      !versions[0]?.success ||
      !versions[0].results.some((row) => row.version === 1)
    )
      missing.push("catalog v1");
  }
  if (missing.length)
    step(
      "schema",
      "change",
      "Apply additive bootstrap SQL. Back up D1 first.",
      async () => {
        run(["d1", "execute", "DB", "--remote", "--file=schema.sql", "--yes"]);
      },
      { missing, digest: hash(s.schema) },
    );
  else step("schema", "reuse", "Bootstrap tables and indexes found.");
  if (!remote)
    step("worker", "create", "Deploy a Worker without schedules.", async () => {
      run(["deploy"]);
    });
  else
    step(
      "worker",
      "reuse",
      "Deployed binding matches. Use release tooling for code upgrades.",
    );
  const schedules = remote
    ? await cloud<{ schedules: { cron: string }[] }>(worker + "/schedules")
    : { schedules: [] };
  const active = schedules.schedules.length > 0;
  if (
    active &&
    (!info.url ||
      schedules.schedules.length !== 1 ||
      schedules.schedules[0].cron !== s.template.triggers.crons[0])
  )
    throw Error("schedule");
  if (
    !info.url &&
    bindings.some((b) => b.type === "secret_text") &&
    (!state.pair || state.pending !== "webhook")
  )
    throw Error("existing credentials");
  if (!state.pair && !info.url) {
    step(
      "pair",
      "create",
      "Run from a private terminal and send the generated command from the owner account.",
      async () => {
        const command =
          "/pair@" + bot.username + " " + randomBytes(12).toString("hex");
        await s.ask(
          "Send in private group, then press Enter: " + command + "\n",
        );
        const a = await readPairing(telegram, command, s.ask);
        const count = await telegram("getChatMemberCount", {
          chat_id: a.chat.id,
        });
        if (
          ![2, 3].includes(count) ||
          (await s.ask(
            "Confirm chat " +
              a.chat.id +
              ", owner " +
              a.from.id +
              ", members " +
              count +
              " with YES: ",
          )) !== "YES"
        )
          throw Error("pairing");
        state.pair = {
          chat: String(a.chat.id),
          owner: String(a.from.id),
          size: String(count),
          start: new Date().toISOString().slice(0, 10),
        };
      },
    );
    return;
  }
  const chat_id = Number(state.pair?.chat ?? process.env.CHAT),
    user_id = Number(state.pair?.owner ?? process.env.OWNER_ID);
  if (
    !Number.isSafeInteger(chat_id) ||
    chat_id >= 0 ||
    !Number.isSafeInteger(user_id) ||
    user_id <= 0
  )
    throw Error("owner");
  const chat = await telegram("getChat", { chat_id });
  const member = await telegram("getChatMember", { chat_id, user_id });
  const count = await telegram("getChatMemberCount", { chat_id });
  if (
    chat.id !== chat_id ||
    chat.username ||
    !["group", "supergroup"].includes(chat.type) ||
    member.user.id !== user_id ||
    member.user.is_bot ||
    !["member", "administrator", "creator"].includes(member.status) ||
    ![2, 3].includes(count) ||
    (state.pair && state.pair.size !== String(count))
  )
    throw Error("membership");
  step("pair", "reuse", "Verified private group and membership.", undefined, {
    binding: hash([chat_id, user_id, count]),
  });
  const secret = (k: string) => get(k)?.type === "secret_text";
  const keys = [
    "HOOK",
    "TOKEN",
    "NOTION",
    "START",
    "CHAT",
    "GROUP_SIZE",
    secret("MAX") ? "MAX" : "OWNER_ID",
  ];
  if (info.url) {
    if (
      !keys.every(secret) ||
      !info.allowed_updates?.includes("callback_query")
    )
      throw Error("incomplete webhook");
    step("webhook", "reuse", "Webhook and secret names present. No rotation.");
  } else {
    const pair = state.pair;
    if (!pair || !remote) return;
    if (keys.some(secret) && state.pending !== "webhook")
      throw Error("partial secrets");
    step(
      "webhook",
      "change",
      "Upload private bindings and attach callbacks without dropping updates.",
      async () => {
        if ((await telegram("getWebhookInfo")).url)
          throw Error("foreign webhook");
        const HOOK = randomBytes(32).toString("hex");
        run(
          ["secret", "bulk"],
          JSON.stringify({
            HOOK,
            TOKEN: s.token,
            NOTION: s.notion,
            START: pair.start,
            CHAT: pair.chat,
            OWNER_ID: pair.owner,
            GROUP_SIZE: pair.size,
          }),
        );
        if (
          !(await telegram("setWebhook", {
            url,
            secret_token: HOOK,
            allowed_updates: ["callback_query"],
            max_connections: 1,
            drop_pending_updates: false,
          }))
        )
          throw Error("webhook");
      },
    );
    return;
  }
  if (p.mode === "automated") {
    const options = {
      enable: true,
      apply: false,
      env: {
        CHAT: String(chat_id),
        OWNER_ID: String(user_id),
        VERIFICATION_SOURCE: state.sources.queue,
      },
      target: live,
      telegram,
      notion: s.notion,
    };
    const scope = { type: "chat_member", chat_id, user_id };
    let current =
      !!info.allowed_updates.includes("message") &&
      secret("VERIFICATION_SOURCE") &&
      secret("COMMAND_HOOK");
    for (const language_code of ["", "ru"]) {
      const commands = await telegram("getMyCommands", {
        scope,
        language_code,
      });
      if (
        commands.length !== menu(language_code).length ||
        commands.some(
          (c, i) =>
            c.command !== menu(language_code)[i].command ||
            c.description !== menu(language_code)[i].description,
        )
      )
        current = false;
    }
    if (
      secret("VERIFICATION_SOURCE") &&
      !state.verified?.includes("commands") &&
      state.pending !== "commands" &&
      !p.queueConfirmed
    ) {
      step(
        "queue-binding",
        "skip",
        "Confirm existing deployed queue ID privately against the selected source. Set queueConfirmed only after checking deployment records.",
      );
    }
    if (current)
      step(
        "commands",
        "reuse",
        "Review webhook, secret names and owner menus configured. Confirm queue identity separately.",
      );
    else {
      await configureCommands(options, run, s.request);
      step(
        "commands",
        "change",
        "Upgrade webhook, queue binding and paired owner menus.",
        async () =>
          configureCommands({ ...options, apply: true }, run, s.request),
      );
    }
  }
  if (!active) {
    const response = await (s.request ?? fetch)(origin + "/health", {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (
      !response.ok ||
      !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(await response.text())
    )
      throw Error("runtime unavailable");
  }
  if (!active)
    step(
      "activation",
      "change",
      "Enable five-minute production scans and real delivery.",
      async () => {
        await cloud(
          worker + "/schedules",
          "PUT",
          s.template.triggers.crons.map((cron) => ({ cron })),
        );
      },
    );
  else
    step(
      "activation",
      "reuse",
      "Schedule present. Confirm execution with scan history.",
    );
  if (!live.triggers.crons.length)
    step(
      "sync",
      "change",
      "Save the approved schedule locally for upgrades.",
      async () => s.write({ ...live, triggers: s.template.triggers }),
    );
  else step("sync", "reuse", "Schedule persisted for upgrades.");
}
