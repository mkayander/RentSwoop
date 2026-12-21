import type { SearchPolicy } from "@rentswoop/housing";
export type Env = {
  NOTION_SOURCE: string;
  DB: D1Database;
  TOKEN: string;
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
  START: string;
};
async function api<T>(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  method = "POST",
): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    if (r.status === 400 && url.endsWith("/sendPhoto")) {
      const error = await r.json<{ ok: boolean; error_code: number }>();
      if (error.ok === false && error.error_code === 400) return error as T;
    }
    throw Error("HTTP " + r.status);
  }
  return r.json<T>();
}
export const notion = <T>(
  e: Env,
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
