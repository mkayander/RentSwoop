import {
  decisions,
  describe,
  history as decisionHistory,
  recordDecision,
  reasons,
  digest,
  homeKey,
} from "./decisions.ts";
import {
  compareScenario,
  scenarioOptions,
  renderScenario,
} from "@rentswoop/housing/scenario";
import { prioritySnapshot } from "./priority.ts";
import { priorityText } from "@rentswoop/housing/planner";
import { daily } from "@rentswoop/housing/daily";
import { healthText } from "./metrics.ts";
import { rankedInventory, loadEvidence } from "./evidence.ts";
import { saveVote } from "./votes.ts";
import {
  shortlist,
  rankingText,
  feedbackProgress,
  questions,
  followUps,
  followUpList,
} from "@rentswoop/housing/ranking";
import { listingMedia, reviewSources } from "./listing-media.ts";
import { defaultPolicy } from "@rentswoop/housing";
import {
  dashboard,
  renderDashboard,
  renderVerified,
  reviewLeads,
  type Lead,
} from "@rentswoop/housing/dashboard";
import { emphasis, assertGroup, tg, type Env } from "./transport.ts";
import type { vote } from "./worker.ts";
import { enqueue, progress, results, isSummary } from "./verification.ts";
import { singleReview, verifiedReport } from "@rentswoop/housing/verified";
import { apartments, scanCutoff, IncompleteInventory } from "./scan-query.ts";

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
type Screen = { text: string; keys: Button[][]; photo?: string };
const btn = (text: string, callback_data: string) => ({ text, callback_data });
const navigation = (prefix: string, i: number, n: number, home: string) => [
  ...(i > 0 ? [btn("←", prefix + (i - 1))] : []),
  btn(home, "status"),
  ...(i + 1 < n ? [btn("→", prefix + (i + 1))] : []),
];

