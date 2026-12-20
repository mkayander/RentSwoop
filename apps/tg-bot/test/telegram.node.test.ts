import { assert, expect, test } from "vitest";
import { telegramClient, readPairing } from "../scripts/telegram-setup.ts";
test("Telegram pairing recovers from connection resets and ignores unrelated messages", async () => {
  const command = "/pair@sample_bot one-time";
  const message = {
    text: command,
    chat: { type: "group", id: -4 },
    from: { id: 10 },
  };
  let requests = 0,
    questions = 0;
  const client = telegramClient("dummy", {
    wait: async () => {},
    log: () => {},
    request: async (url, opts) => {
      assert.strictEqual(new Headers(opts.headers).get("Connection"), "close");
      requests++;
      if (requests <= 4)
        throw new Error("fetch failed", { cause: { code: "ECONNRESET" } });
      return Response.json({
        ok: true,
        result:
          requests === 5
            ? [{ message: { ...message, chat: { type: "private" } } }]
            : [{ message }],
      });
    },
  });
  assert.deepEqual(
    await readPairing(client, command, async () => {
      questions++;
      return "";
    }),
    message,
  );
  assert.strictEqual(questions, 2);
  assert.strictEqual(requests, 6);
});
test("Telegram reports the failed method without printing a token", async () => {
  const client = telegramClient("dummy", {
    request: async () => Response.json({ ok: false }, { status: 401 }),
  });
  await expect(client("getUpdates")).rejects.toThrow(
    "Telegram getUpdates HTTP 401. Check the BotFather token.",
  );
});
