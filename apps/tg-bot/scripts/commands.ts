import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { credentialStore } from "./credentials.ts";
import { telegramClient } from "./telegram-setup.ts";

const descriptions = {
  status: ["Show search status", "Состояние поиска"],
  pending: ["Review pending listings", "Объявления на проверке"],
  blocked: ["Review blocked listings", "Заблокированные объявления"],
  verify: ["Request verification", "Запросить проверку"],
  results: ["Show verification results", "Результаты проверки"],
  help: ["Show available commands", "Справка по командам"],
  pick: ["Browse top picks", "Лучшие варианты"],
  compare: ["Compare top three", "Сравнить три лучших"],
  recommend: ["See the first recommendation", "Рекомендация"],
};
export function menu(language: string) {
  return Object.entries(descriptions).map(([command, labels]) => ({
    command,
    description: labels[language === "ru" ? 1 : 0],
  }));
}
const fields = {
  Request: "title",
  Apartment: "rich_text",
  "Listing ID": "rich_text",
  State: "select",
  Result: "rich_text",
  Batch: "rich_text",
  Attempts: "number",
};
function uuid(raw?: string) {
  if (
    !raw ||
    !/^([a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(raw)
  )
    throw Error("Expected a Notion data source UUID.");
  return raw.replaceAll("-", "").toLowerCase();
}

function wrangler(args: string[], input?: string) {
  const env = {
    ...process.env,
    NO_COLOR: "1",
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_HIDE_BANNER: "true",
  };
  for (const key of Object.keys(env))
    if (
      key.startsWith("RENTSWOOP_") ||
      ["CHAT", "OWNER_ID", "VERIFICATION_SOURCE", "REVIEW_UTC"].includes(key)
    )
      Reflect.deleteProperty(env, key);
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      ...args,
      "--config",
      "wrangler.live.json",
    ],
    { input, encoding: "utf8", env },
  );
  if (result.status !== 0) throw Error("Wrangler step failed.");
  return result.stdout;
}

