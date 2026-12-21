import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import {
  dashboard,
  renderDashboard,
  type Lead,
} from "@rentswoop/housing/dashboard";
import { assertGroup, tg, notion, type Env } from "./transport.ts";
import type { vote } from "./worker.ts";
import { enqueue, progress, results, isSummary } from "./verification.ts";
import { queryFields } from "./scan-query.ts";

type Update = Parameters<typeof vote>[1] & {
  message?: {
    text?: string;
    chat: { id: number };
    from?: { id: number; is_bot?: boolean };
    sender_chat?: unknown;
  };
};
type Button =
  { text: string; callback_data: string } | { text: string; url: string };
type Screen = { text: string; keys: Button[][] };
const btn = (text: string, callback_data: string) => ({ text, callback_data });
const navigation = (prefix: string, i: number, n: number) => [
  ...(i > 0 ? [btn("←", prefix + (i - 1))] : []),
  btn("🏠", "status"),
  ...(i + 1 < n ? [btn("→", prefix + (i + 1))] : []),
];

async function apartments(e: Env) {
  const rows: Apartment[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const data: {
      results: Apartment[];
      has_more: boolean;
      next_cursor: string | null;
    } = await notion(
      e,
      "data_sources/" + e.NOTION_SOURCE + "/query?" + queryFields,
      {
        start_cursor: cursor,
        page_size: 100,
        filter: {
          or: ["New", "Review", "Shortlist"].map((equals) => ({
            property: "Stage",
            select: { equals },
          })),
        },
      },
    );
    rows.push(...data.results);
    if (!data.has_more) break;
    if (!data.next_cursor || seen.has(data.next_cursor) || seen.size >= 19)
      throw Error("Incomplete lead list");
    cursor = data.next_cursor;
    seen.add(cursor);
  } while (cursor);
  return rows;
}

async function fingerprint(leads: Lead[]) {
  const data = JSON.stringify(
    leads
      .map((l) => [l.page, l.listing])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)),
    ).slice(0, 12),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}

