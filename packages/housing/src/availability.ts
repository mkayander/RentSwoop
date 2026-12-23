export type Opening = {
  watch: string;
  home?: string;
  building: string;
  unit: string;
  provider: string;
  url: string;
  observed: number;
  proof: "primary";
  status: "available" | "unavailable";
  from?: string;
  beds?: number;
  rent?: number;
  fees?: number;
  parking?: number;
  pets?: "yes" | "no";
};
export function validOpening(o: Opening, now: number) {
  const route = URL.parse(o.url);
  return (
    !!route &&
    route.protocol === "https:" &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/.test(route.hostname) &&
    route.pathname !== "/" &&
    !route.username &&
    !route.password &&
    !route.port &&
    !route.search &&
    !route.hash &&
    route.href === o.url &&
    o.url.length <= 512 &&
    o.proof === "primary" &&
    ["available", "unavailable"].includes(o.status) &&
    typeof o.watch === "string" &&
    /^[\w-]{1,80}$/.test(o.watch) &&
    (o.home === undefined ||
      (typeof o.home === "string" && /^[a-f0-9]{32}$/.test(o.home))) &&
    typeof o.provider === "string" &&
    /^[\w.-]+:[\w.-]+$/.test(o.provider) &&
    [o.building, o.unit].every(
      (x) =>
        typeof x === "string" &&
        /^[\p{L}\p{N} ()-]{1,70}$/u.test(x) &&
        x.trim(),
    ) &&
    Number.isSafeInteger(o.observed) &&
    o.observed <= now &&
    now - o.observed <= 86400000 &&
    (o.from === undefined ||
      (typeof o.from === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(o.from) &&
        Number.isFinite(Date.parse(o.from)) &&
        new Date(o.from).toISOString().startsWith(o.from))) &&
    [o.rent, o.fees, o.parking].every(
      (n) =>
        n === undefined ||
        (typeof n === "number" &&
          n >= 0 &&
          n <= 100000 &&
          Number(n.toFixed(2)) === n),
    ) &&
    o.rent !== 0 &&
    (o.beds === undefined || (Number.isInteger(o.beds) && o.beds > 0)) &&
    [undefined, "yes", "no"].includes(o.pets)
  );
}
export function availabilityCard(o: Opening, ru: boolean, now: number) {
  const t = (en: string, other: string) => (ru ? other : en);
  const cost =
    o.rent === undefined
      ? "?"
      : "€" +
        Math.round((o.rent + (o.fees ?? 0) + (o.parking ?? 0)) * 100) / 100 +
        (o.fees === undefined || o.parking === undefined ? "+" : "");
  const move =
    o.from && o.from > new Date(now).toISOString().slice(0, 10)
      ? t("From ", "С ") + o.from
      : t("Available now", "Доступно сейчас");
  return [
    "🔔 " + move,
    o.building +
      " · " +
      o.unit +
      (o.home ? "" : t(" · unit unconfirmed", " · квартира не подтверждена")),
    t("Bedrooms ", "Спальни ") +
      (o.beds ?? "?") +
      " · " +
      cost +
      t("/mo", "/мес"),
    t("Fees ", "Сборы ") +
      (o.fees ?? "?") +
      t(" · Parking ", " · Парковка ") +
      (o.parking ?? "?"),
    t("Pets ", "Питомцы ") +
      (o.pets === "yes"
        ? t("yes", "да")
        : o.pets === "no"
          ? t("no", "нет")
          : "?"),
    t(
      "Check lease, total and unknowns (?)",
      "Уточните договор, итог и неизвестные условия (?)",
    ),
    new Date(o.observed).toISOString(),
    o.url,
  ].join("\n");
}