type Options = {
  enable: boolean;
  apply: boolean;
  env: NodeJS.ProcessEnv;
  target: {
    name: string;
    vars: { NOTION_SOURCE: string };
    d1_databases: { binding: string; database_id: string }[];
  };
  telegram: ReturnType<typeof telegramClient>;
  notion?: string;
};
export async function configureCommands(
  { enable, apply, env, target, telegram, notion }: Options,
  run = wrangler,
  request = fetch,
  progress: (stage: string) => void = () => {},
) {
  progress("Checking the current bot, webhook and group membership.");
  const chat_id = Number(env.CHAT),
    user_id = Number(env.OWNER_ID);
  if (
    String(chat_id) !== env.CHAT ||
    String(user_id) !== env.OWNER_ID ||
    !Number.isSafeInteger(chat_id) ||
    chat_id >= 0 ||
    !Number.isSafeInteger(user_id) ||
    user_id <= 0
  )
    throw Error("Supply existing CHAT and OWNER_ID.");
  const scope = { type: "chat_member", chat_id, user_id };
  const bot = await telegram("getMe");
  const info = await telegram("getWebhookInfo");
  const url = new URL(info.url);
  if (
    !target.name.endsWith("-" + bot.id) ||
    !/^https:\/\/[a-z\d-]+\.[a-z\d-]+\.workers\.dev\/telegram$/.test(
      info.url,
    ) ||
    url.hostname.split(".")[0] !== target.name ||
    info.has_custom_certificate ||
    !target.d1_databases.some((db) => db.binding === "DB" && db.database_id)
  )
    throw Error("Expected the existing paired Worker and DB.");
  const chat = await telegram("getChat", { chat_id });
  const member = await telegram("getChatMember", { chat_id, user_id });
  if (
    chat.id !== chat_id ||
    chat.username ||
    !["group", "supergroup"].includes(chat.type) ||
    member.user.id !== user_id ||
    member.user.is_bot ||
    !["creator", "administrator", "member"].includes(member.status)
  )
    throw Error("Check paired group and owner.");
  const secrets = () =>
    new Set(
      (
        JSON.parse(run(["secret", "list", "--format", "json"])) as {
          name: string;
        }[]
      ).map((s) => s.name),
    );
  progress("Checking deployed secret names.");
  const existing = secrets();
  if (
    !["HOOK", "TOKEN", "NOTION", "START", "CHAT", "GROUP_SIZE"].every((key) =>
      existing.has(key),
    ) ||
    (!existing.has("OWNER_ID") && !existing.has("MAX"))
  )
    throw Error("Incomplete Worker bindings.");
  progress("Checking verification queue access and schema when enabling.");
  const source = enable ? uuid(env.VERIFICATION_SOURCE) : undefined;
  if (source) {
    if (!notion || source === uuid(target.vars.NOTION_SOURCE))
      throw Error("Use a separate verification source.");
    if (env.REVIEW_UTC && !/^([01]\d|2[0-3]):[0-5]\d$/.test(env.REVIEW_UTC))
      throw Error("Expected HH:mm UTC.");
    const response = await request(
      "https://api.notion.com/v1/data_sources/" + source,
      {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + notion,
          "Notion-Version": "2026-12-01",
        },
      },
    );
    if (!response.ok) throw Error("Queue unavailable.");
    const data = (await response.json()) as {
      id: string;
      properties: Record<string, { type: string }>;
    };
    if (
      uuid(data.id) !== source ||
      Object.entries(fields).some(
        ([field, type]) => data.properties[field]?.type !== type,
      )
    )
      throw Error("Check verification source fields.");
  }
  progress("Checking owner menu scopes.");
  const scopes = ["", "ru"].map((language_code) => ({ scope, language_code }));
  for (const options of scopes) {
    const current = await telegram("getMyCommands", options);
    const desired = menu(options.language_code);
    if (
      current.length &&
      ((current.length !== desired.length && current.length !== 6) ||
        current.some(
          (item, i) =>
            item.command !== desired[i].command ||
            item.description !== desired[i].description,
        ))
    )
      throw Error("Existing custom menu. Refusing to replace it.");
  }
  if (!apply) return;
  const hook = randomBytes(32).toString("hex");
  const bulk = (values: Record<string, string>) => {
    progress("Rotating the active webhook credential.");
    run(["secret", "bulk"], JSON.stringify(values));
  };
  const remove = (key: string) => {
    if (!existing.has(key)) return;
    run(["secret", "delete", key]);
    if (secrets().has(key)) throw Error("Optional secret still present.");
  };
  if (source) {
    progress("Applying additive D1 schema.");
    run(["d1", "execute", "DB", "--remote", "--file=schema.sql", "--yes"]);
    if (!env.REVIEW_UTC) remove("REVIEW_UTC");
    bulk({
      VERIFICATION_SOURCE: source,
      COMMAND_HOOK: hook,
      ...(env.REVIEW_UTC ? { REVIEW_UTC: env.REVIEW_UTC } : {}),
    });
  } else bulk({ HOOK: hook });
  progress(
    "Updating and checking the webhook without dropping pending updates.",
  );
  const allowed_updates = enable
    ? ["callback_query", "message"]
    : ["callback_query"];
  if (
    !(await telegram("setWebhook", {
      url: info.url,
      secret_token: hook,
      allowed_updates,
      drop_pending_updates: false,
      max_connections: 1,
    }))
  )
    throw Error("Webhook update failed.");
  const updated = await telegram("getWebhookInfo");
  if (
    updated.url !== info.url ||
    updated.allowed_updates?.length !== allowed_updates.length ||
    !allowed_updates.every((kind) => updated.allowed_updates?.includes(kind))
  )
    throw Error("Webhook verification failed.");
  progress("Finalizing optional secrets and owner menus.");
  if (!enable)
    for (const key of ["VERIFICATION_SOURCE", "REVIEW_UTC", "COMMAND_HOOK"])
      remove(key);
  for (const options of scopes) {
    const commands = menu(options.language_code);
    if (
      !(enable
        ? await telegram("setMyCommands", { ...options, commands })
        : await telegram("deleteMyCommands", options))
    )
      throw Error("Menu update failed.");
    const installed = await telegram("getMyCommands", options);
    if (
      installed.length !== (enable ? commands.length : 0) ||
      installed.some(
        (c, i) =>
          c.command !== commands[i].command ||
          c.description !== commands[i].description,
      )
    )
      throw Error("Check installed menu.");
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [, , command, action, flag, ...extra] = process.argv;
    if (
      command !== "commands" ||
      !["enable", "disable"].includes(action) ||
      (flag !== undefined && flag !== "--apply") ||
      extra.length
    )
      throw Error("Invalid arguments.");
    const cache = credentialStore();
    const token =
      process.env.RENTSWOOP_TELEGRAM?.trim() || cache.load("telegram");
    if (!/^\d+:[\w-]+$/.test(token)) throw Error("Check bot token.");
    const enable = action === "enable";
    await configureCommands(
      {
        enable,
        apply: !!flag,
        env: process.env,
        target: JSON.parse(readFileSync("wrangler.live.json", "utf8")),
        telegram: telegramClient(token),
        notion: enable
          ? process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
            cache.load("notion")
          : undefined,
      },
      wrangler,
      fetch,
      console.log,
    );
    console.log(
      flag
        ? "Command webhook and menu verified."
        : "Read-only preflight passed. No changes applied.",
    );
  } catch {
    console.error(
      "Command setup incomplete. Verify credentials, live target, group, menus and queue. Check operations guide before retrying.",
    );
    process.exitCode = 1;
  }
}
