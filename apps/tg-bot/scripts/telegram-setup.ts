import { setTimeout as sleep } from "node:timers/promises";

type TelegramResults = {
  getMe: { username: string; id: number };
  getWebhookInfo: {
    url: string;
    allowed_updates?: string[];
    has_custom_certificate?: boolean;
  };
  getChat: { id: number; type: string; username?: string };
  getChatMember: { user: { id: number; is_bot: boolean }; status: string };
  getMyCommands: { command: string; description: string }[];
  setMyCommands: boolean;
  deleteMyCommands: boolean;
  getChatMemberCount: number;
  getUpdates: { message?: PairingMessage }[];
  setWebhook: boolean;
};
type Dependencies = {
  request?: (url: string, options: RequestInit) => Promise<Response>;
  wait?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
};
// Setup uses reads and idempotent webhook and command menu updates. Never retry sendMessage here.
export function telegramClient(
  token: string,
  { request = fetch, wait = sleep, log = console.warn }: Dependencies = {},
) {
  return async function telegram<K extends keyof TelegramResults>(
    method: K,
    body = {},
  ) {
    for (let attempt = 0; ; attempt++) {
      let response, data, reason;
      try {
        response = await request(
          "https://api.telegram.org/bot" + token + "/" + method,
          {
            method: "POST",
            redirect: "error",
            headers: {
              "Content-Type": "application/json",
              Connection: "close",
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          },
        );
        data = (await response.json()) as {
          ok: boolean;
          result: TelegramResults[K];
          error_code?: number;
          parameters?: { retry_after?: number };
        };
      } catch (error) {
        const code =
          (error as { cause?: { code?: string } }).cause?.code ||
          (error instanceof Error ? error.name : "unknown");
        reason =
          /^[A-Z0-9_]+$/.test(code) || code === "TimeoutError"
            ? code
            : "connection or response error";
      }
      if (response?.ok && data?.ok) return data.result;
      const status = data?.error_code || response?.status;
      const label = "Telegram " + method + " " + (reason || "HTTP " + status);
      if (status === 409)
        throw Error(
          label + ". Check for another bot poller or an active webhook.",
        );
      if (status === 401) throw Error(label + ". Check the BotFather token.");
      if (
        status &&
        status >= 400 &&
        status < 500 &&
        ![408, 429].includes(status)
      )
        throw Error(label);
      if (attempt === 3) throw Error(label + " after 4 attempts.");
      const seconds = Math.max(
        2 ** attempt,
        Number(data?.parameters?.retry_after) || 0,
      );
      log(label + ". Retrying in " + seconds + "s.");
      await wait(seconds * 1000);
    }
  };
}

type PairingMessage = {
  text: string;
  chat: { id: number; type: string; username?: string; title: string };
  from: { id: number; is_bot: boolean; first_name: string };
  sender_chat?: unknown;
};
export async function readPairing(
  telegram: ReturnType<typeof telegramClient>,
  command: string,
  ask: (question: string) => Promise<string>,
) {
  for (;;) {
    let updates: { message?: PairingMessage }[];
    try {
      updates = await telegram("getUpdates", {
        limit: 100,
        timeout: 5,
        allowed_updates: ["message"],
      });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.endsWith("after 4 attempts.")
      )
        throw error;
      if (
        (
          await ask(error.message + " Press Enter to retry or q to quit. ")
        ).trim()
      )
        throw error;
      continue;
    }
    const matches = updates
      .map((u) => u.message)
      .filter(
        (m): m is PairingMessage =>
          !!m &&
          m?.text?.trim() === command &&
          ["group", "supergroup"].includes(m.chat?.type) &&
          !m.chat.username &&
          !m.from?.is_bot &&
          !!m.from?.id &&
          !m.sender_chat,
      );
    if (matches.length === 1) return matches[0];
    if (matches.length > 1)
      throw Error(
        "Multiple pairing messages. Restart setup with a fresh code.",
      );
    if (
      (
        await ask(
          "No match yet. Check the command and private group, then press Enter to retry or q to quit. ",
        )
      ).trim()
    )
      throw Error("Pairing cancelled.");
  }
}
