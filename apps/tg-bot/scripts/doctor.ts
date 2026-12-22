import { credentialStore } from "./credentials.ts";
import { wrangler } from "./wrangler.ts";

// The CLI cannot authenticate as a Worker. Check the local operator's
// access independently and return only allowlisted aggregate fields.
export async function telegramHealth() {
  try {
    const token =
      process.env.RENTSWOOP_TELEGRAM?.trim() ||
      credentialStore().load("telegram");
    if (!/^\d+:[\w-]+$/.test(token)) return { status: "credentials" };
    const response = await fetch(
      "https://api.telegram.org/bot" + token + "/getWebhookInfo",
      {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) return { status: "unavailable" };
    const { ok, result } = await response.json<{
      ok: boolean;
      result: {
        url: string;
        pending_update_count: number;
        last_error_date?: number;
        allowed_updates?: string[];
      };
    }>();
    if (!ok || !Number.isSafeInteger(result.pending_update_count))
      return { status: "unavailable" };
    const updates = result.allowed_updates;
    const configured =
      result.url.startsWith("https://") &&
      (!updates?.length ||
        (updates.includes("message") && updates.includes("callback_query")));
    const recent = (result.last_error_date ?? 0) * 1000 >= Date.now() - 3600000;
    return {
      status: !configured ? "configuration" : recent ? "recent_error" : "ok",
      pending: result.pending_update_count,
    };
  } catch {
    return { status: "unavailable" };
  }
}

export function databaseHealth(run = wrangler) {
  try {
    const [response] = JSON.parse(
      run(
        [
          "d1",
          "execute",
          "DB",
          "--remote",
          "--json",
          "--command",
          "SELECT COUNT(*) AS queued, COUNT(CASE WHEN created <= (unixepoch()-86400)*1000 THEN 1 END) AS stalled FROM verification_requests JOIN verification_batches USING(batch) WHERE terminal IS NULL",
        ],
        undefined,
        25000,
      ),
    );
    const { queued, stalled } = response.results[0];
    if (
      response.success &&
      Number.isSafeInteger(queued) &&
      Number.isSafeInteger(stalled)
    )
      return { status: "ok", queued, stalled };
  } catch {
    // Do not surface Wrangler errors, command output or target details.
  }
  return { status: "unavailable" };
}