async function fingerprint(leads: Pick<Lead, "page" | "listing">[]) {
  const data = JSON.stringify(
    leads
      .map((l) => [l.page, l.listing])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return digest(data);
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
  const label = t("More", "Ещё");
  const home = [[btn(label, "status")]];
  if (action === "scans")
    return {
      text: await healthText(e.DB, now, policy.language === "ru"),
      keys: home,
    };
  const history = btn(t("Review history", "История проверок"), "history:0");
  const rankingButtons = [
    btn(t("🏆 Top picks", "🏆 Лучшие"), "pick"),
    btn(t("Compare", "Сравнить"), "compare"),
    btn(t("Recommend", "Совет"), "recommend"),
  ];
  const decisionButtons = [
    btn(t("⭐ Rate homes", "⭐ Оценить"), "deck"),
    btn(t("🔎 Follow-ups", "🔎 Что уточнить"), "checks"),
  ];
  const whatIfButton = btn(t("What if?", "Что если?"), "scenario");
  const dailyButtons = [
    btn(t("📌 Today", "📌 Сегодня"), "today"),
    whatIfButton,
  ];
  const menu = [
    [
      btn(t("Pending", "Ожидают"), "pending"),
      btn(t("Blocked", "Нет доступа"), "blocked"),
    ],
    [
      btn(t("Priority checks", "Что проверить"), "priority"),
      btn(t("Verify all", "Проверить все"), "verify"),
      btn(t("Results", "Результаты"), "results"),
    ],
    [
      btn(t("📩 Email leads", "📩 По письмам"), "email"),
      btn(t("Verified alerts", "Проверенные"), "verified"),
    ],
    dailyButtons,
    [btn(t("My decisions", "Мои решения"), "decisions")],
    rankingButtons,
    decisionButtons,
    [history, btn(t("Help", "Помощь"), "help")],
    [
      btn(t("Refresh", "Обновить"), "status"),
      btn(t("Scan health", "Сканирование"), "scans"),
    ],
  ];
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
    return {
      text:
        t(
          "RentSwoop · Help\nBrowse Pending or Blocked and tap Verify on a listing. Verify all previews a batch before you confirm. Results opens the latest review. Use Review history for older batches.\n\nReviews run on schedule and leave listings unchanged.",
          "RentSwoop · Помощь\nОткройте «Ожидают» или «Нет доступа» и нажмите «Проверить» на карточке. «Проверить все» покажет количество до подтверждения. «Результаты» откроют последнюю проверку, «История проверок» — предыдущие.\n\nПроверка по расписанию. Данные квартир не меняются.",
        ) +
        "\n\n/today · /compare · /scenario · /more\n/status · /scans · /pending · /blocked · /verify · /results · /help\n/pick · /compare · /recommend",
      keys: [
        ...menu.slice(0, 2),
        dailyButtons,
        rankingButtons,
        decisionButtons,
        [history, home[0][0]],
      ],
    };
  if (action.startsWith("history:")) {
    const i = Number(action.split(":")[1]);
    const { results: batches } = await e.DB.prepare(
      "SELECT batch,completed FROM verification_batches WHERE completed IS NOT NULL ORDER BY completed DESC,rowid DESC LIMIT 6 OFFSET ?",
    )
      .bind(i * 5)
      .all<{ batch: string; completed: number }>();
    if (!batches.length)
      return info(t("No completed reviews.", "Завершённых проверок нет."));
    const keys: Button[][] = batches
      .slice(0, 5)
      .map((b) => [
        btn(
          new Date(b.completed).toISOString().slice(0, 16).replace("T", " ") +
            " UTC · " +
            b.batch,
          "r:" + b.batch + ":0",
        ),
      ]);
    keys.push(
      navigation("history:", i, i + (batches.length > 5 ? 2 : 1), label),
    );
    return {
      text: t(
        "Review history · choose a batch",
        "История проверок · выберите группу",
      ),
      keys,
    };
  }
  if (action.startsWith("batch:")) {
    const id = action.slice(6);
    const row = await e.DB.prepare(
      "SELECT count(*) AS total,count(terminal) AS finished,completed FROM verification_requests JOIN verification_batches USING(batch) WHERE batch=? GROUP BY batch",
    )
      .bind(id)
      .first<{ total: number; finished: number; completed: number | null }>();
    if (!row) return info(t("Batch unavailable.", "Группа недоступна."));
    if (!row.completed)
      return {
        text:
          t("Batch ", "Группа ") +
          id +
          "\n" +
          t("Reviewed", "Проверено") +
          ": " +
          row.finished +
          " / " +
          row.total +
          "\n" +
          eta,
        keys: [[btn(t("Refresh", "Обновить"), action), home[0][0]]],
      };
    action = "r:" + id + ":0";
  }
  if (action === "results" || action.startsWith("r:")) {
    const [, id, pos] = action.split(":");
    const target = id || arg || (await progress(e)).latest;
    if (!target)
      return info(t("No completed reviews.", "Завершённых проверок нет."));
    const i = Number(pos ?? 0);
    const detail = await results(e, target, i);
    const media = detail.media;
    const links: Button[] = [];
    if (media?.listing)
      links.push({ text: t("Listing", "Объявление"), url: media.listing });
    if (media && !e.catalog) links.push({ text: "Notion", url: media.notion });
    if (media?.photo)
      links.push({ text: t("📷 Photo", "📷 Фото"), url: media.photo });
    return {
      text: detail.text,
      photo: media?.photo,
      keys: [
        ...(links.length ? [links] : []),
        ...(detail.sources ? [detail.sources] : []),
        navigation("r:" + target + ":", i, detail.count, label),
        [history],
      ],
    };
  }
  const [view, at, origin, identity] = action.split(":");
  if (view === "scenario") {
    const choices = scenarioOptions(policy);
    const token = await digest(JSON.stringify(policy));
    const option = choices.find((o) => o.key === at);
    if (!option || token !== origin)
      return {
        text: at
          ? t(
              "Limits changed. Choose again.",
              "Лимиты изменились. Выберите снова.",
            )
          : t(
              "Try one temporary limit. Your settings stay unchanged.",
              "Попробуйте один лимит. Настройки не изменятся.",
            ),
        keys: [
          ...choices.map((o) => [
            btn(o.label, "scenario:" + o.key + ":" + token),
          ]),
          [dailyButtons[0], home[0][0]],
        ],
      };
    const rows = await apartments(e, false, true);
    const evidence = await loadEvidence(e, rows, now);
    const keys = [
      [btn(t("← Another limit", "← Другой лимит"), "scenario")],
      [dailyButtons[0], home[0][0]],
    ];
    if (evidence.status === "unavailable")
      return {
        text: t(
          "Review history unavailable. Try again later.",
          "Нет доступа к истории проверок. Повторите позже.",
        ),
        keys,
      };
    const result = compareScenario(
      rows,
      policy,
      option.policy,
      now,
      e.RATING_PROPERTY || "Rating",
      evidence.reviews,
    );
    return {
      text: [
        option.label,
        evidence.invalid &&
          t(
            "Some reviews failed validation.",
            "Часть проверок содержит ошибки.",
          ),
        renderScenario(result, policy.language),
      ]
        .filter(Boolean)
        .join("\n"),
      keys,
    };
  }
  const ranking = [
    "today",
    "saved",
    "passed",
    "decisions",
    "focus",
    "follow",
    "pick",
    "compare",
    "recommend",
    "why",
    "evidence",
    "check",
    "checks",
    "deck",
  ].includes(view);
  const priority = view === "priority" || view === "prioritize";
  const single = view === "one" || (view === "verify" && !!arg);
  const diagnostics = view === "status" || view === "verified";
  const active = await apartments(
    e,
    view === "email",
    ranking || diagnostics || single || priority,
    priority ? "optional" : false,
  );
  const since = scanCutoff(e.START, now);
  const reviewButton = (page: string, token: string) =>
    btn(
      t("Request verification", "Запросить проверку"),
      "one:" + page + ":" + token.slice(0, 12),
    );
  const d = dashboard(active, e.START, now, policy);
  if (ranking) {
    const detail = view === "why" || view === "evidence" || view === "follow";
    const context = detail ? origin : view;
    const focused = context === "focus";
    const snapshot =
      view === "today" || focused
        ? await loadEvidence(e, active, now)
        : undefined;
    const ranked = await rankedInventory(e, active, policy, now, snapshot);
    const all = shortlist(ranked);
    const log = await decisions(e);
    const byItem = new Map(
      await Promise.all(
        all.map(async (item) => {
          const page = item.row.id.replaceAll("-", "").toLowerCase();
          const token = await fingerprint([{ page, listing: item.id }]);
          const key = await homeKey(e, token);
          return [
            item,
            { item, page, token, key, entry: log?.get(key) },
          ] as const;
        }),
      ),
    );
    const passed = new Set(
      all.filter((item) => byItem.get(item)?.entry?.choice === "pass"),
    );
    const showDecisions = btn(t("My decisions", "Мои решения"), "decisions");
    const firstLevel = [
      [
        btn(t("📌 Today", "📌 Сегодня"), "today"),
        btn(t("Compare", "Сравнить"), "compare"),
      ],
      [whatIfButton, home[0][0]],
    ];
    if (view === "decisions") {
      if (!log)
        return info(
          t(
            "Decision storage needs an update.",
            "Хранилище решений требует обновления.",
          ),
        );
      const current = all.flatMap((item) => {
        const entry = byItem.get(item)?.entry;
        return entry && entry.choice !== "undo" ? [entry] : [];
      });
      return {
        text: [
          t(
            "My decisions · eligible homes",
            "Мои решения · подходящие варианты",
          ),
          t("Decided ", "Решено ") +
            current.length +
            " · " +
            t("Undecided ", "Без решения ") +
            (all.length - current.length),
          t("Pursue ", "Рассмотреть ") +
            (current.length - passed.size) +
            " · " +
            t("Pass ", "Пропустить ") +
            passed.size,
          ...Object.entries(reasons).map(
            ([k, [en, ru]]) =>
              t(en, ru) + " · " + current.filter((x) => x.reason === k).length,
          ),
          t(
            "Intent only. Contact and visits are not tracked.",
            "Это только намерения. Контакты и просмотры не отслеживаются.",
          ),
        ].join("\n"),
        keys: [
          [btn(t("Browse all picks", "Все варианты"), "saved")],
          ...firstLevel,
        ],
      };
    }
    const visible = all.filter((item) => !passed.has(item));
    if (view === "today") {
      const brief = daily(
        ranked,
        policy,
        now,
        snapshot?.status === "unavailable"
          ? "unavailable"
          : snapshot?.invalid
            ? "partial"
            : "ok",
        passed,
      );
      const buttons = visible
        .slice(0, 3)
        .map((item, i) =>
          btn(
            "#" +
              (i + 1) +
              (byItem.get(item)?.entry?.choice === "pursue" ? " ✓" : ""),
            "focus:" + i + ":focus:" + byItem.get(item)!.token,
          ),
        );
      return {
        text: brief.text,
        keys: [
          ...(buttons.length ? [buttons] : []),
          ...firstLevel,
          [
            btn(t("Priority checks", "Что проверить"), "priority"),
            showDecisions,
          ],
          ...(passed.size
            ? [
                [
                  btn(
                    t("Show passed · ", "Пропущено · ") + passed.size,
                    "passed:0:passed:" + byItem.get([...passed][0])!.token,
                  ),
                ],
              ]
            : []),
        ],
      };
    }
    const deck = context === "deck";
    const checking = context === "checks" || context === "check";
    const choices = focused
      ? visible.slice(0, 3)
      : context === "passed"
        ? [...passed]
        : context === "saved"
          ? all
          : checking
            ? followUps(ranked)
            : deck
              ? shortlist(ranked).filter(
                  (x) =>
                    x.rating === null &&
                    /^[a-f0-9]{32}$/i.test(x.row.id.replaceAll("-", "")),
                )
              : shortlist(ranked).slice(0, 5);
    const progressText = () => {
      const { liked, disliked, ready } = feedbackProgress(ranked);
      return [
        t("⭐ Rate homes", "⭐ Оценить квартиры") +
          " · " +
          choices.length +
          t(" unrated", " без оценки"),
        "👍 " + liked + " (4–5) · 👎 " + disliked + " (1–2)",
        ready
          ? t("Personalization active", "Персонализация включена")
          : t(
              "Learning starts at 2 likes and 2 dislikes. Rate honestly or skip.",
              "Для обучения нужны по две оценки каждого типа. Оцените честно или пропустите.",
            ),
      ].join("\n");
    };
    if (!choices.length && focused)
      return {
        text: t(
          "Picks changed. Refresh the list.",
          "Список изменился. Обновите подборку.",
        ),
        keys: [dailyButtons, home[0]],
      };
    if (!choices.length && deck)
      return info(
        progressText() +
          "\n" +
          t("No unrated picks left.", "Нет вариантов без оценки."),
      );
    if (!choices.length && checking)
      return info(
        t("No picks need follow-up.", "Нет вариантов для уточнения."),
      );
    if (!choices.length)
      return info(
        t(
          "No eligible picks in the last seven days.",
          "За последние семь дней подходящих вариантов нет.",
        ),
      );
    const keys: Button[][] = [];
    const items = choices.map((item) => byItem.get(item)!);
    if (view === "checks") {
      const pages = Math.ceil(choices.length / 5);
      const current = Math.min(Number(at ?? 0), pages - 1);
      const offset = current * 5;
      keys.push(
        items
          .slice(offset, offset + 5)
          .map(({ token }, j) =>
            btn(
              "#" + (offset + j + 1),
              "check:" + (offset + j) + ":check:" + token,
            ),
          ),
        navigation("checks:", current, pages, label),
      );
      return { text: followUpList(choices, offset, policy.language), keys };
    }
    if (view === "compare") {
      keys.push(
        items
          .slice(0, 3)
          .map(({ token }, j) =>
            btn("#" + (j + 1), "pick:" + j + ":compare:" + token),
          ),
        rankingButtons,
        home[0],
      );
      return { text: rankingText(choices, view, 0, policy.language), keys };
    }
    const i = identity
      ? items.findIndex((x) => x.token === identity)
      : Math.min(Number(at ?? 0), items.length - 1);
    if (i < 0)
      return {
        text: t(
          "Picks changed. Refresh the list.",
          "Список изменился. Обновите подборку.",
        ),
        keys: [dailyButtons, decisionButtons, rankingButtons, home[0]],
      };
    const { item, page, token } = items[i];
    const owner = items[i];
    const entry = owner.entry;
    const source = detail
      ? origin
      : view === "recommend" && i > 0
        ? "pick"
        : view;
    const target = ":" + i + ":" + source + ":" + token;
    const review = reviewSources(item.review?.body ?? "", item.id);
    let photo: string | undefined;
    if (/^[a-f0-9]{32}$/.test(page)) {
      const media = listingMedia(item.row, page, item.id);
      photo = media.photo;
      const links: Button[] = e.catalog
        ? []
        : [{ text: "Notion", url: media.notion }];
      if (media.listing)
        links.unshift({ text: t("Listing", "Объявление"), url: media.listing });
      if (photo) links.push({ text: t("📷 Photo", "📷 Фото"), url: photo });
      keys.push(links);
      if (review.sources.length) keys.push(review.sources);
      const tools: Button[] = [];
      if (view !== "why")
        tools.push(
          btn(t("Why this score?", "Почему такой балл?"), "why" + target),
        );
      if (view !== "evidence" && review.body)
        tools.push(btn(t("Evidence", "Проверка"), "evidence" + target));
      if (tools.length) keys.push(tools);
      if (!detail && questions(item).length)
        keys.push([btn(t("Follow-up", "Что уточнить"), "follow" + target)]);
      if (
        !deck &&
        singleReview(active, { page }, shortlist(ranked), since, now)
      )
        keys.push([reviewButton(page, token)]);
      if (log && !detail) {
        const decide = (label: string, op: string) =>
          btn(
            label,
            "d:" +
              owner.key +
              ":" +
              (entry?.revision ?? 0).toString(36) +
              ":" +
              op,
          );
        keys.push([
          decide(t("Pursue", "Рассмотреть"), "pursue"),
          decide(t("Pass", "Пропустить"), "pass"),
        ]);
        if (entry && entry.choice !== "undo") {
          const options = Object.entries(reasons).map(([op, [en, ru]]) =>
            decide(t(en, ru), op),
          );
          for (let n = 0; n < options.length; n += 2)
            keys.push(options.slice(n, n + 2));
          keys.push([decide(t("Undo", "Отменить"), "undo"), showDecisions]);
        }
      }
      keys.push(
        [1, 2, 3, 4, 5].map((n) =>
          btn(
            (item.rating === n ? "✅ " : "⭐ ") + n,
            "rate:" + token + ":" + n,
          ),
        ),
      );
    }
    if (detail)
      keys.push([btn(t("← Back", "← Назад"), source + target), home[0][0]]);
    else if (focused) {
      const step = (index: number) =>
        btn(
          index < i ? "←" : "→",
          "focus:" + index + ":focus:" + items[index].token,
        );
      keys.push([
        ...(i ? [step(i - 1)] : []),
        btn(t("📌 Today", "📌 Сегодня"), "today"),
        ...(i + 1 < items.length ? [step(i + 1)] : []),
        home[0][0],
      ]);
    } else if (deck) {
      const next = (i + 1) % choices.length;
      keys.push([
        ...(choices.length > 1
          ? [
              btn(
                t("Skip / Next →", "Пропустить / Далее →"),
                "deck:" + next + ":deck:" + items[next].token,
              ),
            ]
          : []),
        btn(t("Refresh", "Обновить"), "deck"),
        home[0][0],
      ]);
    } else if (checking)
      keys.push([
        btn(t("← Follow-ups", "← Что уточнить"), "checks:" + Math.floor(i / 5)),
        home[0][0],
      ]);
    else if (context === "saved" || context === "passed") {
      const move = (n: number) =>
        btn(
          n < i ? "←" : "→",
          context + ":" + n + ":" + context + ":" + items[n].token,
        );
      keys.push([
        ...(i ? [move(i - 1)] : []),
        dailyButtons[0],
        ...(i + 1 < items.length ? [move(i + 1)] : []),
      ]);
    } else keys.push(navigation("pick:", i, choices.length, label));
    keys.push(rankingButtons);
    let text =
      view === "evidence"
        ? t("🔎 Latest review", "🔎 Последняя проверка") +
          "\n" +
          (review.body.slice(0, 3500) ||
            t("Evidence unavailable.", "Данные недоступны."))
        : rankingText(choices, detail ? view : source, i, policy.language);
    if (view === "why" && entry) {
      const previous = await decisionHistory(e, owner.key);
      text +=
        "\n\n" +
        t("Recent decisions", "Последние решения") +
        "\n" +
        previous
          .map(
            (x) =>
              new Date(x.created).toISOString().slice(0, 16).replace("T", " ") +
              " UTC · " +
              describe(x, policy.language === "ru"),
          )
          .join("\n");
    }
    if (entry && !detail) {
      text +=
        "\n\n" +
        t("Your decision · ", "Ваше решение · ") +
        describe(entry, policy.language === "ru");
      if (entry.choice !== "undo")
        text +=
          "\n" +
          t(
            "Optional reason below. No contact made.",
            "Причина по желанию. Сообщения владельцу не отправлялись.",
          );
    }
    return {
      text:
        view === "deck"
          ? progressText() + "\n\n" + text
          : snapshot?.status === "unavailable"
            ? t("Reviews unavailable. ", "Проверки недоступны. ") + text
            : text,
      photo,
      keys,
    };
  }
  if (diagnostics) {
    const snapshot = await loadEvidence(e, active, now);
    const picks = shortlist(
      await rankedInventory(e, active, policy, now, snapshot),
    );
    const warning =
      snapshot.status === "ok"
        ? ""
        : t(
            "\nIncomplete review history. Picks use listing fields only.",
            "\nИстория проверок неполная. Подборка учитывает только поля объявлений.",
          );
    const report = verifiedReport(active, picks, policy, now, since);
    if (view === "verified") {
      const i = Math.min(
        Number(at ?? 0),
        Math.max(0, report.details.length - 1),
      );
      const item = report.details[i];
      const keys: Button[][] = [];
      const lead =
        item && singleReview(active, { page: item.page }, picks, since, now);
      if (lead) keys.push([reviewButton(lead.page, await fingerprint([lead]))]);
      keys.push(navigation("verified:", i, report.details.length, label));
      return { text: renderVerified(report, policy, i) + warning, keys };
    }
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
        ...(p.retryAt
          ? [
              t(
                "Notion submissions paused until ",
                "Отправка в Notion приостановлена до ",
              ) + new Date(p.retryAt).toISOString(),
            ]
          : []),
        t("Last completed", "Завершено") +
          ": " +
          (p.completed
            ? new Date(p.completed)
                .toISOString()
                .slice(0, 16)
                .replace("T", " ") + " UTC"
            : "—"),
        eta,
        "",
        renderVerified(report, policy) + warning,
      ].join("\n"),
      keys: menu,
    };
  }

  if (view === "pending" || view === "blocked" || view === "email") {
    const rows = reviewLeads(d, view, policy);
    const i = Math.min(Number(at ?? 0), Math.max(0, rows.length - 1));
    const lead = rows[i];
    const keys: Button[][] = [];
    if (lead) {
      const links: Button[] = [];
      for (const [text, url] of [
        [t("Listing", "Объявление"), lead.row.properties.URL?.url],
        ["Notion", e.catalog ? undefined : lead.row.url],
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
      if (singleReview(active, { page: lead.page }, [], since, now))
        keys.push([
          btn(
            t("Verify", "Проверить"),
            "one:" + lead.page + ":" + (await fingerprint([lead])).slice(0, 12),
          ),
        ]);
    }
    keys.push(navigation(view + ":", i, rows.length, label));
    return { text: renderDashboard(d, view, i, now, policy), keys };
  }
  const stale = info(
    t(
      "Listing set changed or ambiguous. Refresh to continue.",
      "Данные изменились или неоднозначны. Обновите список.",
    ),
  );
  let selected: Pick<Lead, "page" | "listing">[];
  if (priority) {
    const { plan, revision } = await prioritySnapshot(e, active, now);
    const hash = await digest(JSON.stringify(revision));
    if (view === "priority")
      return {
        text: priorityText(plan, policy.language),
        keys: [
          ...(plan.priorities.length
            ? [
                [
                  btn(
                    t("Confirm checks", "Подтвердить проверки"),
                    "prioritize:" + hash,
                  ),
                ],
              ]
            : []),
          [
            btn(t("Refresh", "Обновить"), "priority"),
            btn(t("Verify all", "Проверить все"), "verify"),
            home[0][0],
          ],
        ],
      };
    if (!plan.priorities.length || hash !== at)
      return {
        ...stale,
        keys: [
          [
            btn(t("Refresh checks", "Обновить проверки"), "priority"),
            home[0][0],
          ],
        ],
      };
    selected = plan.priorities;
    batch = "VP" + batch;
  } else if (single) {
    const picks = active.some(
      (r) => r.properties.Check?.select?.name === "Verified",
    )
      ? shortlist(await rankedInventory(e, active, policy, now))
      : [];
    const lead = singleReview(
      active,
      arg ? { listing: arg } : { page: at },
      picks,
      since,
      now,
    );
    if (!lead || (!arg && (await fingerprint([lead])).slice(0, 12) !== origin))
      return info(
        t(
          "Review unavailable. The listing changed, is ambiguous, or has no current reviewable gap. Refresh the dashboard.",
          "Проверка недоступна. Данные изменились, неоднозначны или нет актуальных вопросов. Обновите меню.",
        ),
      );
    selected = [lead];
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
  return {
    keys: [
      [
        home[0][0],
        n
          ? btn(t("Track review", "Ход проверки"), "batch:" + batch)
          : btn(t("Latest results", "Последние результаты"), "results"),
      ],
      [
        btn(t("Pending", "Ожидают"), "pending"),
        btn(t("Blocked", "Нет доступа"), "blocked"),
      ],
    ],
    text:
      t("Newly queued", "Добавлено в очередь") +
      ": " +
      n +
      " / " +
      selected.length +
      (n ? " · " + t("Batch ", "Группа ") + batch : "") +
      "\n" +
      eta +
      "\n" +
      t(
        "Recommendations only. Listing unchanged.",
        "Только рекомендации. Данные не изменены.",
      ),
  };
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
    ("is_bot" in actor && actor.is_bot)
  )
    return;
  let message = q?.message?.message_id;
  let delivered: string | undefined;
  let action = "",
    arg = "";
  if (q) {
    const data = q.data ?? "";
    if (!message) return;
    // A read-only shortcut on a bot-authored card must never edit the card itself.
    const fromBot =
      q.message?.from?.is_bot &&
      String(q.message.from.id) === e.TOKEN.split(":")[0];
    if (data === "menu" && fromBot) {
      action = "today";
      message = undefined;
    } else if (
      /^r:[a-zA-Z0-9]{1,48}:0$/.test(data) &&
      (await isSummary(e, data.split(":")[1], message))
    ) {
      action = data;
      message = undefined;
    } else {
      const allowed = await e.DB.prepare(
        "SELECT buttons,created FROM command_messages WHERE message=?",
      )
        .bind(message)
        .first<{ buttons: string; created: number }>();
      if (!allowed && fromBot && /^[a-z0-9]+[|]/.test(data)) {
        message = undefined;
        action = "status";
      } else if (
        !allowed ||
        !(JSON.parse(allowed.buttons) as string[]).includes(data)
      ) {
        await tg(e, "answerCallbackQuery", {
          callback_query_id: q.id,
          text:
            e.SEARCH_POLICY?.language === "ru"
              ? "Кнопка устарела"
              : "Outdated button",
        }).catch(() => {});
        return;
      } else {
        delivered = allowed.buttons;
        action =
          allowed.created <= Date.now() - 86400000
            ? "status"
            : data.slice(data.indexOf("|") + 1);
      }
    }
  } else {
    const match =
      /^\/(today|start|scenario|more|scans|status|pending|blocked|verify|results|help|pick|compare|recommend)(?:@(\w+))?(?:\s+([^\n]+))?$/.exec(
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
    action =
      match[1] === "start"
        ? "today"
        : match[1] === "more"
          ? "status"
          : match[1];
    arg = match[3]?.trim() ?? "";
    if (arg && action !== "verify" && action !== "results") return;
  }
  await assertGroup(e);
  // The token binds the delivered button to a page/listing pair, never a rank.
  // Refresh from the configured source so a replaced or duplicate ID fails closed.
  const rating = /^rate:([a-f0-9]{24}):([1-5])$/.exec(action);
  const decide =
    /^d:([a-f0-9]{24}):([a-z0-9]+):(pursue|pass|undo|cost|layout|commute|lease|pets|unavailable)$/.exec(
      action,
    );
  let decisionToken = "";
  if (q && (rating || decide) && message) {
    const rows = await apartments(e);
    const pairs = rows
      .filter((r) => !r.archived && !r.in_trash)
      .map((r) => ({
        page: r.id.replaceAll("-", "").toLowerCase(),
        listing:
          r.properties["Listing ID"]?.rich_text
            ?.map((t) => t.plain_text)
            .join("")
            .trim() ?? "",
      }));
    const tokens = await Promise.all(pairs.map((pair) => fingerprint([pair])));
    const idx = rating
      ? tokens.indexOf(rating[1])
      : (await Promise.all(tokens.map((token) => homeKey(e, token)))).indexOf(
          decide![1],
        );
    const match = pairs[idx];
    if (
      !match ||
      !match.listing ||
      !/^[a-f0-9]{32}$/.test(match.page) ||
      pairs.filter((p) => p.page === match.page || p.listing === match.listing)
        .length !== 1
    ) {
      await tg(e, "answerCallbackQuery", {
        callback_query_id: q.id,
        text:
          e.SEARCH_POLICY?.language === "ru"
            ? "Обновите подборку"
            : "Refresh picks",
      }).catch(() => {});
      return;
    }
    if (rating)
      return saveVote(e, u.update_id, q.id, match.page, Number(rating[2]));
    decisionToken = tokens[idx];
  }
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
    if (decide && message && delivered && decisionToken) {
      const recorded = await recordDecision(
        e,
        decide[1],
        parseInt(decide[2], 36),
        decide[3],
        u.update_id,
        message,
        delivered,
      );
      action = "saved:0:saved:" + decisionToken;
      page = await screen(e, action, arg, id);
      if (!recorded)
        page.text =
          (e.SEARCH_POLICY?.language === "ru"
            ? "Решение изменилось. Проверьте ещё раз."
            : "Decision changed. Check again.") +
          "\n" +
          page.text;
    } else page = await screen(e, action, arg, id);
  } catch (error) {
    page = {
      text:
        (decide
          ? e.SEARCH_POLICY?.language === "ru"
            ? "Сохранение не подтверждено. Проверьте «Мои решения». "
            : "Save unconfirmed. Check My decisions. "
          : "") +
        (error instanceof IncompleteInventory
          ? e.SEARCH_POLICY?.language === "ru"
            ? "Неполный отчёт. "
            : "Incomplete report. "
          : "") +
        (e.SEARCH_POLICY?.language === "ru"
          ? "Не удалось обновить данные. Откройте меню."
          : "Could not refresh data. Open the menu to retry."),
      keys: [
        [
          btn(
            e.SEARCH_POLICY?.language === "ru" ? "🏠 Меню" : "🏠 Menu",
            "status",
          ),
          btn(e.SEARCH_POLICY?.language === "ru" ? "Помощь" : "Help", "help"),
        ],
      ],
    };
  }
  const buttons: string[] = [];
  for (const row of page.keys)
    for (const button of row)
      if ("callback_data" in button) {
        button.callback_data = id + "|" + button.callback_data;
        buttons.push(button.callback_data);
      }
  const common = {
    chat_id: e.CHAT,
    reply_markup: { inline_keyboard: page.keys },
  };
  const entities = emphasis(page.text);
  const deliver = async () => {
    if (page.photo && page.text.length <= 1024) {
      const caption = { caption: page.text, caption_entities: entities };
      const sent = message
        ? await tg(e, "editMessageMedia", {
            ...common,
            message_id: message,
            media: { type: "photo", media: page.photo, ...caption },
          })
        : await tg(e, "sendPhoto", {
            ...common,
            photo: page.photo,
            ...caption,
          });
      if (sent.ok || sent.error_code !== 400) return sent;
    }
    // A photo cannot become a plain text message. Never reuse an old
    // listing's image for another review, or truncate a long assessment.
    const edit = message && !q?.message?.photo?.length;
    return tg(e, edit ? "editMessageText" : "sendMessage", {
      ...common,
      message_id: edit ? message : undefined,
      text: page.text,
      entities,
      link_preview_options: { is_disabled: true },
    });
  };
  // An edit timeout may mean Telegram has already replaced the buttons.
  // Retire that exact keyboard first and only bind a confirmed response.
  if (
    message &&
    delivered &&
    (!q?.message?.photo?.length || (page.photo && page.text.length <= 1024))
  ) {
    const retired = await e.DB.prepare(
      "DELETE FROM command_messages WHERE message=? AND buttons=?",
    )
      .bind(message, delivered)
      .run();
    if (!retired.meta.changes) return;
  }
  const response = await deliver();
  if (response.ok && buttons.length)
    await e.DB.prepare(
      "INSERT OR REPLACE INTO command_messages(message,buttons,created) VALUES(?,?,?)",
    )
      .bind(response.result.message_id, JSON.stringify(buttons), Date.now())
      .run();
}
