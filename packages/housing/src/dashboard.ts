import {
  eligibilityBlockers,
  type Apartment,
  type SearchPolicy,
} from "./index.ts";
import { nextAction, type RecoveryAction } from "./recovery.ts";

export type Lead = {
  page: string;
  listing: string;
  bulk: boolean;
  check: "Pending" | "Blocked";
  row: Apartment;
};
export type Dashboard = {
  leads: Lead[];
  verified: number;
  pending: number;
  blocked: number;
  urgent: number;
  invalid: number;
  expired: number;
  beforeSetup: number;
};
const day = 86_400_000;

function expiry(row: Apartment, now: number) {
  const date = row.properties["First seen"]?.date?.start ?? "";
  const first = Date.parse(date);
  const calendar = date.slice(0, 10);
  if (
    !Number.isFinite(first) ||
    first > now ||
    !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(date) ||
    new Date(calendar).toISOString().slice(0, 10) !== calendar
  )
    return Infinity;
  return first + 7 * day;
}

/** All unresolved rows stay individually visible. Only current unambiguous
 * identities may enter a batch. Neither membership nor expiry depends on
 * matching preferences. Date exclusions count unresolved rows only. */
export function dashboard(
  rows: readonly Apartment[],
  start: string,
  now: number,
  _policy: SearchPolicy,
): Dashboard {
  const setup = Date.parse(start);
  if (!Number.isFinite(setup) || !Number.isFinite(now))
    throw new Error("Invalid dashboard window");
  const result: Dashboard = {
    leads: [],
    verified: 0,
    pending: 0,
    blocked: 0,
    urgent: 0,
    invalid: 0,
    expired: 0,
    beforeSetup: 0,
  };
  const ids = new Map<string, number>();
  const pages = new Map<string, number>();
  for (const row of rows) {
    const p = row.properties;
    if (
      row.archived ||
      row.in_trash ||
      !["New", "Review", "Shortlist"].includes(p.Stage?.select?.name ?? "")
    )
      continue;
    const page = row.id.replaceAll("-", "").toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(page) || pages.has(page)) continue;
    const end = expiry(row, now);
    pages.set(page, end);
    const listing =
      p["Listing ID"]?.rich_text
        ?.map((t) => t.plain_text)
        .join("")
        .trim() ?? "";
    ids.set(listing, (ids.get(listing) ?? 0) + 1);
    const check = p.Check?.select?.name;
    if (check === "Verified") {
      if (Number.isFinite(end) && end >= now && end - 7 * day >= setup)
        result.verified++;
      continue;
    }
    if (check !== "Pending" && check !== "Blocked") continue;
    if (check === "Pending") result.pending++;
    else result.blocked++;
    let current = false;
    if (!Number.isFinite(end)) result.invalid++;
    else if (end < now) result.expired++;
    else if (end - 7 * day < setup) result.beforeSetup++;
    else {
      current = true;
      if (end - now <= day) result.urgent++;
    }
    result.leads.push({
      page,
      listing,
      bulk: current && !!listing && listing.length <= 2000,
      check,
      row,
    });
  }
  for (const lead of result.leads)
    if (ids.get(lead.listing) !== 1) lead.bulk = false;
  result.leads.sort(
    (a, b) =>
      pages.get(a.page)! - pages.get(b.page)! ||
      a.listing.localeCompare(b.listing, "en") ||
      a.page.localeCompare(b.page, "en"),
  );
  return result;
}

const actions: Record<RecoveryAction, [string, string]> = {
  evidence_conflict: [
    "Check conflicting or invalid details",
    "Проверьте противоречивые или неверные данные",
  ],
  source_review: [
    "Review the source and status",
    "Проверьте источник и статус",
  ],
  missing_input: ["Complete missing evidence", "Уточните недостающие данные"],
  policy_miss: ["Review search criteria", "Сверьте с критериями поиска"],
  routes_needed: ["Confirm travel times", "Уточните время в пути"],
  route_limit: ["Review travel limits", "Сверьте время в пути с лимитами"],
  eligible: ["Meets the alert rules", "Подходит по правилам уведомлений"],
};

function compact(value: string) {
  return value
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, 160);
}

