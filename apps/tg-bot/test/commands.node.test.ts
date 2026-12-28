import { expect, test } from "vitest";
import { configureCommands } from "../scripts/commands.ts";
import { telegramClient } from "../scripts/telegram-setup.ts";

function fixture() {
  const env: NodeJS.ProcessEnv = {
    CHAT: "-7",
    OWNER_ID: "11",
    VERIFICATION_SOURCE: "b".repeat(32),
    REVIEW_UTC: "09:30",
  };
  const target = {
    name: "sample-12",
    vars: { NOTION_SOURCE: "a".repeat(32) },
    d1_databases: [{ binding: "DB", database_id: "sample" }],
  };
  const secrets = new Set([
    "TOKEN",
    "NOTION",
    "START",
    "HOOK",
    "CHAT",
    "GROUP_SIZE",
    "MAX",
  ]);
  const calls: string[] = [];
  const menus = new Map<string, unknown[]>();
  let webhook = {
    url: "https://sample-12.example.workers.dev/telegram",
    allowed_updates: ["callback_query"],
  };
  const bulk: Record<string, string>[] = [];
  const updates: Record<string, unknown>[] = [];
  const options = {
    env,
    target,
    enable: true,
    apply: true,
    notion: "fake",
    telegram: telegramClient("fake", {
      request: async (url, init) => {
        const name = url.split("/").at(-1)!;
        const body = JSON.parse(init.body as string);
        const ok = (result: unknown) => Response.json({ ok: true, result });
        if (name === "getMe") return ok({ id: 12 });
        if (name === "getWebhookInfo") return ok(webhook);
        if (name === "getChat") return ok({ id: -7, type: "group" });
        if (name === "getChatMember")
          return ok({ user: { id: 11, is_bot: false }, status: "member" });
        if (name === "getMyCommands")
          return ok(menus.get(body.language_code) ?? []);
        calls.push(name);
        if (name === "setWebhook") {
          updates.push(body);
          if (rejectWebhook)
            return Response.json({ ok: false }, { status: 400 });
          webhook = body;
        } else if (name === "setMyCommands" || name === "deleteMyCommands") {
          scopes.push(body.scope);
          menus.set(body.language_code, body.commands ?? []);
        } else return Response.json({ ok: false }, { status: 403 });
        return ok(true);
      },
    }),
  };
  const scopes: unknown[] = [];
  let rejectWebhook = false;
  const run = (args: string[], data?: string) => {
    if (args[1] === "list")
      return JSON.stringify([...secrets].map((name) => ({ name })));
    calls.push(args.join(" "));
    if (args[1] === "bulk") {
      const values = JSON.parse(data!);
      bulk.push(values);
      Object.keys(values).forEach((key) => secrets.add(key));
    }
    if (args[1] === "delete") secrets.delete(args[2]);
    return "";
  };
  const fields: Record<string, { type: string }> = {
    Request: { type: "title" },
    Apartment: { type: "rich_text" },
    "Listing ID": { type: "rich_text" },
    State: { type: "select" },
    Result: { type: "rich_text" },
    Batch: { type: "rich_text" },
    Attempts: { type: "number" },
  };
  const execute = () =>
    configureCommands(options, run, async () =>
      Response.json({ id: "b".repeat(32), properties: fields }),
    );
  return {
    execute,
    options,
    calls,
    menus,
    scopes,
    bulk,
    updates,
    secrets,
    fields,
    failWebhook: () => {
      rejectWebhook = true;
    },
  };
}
test("checks bindings and schema without writing in preview", async () => {
  const x = fixture();
  x.options.apply = false;
  await x.execute();
  expect(x.calls).toEqual([]);
});
test("migrates before activation, scopes localized menus and preserves votes and pending updates", async () => {
  const x = fixture();
  await x.execute();
  expect(x.calls.slice(0, 3)).toEqual([
    "d1 execute DB --remote --file=schema.sql --yes",
    "secret bulk",
    "setWebhook",
  ]);
  expect(x.bulk[0]).toEqual({
    VERIFICATION_SOURCE: "b".repeat(32),
    REVIEW_UTC: "09:30",
    COMMAND_HOOK: expect.any(String),
  });
  expect(x.updates[0]).toEqual({
    url: "https://sample-12.example.workers.dev/telegram",
    allowed_updates: ["callback_query", "message"],
    max_connections: 1,
    drop_pending_updates: false,
    secret_token: x.bulk[0].COMMAND_HOOK,
  });
  expect(x.scopes).toEqual(
    Array(2).fill({ type: "chat_member", chat_id: -7, user_id: 11 }),
  );
  for (const lang of ["", "ru"]) {
    expect(x.menus.get(lang)).toHaveLength(12);
    expect(x.menus.get(lang)?.slice(0, 4)).toMatchObject(
      ["today", "compare", "scenario", "more"].map((command) => ({ command })),
    );
  }
  expect(x.menus.get("ru")).not.toEqual(x.menus.get(""));
  await x.execute();
  x.options.enable = false;
  await x.execute();
  expect(x.updates[2]).toMatchObject({
    secret_token: x.bulk[2].HOOK,
    allowed_updates: ["callback_query"],
    drop_pending_updates: false,
  });
  expect(x.secrets).toEqual(
    new Set(["TOKEN", "NOTION", "START", "HOOK", "CHAT", "GROUP_SIZE", "MAX"]),
  );
  expect(x.menus.get("ru")).toEqual([]);
});
test("rejects mismatched targets, unrelated menus and invalid queue bindings before writes", async () => {
  for (const change of [
    (x: ReturnType<typeof fixture>) => {
      x.options.target.name = "other-12";
    },
    (x: ReturnType<typeof fixture>) => {
      x.options.env.CHAT = "-8";
    },
    (x: ReturnType<typeof fixture>) => {
      x.options.env.OWNER_ID = "42";
    },
    (x: ReturnType<typeof fixture>) => {
      x.options.env.REVIEW_UTC = "25:34";
    },
    (x: ReturnType<typeof fixture>) => {
      x.options.env.VERIFICATION_SOURCE = "a".repeat(32);
    },
    (x: ReturnType<typeof fixture>) => {
      delete x.fields.State;
    },
    (x: ReturnType<typeof fixture>) => {
      x.menus.set("", [{ command: "custom" }]);
    },
  ]) {
    const x = fixture();
    change(x);
    await expect(x.execute()).rejects.toThrow(
      /Expected|Check|separate|custom menu/,
    );
    expect(x.calls).toEqual([]);
  }
});
test("failed rollback keeps the command hook and menus until Telegram switches", async () => {
  const x = fixture();
  await x.execute();
  x.options.enable = false;
  x.failWebhook();
  await expect(x.execute()).rejects.toThrow(/Telegram setWebhook HTTP 400/);
  expect(x.secrets.has("COMMAND_HOOK")).toBe(true);
  expect(x.menus.get("ru")).toHaveLength(12);
});
test.each([6, 9])(
  "reversibly upgrades the original %i-command owner menu",
  async (length) => {
    const x = fixture();
    await x.execute();
    x.options.env.RENTSWOOP_LEGACY_MENU = "1";
    await x.execute();
    for (const lang of ["", "ru"]) {
      expect(x.menus.get(lang)).toMatchObject(
        [
          "status",
          "pending",
          "blocked",
          "verify",
          "results",
          "help",
          "pick",
          "compare",
          "recommend",
        ].map((command) => ({ command })),
      );
      x.menus.set(lang, x.menus.get(lang)!.slice(0, length));
    }
    delete x.options.env.RENTSWOOP_LEGACY_MENU;
    await x.execute();
    expect(x.menus.get("ru")).toHaveLength(12);
  },
);
