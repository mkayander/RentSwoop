import type { SearchPolicy } from "@rentswoop/housing";
import type { BoundCatalog } from "./catalog-read.ts";
import type { Mode } from "./catalog.ts";
export type Env = {
  CATALOG_SELECTION?: { workspace: string; epoch: number; mode: Mode };
  catalog?: BoundCatalog;
  NOTION_SOURCE: string;
  DB: D1Database;
  TOKEN: string;
  ATLAS_BOT?: string;
  ATLAS_KEY?: string;
  ATLAS_PASSWORD?: string;
  ATLAS_ORIGIN?: string;
  ATLAS_PHOTOS?: string;
  ATLAS_SURVEYS?: string;
  NOTION: string;
  CHAT: string;
  OWNER_ID?: string;
  // Older deployments used this secret for the paired account.
  MAX?: string;
  RATING_PROPERTY?: string;
  SEARCH_POLICY?: SearchPolicy;
  GROUP_SIZE: string;
  HOOK: string;
  COMMAND_HOOK?: string;
  EMAIL_REVIEW_UTC?: string;
  REVIEW_UTC?: string;
  VERIFICATION_SOURCE?: string;
  AVAILABILITY?: "off" | "dry" | "on";
  WATCH_WORKSPACE?: string;
  WATCH_RECONCILED?: string;
  WITHDRAWAL_GUARD?: string;
  PROMISING?: "on" | "off";
  PROMISING_FLOOR?: string;
  PROMISING_CAP?: string;
  PROMISING_ZONE?: string;
  JOURNAL_TRIAL?: string;
  JOURNAL_CHECKPOINTS?: "parts-v2";
  START: string;
};
export const requestTimeoutMs = 12_000;
function outbound(
  body: unknown,
  headers: Record<string, string>,
  method: string,
): RequestInit {
  return {
    method,
    redirect: "manual",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(requestTimeoutMs),
  };
}

// Exercise the deployed runtime without using a credential or making a request.
export function checkTransport() {
  new Request(
    "https://api.telegram.org/botdummy/getMe",
    outbound({}, {}, "POST"),
  );
  new Request(
    "https://api.notion.com/v1/pages/example",
    outbound({}, { Authorization: "Bearer dummy" }, "PATCH"),
  );
}

const failures = new WeakMap<Error, string>();
export function failureCategory(error: unknown) {
  if (!(error instanceof Error)) return "worker";
  if (
    error.message === "Incomplete inventory" ||
    error.message === "Incomplete lead list"
  )
    return "notion";
  if (error.message === "Withdrawal check unavailable")
    return "verification queue";
  if (error.message.startsWith("D1_")) return "d1";
  if (
    /^(Check group membership|Expected the paired private group|Invalid start date)$/.test(
      error.message,
    )
  )
    return "configuration";
  if (
    /^(Delivery needs review|Summary delivery needs review|Telegram )/.test(
      error.message,
    )
  )
    return "telegram";
  return failures.get(error) ?? "worker";
}

// Only a real HTTP response can release a Notion create claim. Never infer a
// rejection from a transport exception's message or expose the response body.
export class NotionRateLimit extends Error {
  readonly retryAt: number;
  constructor(header: string | null) {
    super("HTTP 429");
    const now = Date.now();
    const value = header?.trim() ?? "";
    const date = Date.parse(value);
    if (/^\d+$/.test(value)) {
      const deadline = now + Number(value) * 1000;
      if (Number.isSafeInteger(deadline) && deadline <= 8.64e15) {
        this.retryAt = deadline;
        return;
      }
    } else if (date > now && new Date(date).toUTCString() === value) {
      this.retryAt = date;
      return;
    }
    this.retryAt = now + 900_000;
  }
}

async function api<T>(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  method = "POST",
): Promise<T> {
  try {
    const r = await fetch(url, outbound(body, headers, method));
    if (!r.ok) {
      if (r.status === 429 && url.startsWith("https://api.notion.com/"))
        throw new NotionRateLimit(r.headers.get("Retry-After"));
      if (
        r.status === 400 &&
        (url.endsWith("/sendPhoto") || url.endsWith("/editMessageMedia"))
      ) {
        const error = await r.json<{ ok: boolean; error_code: number }>();
        if (error.ok === false && error.error_code === 400) return error as T;
      }
      throw Error("HTTP " + r.status);
    }
    return await r.json<T>();
  } catch (error) {
    if (error instanceof Error)
      failures.set(
        error,
        url.startsWith("https://api.notion.com/") ? "notion" : "telegram",
      );
    throw error;
  }
}
export const notion = <T>(
  e: Pick<Env, "NOTION">,
  path: string,
  body: unknown,
  method = "POST",
) =>
  api<T>(
    "https://api.notion.com/v1/" + path,
    body,
    { Authorization: "Bearer " + e.NOTION, "Notion-Version": "2026-12-01" },
    method,
  );
type TelegramResponse = {
  getMe: { username: string };
  editMessageMedia: { message_id: number };
  editMessageText: { message_id: number };
  sendMessage: { message_id: number };
  sendPhoto: { message_id: number };
  getChat: { id: number; type: string; username?: string };
  getChatMemberCount: number;
  answerCallbackQuery: boolean;
};
export const tg = <K extends keyof TelegramResponse>(
  e: Pick<Env, "TOKEN">,
  path: K,
  body: unknown,
) =>
  api<
    | { ok: true; result: TelegramResponse[K] }
    | { ok: false; error_code: number }
  >("https://api.telegram.org/bot" + e.TOKEN + "/" + path, body, {});
export async function assertGroup(e: Env) {
  const members = await tg(e, "getChatMemberCount", { chat_id: e.CHAT });
  if (
    !members.ok ||
    ![2, 3].includes(members.result) ||
    String(members.result) !== e.GROUP_SIZE
  )
    throw Error("Check group membership");
  const chatResult = await tg(e, "getChat", { chat_id: e.CHAT });
  if (!chatResult.ok) throw Error("Telegram chat unavailable");
  const chat = chatResult.result;
  if (
    !["group", "supergroup"].includes(chat?.type) ||
    chat.username ||
    String(chat.id) !== e.CHAT
  )
    throw Error("Expected the paired private group");
}

// Telegram entity offsets are UTF-16 code units, as are JS string indices.
// Leave all user-provided text literal, including markup and links.
export function emphasis(text: string) {
  return Array.from(text.matchAll(/^[^\n]+/gm))
    .filter((m) => m.index === 0 || /^(?:🏠 |🔎 |⏱ |👉 |💶 )/u.test(m[0]))
    .slice(0, 30)
    .map((m) => ({ type: "bold", offset: m.index, length: m[0].length }));
}