export type ReviewView = "pending" | "blocked" | "email";
export function reviewLeads(
  d: Dashboard,
  view: ReviewView,
  policy: SearchPolicy,
) {
  if (view !== "email")
    return d.leads.filter((l) => l.check.toLowerCase() === view);
  return d.leads.filter(({ bulk, row, listing }) => {
    const p = row.properties;
    if (
      !bulk ||
      (p.Beds?.number ?? 0) < 2 ||
      !/\bemail-only\b/i.test(
        p.Notes?.rich_text?.map((t) => t.plain_text).join("") ?? "",
      )
    )
      return false;
    const url = p.URL?.url ?? "";
    const idealista =
      /^https:\/\/(?:www\.)?idealista\.com\/(?:en\/)?inmueble\/(\d+)\/?$/.exec(
        url,
      );
    const fotocasa =
      /^https:\/\/(?:www\.)?fotocasa\.es\/es\/alquiler\/vivienda\/[\w/-]+\/(\d+)\/d\/?$/.exec(
        url,
      );
    if (
      !(idealista && listing === "idealista:" + idealista[1]) &&
      !(fotocasa && listing === "fotocasa:" + fotocasa[1])
    )
      return false;
    // Keep ordinary matches on the alert path. Never waive a known travel limit.
    const reasons = eligibilityBlockers(row, 0, policy);
    return (
      reasons.length > 0 &&
      reasons.every((r) =>
        [
          "ineligible_check",
          "office_missing",
          "beach_missing",
          "early_beach_missing",
          "early_over_budget",
        ].includes(r),
      )
    );
  });
}
export function renderDashboard(
  d: Dashboard,
  view: "status" | ReviewView,
  index: number,
  now: number,
  policy: SearchPolicy,
): string {
  const ru = policy.language === "ru";
  const t = (en: string, rus: string) => (ru ? rus : en);
  const pending = t("Pending", "На проверке"),
    blocked = t("Blocked", "Заблокировано");
  if (view === "status")
    return [
      t("Rental review", "Проверка объявлений"),
      t("Verified in window", "Проверено за период") + " · " + d.verified,
      pending + " · " + d.pending,
      blocked + " · " + d.blocked,
      t("Due within 24 hours", "Истекает за 24 ч") + " · " + d.urgent,
      t("Expired", "Срок истёк") + " · " + d.expired,
      t("Before setup", "До запуска") + " · " + d.beforeSetup,
      t("Date missing or invalid", "Нет даты или дата неверна") +
        " · " +
        d.invalid,
      t("Available for batch review", "Для групповой проверки") +
        " · " +
        d.leads.filter((l) => l.bulk).length,
    ].join("\n");
  const leads = reviewLeads(d, view, policy);
  const label =
    view === "email"
      ? t("📩 Email leads", "📩 По письмам")
      : view === "pending"
        ? pending
        : blocked;
  const lead = leads[index];
  if (!lead) return label + " · " + t("No item here", "Здесь нет объявления");
  const { row, listing } = lead;
  const p = row.properties;
  const end = expiry(row, now);
  const unresolved = eligibilityBlockers(row, now - 7 * day, policy);
  const missing: string[] = [];
  if (unresolved.includes("invalid_rent")) missing.push(t("rent", "аренда"));
  if (unresolved.includes("beds_missing"))
    missing.push(t("bedrooms", "спальни"));
  if (unresolved.includes("office_missing"))
    missing.push(t("office route", "маршрут до офиса"));
  if (
    unresolved.includes("beach_missing") ||
    unresolved.includes("early_beach_missing")
  )
    missing.push(t("beach route", "маршрут до пляжа"));
  if (p.Fees?.number == null) missing.push(t("fees", "сборы"));
  if (p.Garage?.select?.name !== "Included" && p.Parking?.number == null)
    missing.push(t("parking cost", "стоимость парковки"));
  const rent = p.Rent?.number;
  const parking = p.Garage?.select?.name === "Included" ? 0 : p.Parking?.number;
  const fees = p.Fees?.number;
  const action = nextAction(row, now - 7 * day, policy);
  return [
    label + " · " + (index + 1) + "/" + leads.length,
    view === "email"
      ? (lead.check === "Blocked" ? blocked : pending) +
        " · " +
        t("Availability unconfirmed", "Наличие не подтверждено")
      : "",
    "\n🏠 " +
      compact(p.Apartment?.title?.map((t) => t.plain_text).join("") ?? ""),
    "💶 " +
      t("Base rent", "Аренда") +
      " · " +
      (rent && rent > 0 ? "€" + rent : "?") +
      " · " +
      t("Bedrooms", "Спальни") +
      " · " +
      (p.Beds?.number ?? "?"),
    view === "email"
      ? t("Useful area", "Полезная площадь") +
        " · " +
        (p.Useful?.number ? p.Useful.number + " m²" : "?")
      : "",
    view === "email" && rent
      ? t("Monthly cost", "В месяц") +
        " · " +
        (fees == null || parking == null ? t("from ", "от ") : "") +
        "€" +
        (rent + (fees ?? 0) + (parking ?? 0))
      : "",
    "\n🗓 " +
      (Number.isFinite(end)
        ? (end < now ? t("Expired", "Срок истёк") : t("Expires", "Срок до")) +
          " · " +
          new Date(end).toISOString().slice(0, 19).replace("T", " ") +
          " UTC"
        : t("Check first seen date", "Проверьте дату первого появления")),
    missing.length
      ? "\n🔎 " + t("Check", "Уточнить") + "\n• " + missing.join(", ")
      : "",
    "\n👉 " + actions[action][ru ? 1 : 0],
    lead.bulk
      ? ""
      : t("Individual review only", "Только индивидуальная проверка"),
    "\nListing ID · " + (compact(listing) || "?"),
  ]
    .filter(Boolean)
    .join("\n");
}
