import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { telegramClient, readPairing } from "./telegram-setup.ts";
import { credentialStore } from "./credentials.ts";
import { defaultPolicy } from "@rentswoop/housing";
const cache = credentialStore();
const saveTelegram = process.env.RENTSWOOP_SAVE_TELEGRAM === "1";
const saveNotion = process.env.RENTSWOOP_SAVE_NOTION === "1";
const telegramInput = process.env.RENTSWOOP_TELEGRAM?.trim();
const notionInput = process.env.RENTSWOOP_NOTION?.trim()
  .replace(/^Bearer\s+/i, "")
  .replace(/^(['"])(.*)\1$/, "$2")
  .trim();
delete process.env.RENTSWOOP_TELEGRAM;
delete process.env.RENTSWOOP_NOTION;
const rl = createInterface({ input: process.stdin, output: process.stdout });
let TOKEN = "",
  NOTION = "";
const configPath = existsSync("wrangler.live.json")
  ? "wrangler.live.json"
  : "wrangler.json";
const vars = JSON.parse(readFileSync(configPath, "utf8")).vars;
const ratingProperty: string =
  process.env.RATING_PROPERTY?.trim() || vars?.RATING_PROPERTY || "Rating";
const source: string = process.env.NOTION_SOURCE || vars?.NOTION_SOURCE;

function cli(args: string[], input?: string) {
  const r = spawnSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", ...args],
    {
      encoding: "utf8",
      input,
      env: {
        ...process.env,
        NO_COLOR: "1",
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_HIDE_BANNER: "true",
      },
    },
  );
  if (r.status !== 0) {
    // Never echo output from a secret upload. Normal deploy errors omit token values.
    const details =
      args[0] === "deploy"
        ? [r.stderr, r.stdout].filter(Boolean).join("\n").trim().slice(-1500)
        : "";
    throw Error(
      "Wrangler failed: " +
        args.join(" ") +
        " (exit " +
        r.status +
        "). " +
        (details ||
          (r.error as NodeJS.ErrnoException | undefined)?.code ||
          "Inspect the latest Wrangler log for this command."),
    );
  }
  return r.stdout;
}
async function checkNotion() {
  if (!/^[\x21-\x7e]+$/.test(NOTION))
    throw Error(
      "Missing token or unexpected characters. Paste the API token from Configuration.",
    );
  async function get(path: string, label: string) {
    const res = await fetch("https://api.notion.com/v1/" + path, {
      headers: {
        Authorization: "Bearer " + NOTION,
        "Notion-Version": "2026-12-01",
      },
      redirect: "error",
    });
    if (res.status === 401) {
      if (!notionInput || saveNotion) cache.forget("notion");
      throw Error(
        "Notion rejected the API token (401). Copy the current API token from Developer Portal > your connection > Configuration.",
      );
    }
    if (res.status === 403)
      throw Error(
        "Notion denied access (403). Check Read content in Configuration.",
      );
    if (res.status === 404 && label === "Apartments")
      throw Error(
        "Apartments unavailable (404). Check the workspace and share Apartments under Content access.",
      );
    if (!res.ok) throw Error(label + ": HTTP " + res.status);
    return res.json() as Promise<{
      properties: Record<string, { type: string }>;
    }>;
  }
  if (!source)
    throw Error("Set NOTION_SOURCE to your Apartments data source ID.");
  await get("users/me", "Notion authentication");
  console.log("Notion token accepted.");
  const schema = (await get("data_sources/" + source, "Apartments")).properties;
  for (const name of [ratingProperty, "Score"])
    if (schema[name]?.type !== "number")
      throw Error("Expected a numeric Notion property named " + name);
  console.log("Apartments schema readable.");
}
async function main() {
  const policyFile = "policy.local.json";
  const settings = existsSync(policyFile)
    ? JSON.parse(readFileSync(policyFile, "utf8"))
    : {};
  for (const [key, value] of Object.entries(settings)) {
    const valid =
      Object.hasOwn(defaultPolicy, key) &&
      (key === "language"
        ? value === "en" || value === "ru"
        : key === "requirePets"
          ? typeof value === "boolean"
          : (key.endsWith("Minutes") && value === null) ||
            (typeof value === "number" &&
              Number.isFinite(value) &&
              value >= 0));
    if (!valid) throw Error("Invalid search policy setting: " + key);
  }
  const notionOnly = process.argv[2] === "check-notion";
  if (
    saveTelegram &&
    !notionOnly &&
    telegramInput &&
    /^\d+:[\w-]+$/.test(telegramInput)
  )
    cache.save("telegram", telegramInput);
  if (saveNotion && notionInput && /^[\x21-\x7e]+$/.test(notionInput))
    cache.save("notion", notionInput);
  NOTION = notionInput || cache.load("notion");
  await checkNotion();
  if (notionOnly) return;
  TOKEN = telegramInput || cache.load("telegram");
  const telegram = telegramClient(TOKEN);
  if (!TOKEN || !/^\d+:[\w-]+$/.test(TOKEN))
    throw Error("Check Telegram token");
  const bot = await telegram("getMe");
  if ((await telegram("getWebhookInfo")).url)
    throw Error("Existing webhook. Setup stopped to preserve the running bot.");
  const pin = randomBytes(12).toString("hex");
  const command = "/pair@" + bot.username + " " + pin;
  console.log(
    "Send this command from your personal account in the private group:",
  );
  console.log(command);
  await rl.question("Press Enter after sending it. ");
  const a = await readPairing(telegram, command, (prompt) =>
    rl.question(prompt),
  );
  const CHAT = String(a.chat.id),
    OWNER_ID = String(a.from.id);
  const count = await telegram("getChatMemberCount", { chat_id: CHAT });
  if (![2, 3].includes(count))
    throw Error("Expected the owner, the bot and optionally one other member.");
  const GROUP_SIZE = String(count);
  console.log(
    "All group members can read alerts. Only the paired owner can vote.",
  );
  console.log(
    JSON.stringify({
      group: a.chat.title,
      CHAT,
      owner: a.from.first_name,
      OWNER_ID,
      membersIncludingBot: count,
    }),
  );
  const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
  config.vars.SEARCH_POLICY = { ...config.vars.SEARCH_POLICY, ...settings };
  config.vars.NOTION_SOURCE = source;
  config.vars.RATING_PROPERTY = ratingProperty;
  config.name += "-" + bot.id;
  const db = config.d1_databases[0];
  db.database_name += "-" + bot.id;
  console.log(config.name, db.database_name);
  if (
    (await rl.question(
      "Deploy to Cloudflare and enable automatic alerts for this group? Type YES: ",
    )) !== "YES"
  )
    return;
  const lookup = () =>
    JSON.parse(cli(["d1", "list", "--json"])).find(
      (d: { name: string }) => d.name === db.database_name,
    );
  if (!lookup()) cli(["d1", "create", db.database_name, "--no-update-config"]);
  db.database_id = lookup()?.uuid;
  if (!db.database_id) throw Error("D1 not found");
  const c = ["--config", "wrangler.live.json"];
  writeFileSync(c[1], JSON.stringify(config, null, 2));
  cli([
    "d1",
    "execute",
    db.database_name,
    "--remote",
    "--file=schema.sql",
    "--yes",
    ...c,
  ]);
  const deployment = cli(["deploy", ...c]);
  const base = deployment.match(
    /https:\/\/[a-z\d-]+\.[a-z\d-]+\.workers\.dev/i,
  )?.[0];
  if (!base || !base.startsWith("https://" + config.name + "."))
    throw Error("Check workers.dev URL");
  const HOOK = randomBytes(32).toString("hex");
  const START = new Date().toISOString().slice(0, 10);
  cli(
    ["secret", "bulk", ...c],
    JSON.stringify({ TOKEN, NOTION, CHAT, OWNER_ID, GROUP_SIZE, HOOK, START }),
  );
  const url = base + "/telegram";
  await telegram("setWebhook", {
    url,
    secret_token: HOOK,
    allowed_updates: ["callback_query"],
    max_connections: 1,
  });
  if ((await telegram("getWebhookInfo")).url !== url)
    throw Error("Check webhook");
  console.log("Webhook verified. Worker:", base);
}
try {
  await main();
} catch (e) {
  if (!(e instanceof Error)) throw e;
  if (
    (!telegramInput || saveTelegram) &&
    /^Telegram \w+ HTTP 401\b/.test(e.message)
  )
    cache.forget("telegram");
  console.error(
    e.message
      .replaceAll(TOKEN || "__", "***")
      .replaceAll(NOTION || "__", "***"),
  );
  process.exitCode = 1;
} finally {
  rl.close();
}