async function screen(
  e: Env,
  action: string,
  arg: string,
  batch: string,
): Promise<Screen> {
  const policy = e.SEARCH_POLICY ?? defaultPolicy;
  const t = (en: string, ru: string) => (policy.language === "ru" ? ru : en);
  const now = Date.now();
  const home = [[btn(t("Dashboard", "Обзор"), "status")]];
  const info = (text: string) => ({ text, keys: home });
  let eta = t("Pickup schedule unavailable", "Время обзора неизвестно");
  if (e.REVIEW_UTC && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.REVIEW_UTC)) {
    const slot = Date.parse(
      new Date(now).toISOString().slice(0, 10) + "T" + e.REVIEW_UTC + ":00Z",
    );
    const next = new Date(slot <= now ? slot + 86400000 : slot);
    eta =
      t("Next scheduled review", "Следующий обзор") +
      " · " +
      next.toISOString().slice(0, 16).replace("T", " ") +
      " UTC";
  }
  if (action === "help")
    return info(
      t(
        "/status — overview\n/pending · /blocked — browse leads\n/verify — preview a batch\n/verify <ID> — queue one listing\n/results — latest completed review\n/help — commands\nReviews are scheduled. Recommendations only.",
        "/status — обзор\n/pending · /blocked — объявления\n/verify — выбрать все\n/verify <ID> — в очередь по одному\n/results — последняя проверка\n/help — команды\nПроверка по расписанию. Только рекомендации.",
      ),
    );
  if (action === "results" || action.startsWith("r:")) {
    const [, id, pos] = action.split(":");
    const target = id || arg || (await progress(e)).latest;
    if (!target)
      return info(t("No completed reviews.", "Завершённых проверок нет."));
    const i = Number(pos ?? 0);
    const detail = await results(e, target, i);
    return {
      text: detail.text,
      keys: [navigation("r:" + target + ":", i, detail.count)],
    };
  }
  const d = dashboard(await apartments(e), e.START, now, policy);
  if (action === "status") {
    const p = await progress(e);
    return {
      text: [
        renderDashboard(d, "status", 0, now, policy),
        t("Outstanding", "В очереди") +
          ": " +
          p.queued +
          " · " +
          t("Overdue", "Просрочено") +
          ": " +
          p.stalled,
        t("Last completed", "Завершено") +
          ": " +
          (p.completed
            ? new Date(p.completed)
                .toISOString()
                .slice(0, 16)
                .replace("T", " ") + " UTC"
            : "—"),
        eta,
      ].join("\n"),
      keys: [
        [
          btn(t("Verify all", "Проверить все"), "verify"),
          btn(t("Results", "Результаты"), "results"),
        ],
        [
          btn(t("Pending", "Ожидают"), "pending"),
          btn(t("Blocked", "Нет доступа"), "blocked"),
        ],
        [btn(t("Refresh", "Обновить"), "status")],
      ],
    };
  }
  const [view, at] = action.split(":");
  if (view === "pending" || view === "blocked") {
    const rows = d.leads.filter((l) => l.check.toLowerCase() === view);
    const i = Math.min(Number(at ?? 0), Math.max(0, rows.length - 1));
    const lead = rows[i];
    const keys: Button[][] = [];
    if (lead) {
      const links: Button[] = [];
      for (const [text, url] of [
        [t("Listing", "Объявление"), lead.row.properties.URL?.url],
        ["Notion", lead.row.url],
      ] as const) {
        if (
          url &&
          url.length <= 1024 &&
          URL.canParse(url) &&
          new URL(url).protocol === "https:"
        )
          links.push({ text, url });
      }
      if (links.length) keys.push(links);
      if (lead.listing && lead.listing.length <= 2000)
        keys.push([
          btn(
            t("Verify", "Проверить"),
            "one:" + lead.page + ":" + (await fingerprint([lead])).slice(0, 12),
          ),
        ]);
    }
    keys.push(navigation(view + ":", i, rows.length));
    return { text: renderDashboard(d, view, i, now, policy), keys };
  }
  const stale = info(
    t(
      "Listing set changed or ambiguous. Refresh to continue.",
      "Данные изменились или неоднозначны. Обновите список.",
    ),
  );
  let selected: Lead[];
  if (view === "one" || arg) {
    selected = d.leads.filter((l) => (arg ? l.listing === arg : l.page === at));
    if (
      !arg &&
      selected.length === 1 &&
      (await fingerprint(selected)).slice(0, 12) !== action.split(":")[2]
    )
      return stale;
    if (
      selected.length !== 1 ||
      !selected[0].listing ||
      d.leads.filter((l) => l.listing === selected[0].listing).length !== 1
    )
      return stale;
  } else {
    selected = d.leads.filter((l) => l.bulk).slice(0, 50);
    if (!selected.length)
      return info(
        t(
          "No leads in the alert window.",
          "Нет подходящих объявлений в окне уведомлений.",
        ),
      );
    const hash = await fingerprint(selected);
    if (view === "verify")
      return {
        text:
          t(
            "Request scheduled review? Up to 50 at a time. Already queued leads are skipped.",
            "Запросить проверку по расписанию? До 50 за раз. Повторы пропускаются.",
          ) +
          "\n" +
          selected.length +
          " · " +
          eta,
        keys: [
          [
            btn(t("Confirm", "Подтвердить"), "confirm:" + hash),
            btn(t("Cancel", "Отмена"), "status"),
          ],
        ],
      };
    if (view !== "confirm" || hash !== at) return stale;
  }
  const n = await enqueue(e, selected, batch);
  return info(
    t("Newly queued", "Добавлено в очередь") +
      ": " +
      n +
      " / " +
      selected.length +
      (n ? " · /results " + batch : "") +
      "\n" +
      eta +
      "\n" +
      t(
        "Recommendations only. Listing unchanged.",
        "Только рекомендации. Данные не изменены.",
      ),
  );
}
export async function command(e: Env, u: Update) {
  if (!e.VERIFICATION_SOURCE || !Number.isSafeInteger(u.update_id)) return;
  const q = u.callback_query,
    m = u.message;
  const actor = q?.from ?? m?.from;
  if (
    !actor ||
    String(actor.id) !== (e.OWNER_ID ?? e.MAX) ||
    String((q ? q.message : m)?.chat?.id) !== e.CHAT ||
    m?.sender_chat ||
    m?.from?.is_bot
  )
    return;
  let message = q?.message?.message_id;
  let action = "",
    arg = "";
  if (q) {
    const data = q.data ?? "";
    if (!message) return;
    if (
      /^r:[a-zA-Z0-9]{1,48}:0$/.test(data) &&
      (await isSummary(e, data.split(":")[1], message))
    ) {
      action = data;
      message = undefined;
    } else {
      const allowed = await e.DB.prepare(
        "SELECT buttons FROM command_messages WHERE message=? AND created>?",
      )
        .bind(message, Date.now() - 86400000)
        .first<string>("buttons");
      if (!allowed || !(JSON.parse(allowed) as string[]).includes(data)) {
        await tg(e, "answerCallbackQuery", {
          callback_query_id: q.id,
          text: "/status",
        });
        return;
      }
      action = data.slice(data.indexOf("|") + 1);
    }
  } else {
    const match =
      /^\/(status|pending|blocked|verify|results|help)(?:@(\w+))?(?:\s+([^\n]+))?$/.exec(
        m?.text?.trim() ?? "",
      );
    if (!match) return;
    if (match[2]) {
      const bot = await tg(e, "getMe", {});
      if (
        !bot.ok ||
        bot.result.username.toLowerCase() !== match[2].toLowerCase()
      )
        return;
    }
    action = match[1];
    arg = match[3]?.trim() ?? "";
    if (arg && action !== "verify" && action !== "results") return;
  }
  await assertGroup(e);
  const id = u.update_id.toString(36);
  const claim = await e.DB.prepare(
    "INSERT OR IGNORE INTO command_updates(id,created) VALUES(?,?)",
  )
    .bind(u.update_id, Date.now())
    .run();
  if (!claim.meta.changes) return;
  if (q)
    await tg(e, "answerCallbackQuery", { callback_query_id: q.id }).catch(
      () => {},
    );
  let page: Screen;
  try {
    page = await screen(e, action, arg, id);
  } catch {
    page = {
      text:
        e.SEARCH_POLICY?.language === "ru"
          ? "Не удалось обновить данные. Проверьте /status."
          : "Could not refresh data. Check /status.",
      keys: [],
    };
  }
  const buttons: string[] = [];
  for (const row of page.keys)
    for (const button of row)
      if ("callback_data" in button) {
        button.callback_data = id + "|" + button.callback_data;
        buttons.push(button.callback_data);
      }
  const response = await tg(e, message ? "editMessageText" : "sendMessage", {
    chat_id: e.CHAT,
    message_id: message,
    text: page.text,
    reply_markup: { inline_keyboard: page.keys },
    link_preview_options: { is_disabled: true },
  });
  if (response.ok && buttons.length)
    await e.DB.prepare(
      "INSERT OR REPLACE INTO command_messages(message,buttons,created) VALUES(?,?,?)",
    )
      .bind(response.result.message_id, JSON.stringify(buttons), Date.now())
      .run();
}
