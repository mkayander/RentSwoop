import { direct, journalPath } from "./direct.ts";
import { atlasApi } from "./atlas-api.ts";
import { openAtlas } from "./atlas-link.ts";
import { syncOperations } from "./operations-sync.ts";
import { version } from "../package.json";
import { command } from "./commands.ts";
import { workerStore } from "./catalog-runtime.ts";
import { selectCatalog } from "./catalog-read.ts";
import { type Env, checkTransport, failureCategory, tg } from "./transport.ts";
import { observe } from "./metrics.ts";
import { vote } from "./votes.ts";
export { vote };
export { coverPhoto } from "./listing-media.ts";
export { sendCard } from "./send-card.ts";
export { scan, deliverClaimedCard } from "./scan.ts";
export type { Env } from "./transport.ts";

export default {
  async scheduled(_c: ScheduledController, e: Env) {
    try {
      await observe(e.DB, _c.scheduledTime, async (metrics) => {
        if (!e.DB) throw Error("D1_unavailable");
        e = await selectCatalog(e);
        const store = workerStore(
          e,
          e.catalog ? { mode: "d1", catalog: e.catalog } : undefined,
        );
        if (!e.VERIFICATION_SOURCE) {
          await store.scan(metrics);
          return;
        }
        const tasks = await Promise.allSettled([
          store.scan(metrics),
          store.reconcile(metrics, _c.scheduledTime),
          e.DB.batch(
            ["command_updates", "command_messages"].map((table) =>
              e.DB.prepare("DELETE FROM " + table + " WHERE created < ?").bind(
                Date.now() - 7 * 86400000,
              ),
            ),
          ),
        ]);
        // Keep the private checkpoint behind delivery and queue settlement.
        // Do not repeat external operations on reconciliation failure.
        await syncOperations(e, _c.scheduledTime);
        for (const task of tasks)
          if (task.status === "rejected") throw task.reason;
      });
    } catch (error) {
      throw Error("Scheduled operation failed: " + failureCategory(error));
    }
  },
  async fetch(req: Request, e: Env) {
    if (new URL(req.url).pathname === journalPath) return direct(req, e);
    if (
      new URL(req.url).pathname.startsWith("/api/atlas") ||
      new URL(req.url).pathname === "/atlas-login"
    )
      return selectCatalog(e)
        .then((bound) => atlasApi(req, bound))
        .catch(() => new Response(null, { status: 503 }));
    if (req.method === "GET" && new URL(req.url).pathname === "/health") {
      try {
        e = await selectCatalog(e);
        if (
          !e.TOKEN ||
          (!e.catalog && (!e.NOTION || !e.NOTION_SOURCE)) ||
          !e.CHAT ||
          !(e.OWNER_ID || e.MAX) ||
          !e.DB ||
          !e.GROUP_SIZE ||
          !e.HOOK ||
          !Number.isFinite(Date.parse(e.START))
        )
          throw Error("Invalid configuration");
        checkTransport();
        return new Response("v" + version, {
          headers: { "Cache-Control": "no-store" },
        });
      } catch {
        return new Response(null, {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        });
      }
    }
    if (
      req.method !== "POST" ||
      new URL(req.url).pathname !== "/telegram" ||
      ![e.HOOK, e.COMMAND_HOOK].some(
        (secret) =>
          !!secret &&
          req.headers.get("X-Telegram-Bot-Api-Secret-Token") === secret,
      )
    )
      return new Response(null, { status: 404 });
    try {
      e = await selectCatalog(e);
      const update = await (e.catalog ? req.clone() : req).json<
        Parameters<typeof command>[1]
      >();
      if (
        e.catalog &&
        /^(?:[a-f0-9]{32}:|[a-z0-9]+[|]rate:)/.test(
          update.callback_query?.data ?? "",
        )
      ) {
        if (await workerStore(e, { mode: "d1", catalog: e.catalog }).vote(req))
          await tg(e, "answerCallbackQuery", {
            callback_query_id: update.callback_query?.id,
            text:
              e.SEARCH_POLICY?.language === "ru"
                ? "Оценка сохранена"
                : "Rating saved",
          }).catch(() => {});
        return new Response("ok");
      }
      if (
        update.message &&
        !update.callback_query &&
        update.message.chat.id !== Number(e.CHAT)
      ) {
        await openAtlas(e, update.update_id, update.message);
        return new Response("ok");
      }
      if (/^[a-f0-9]{32}:[1-5]$/.test(update.callback_query?.data ?? ""))
        await vote(e, update);
      else await command(e, update);
      return new Response("ok");
    } catch (error) {
      console.error("Webhook failure", failureCategory(error));
      return new Response(null, { status: 503 });
    }
  },
} satisfies ExportedHandler<Env>;
