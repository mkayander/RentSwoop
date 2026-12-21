const outcomes = {
  Done: ["✅ Done", "✅ Готово"],
  Blocked: ["🔒 Source inaccessible", "🔒 Нет доступа к источнику"],
  Failed: ["⚠️ Failed", "⚠️ Ошибка"],
  Expired: ["⌛ Expired", "⌛ Срок истёк"],
  Manual: ["🔎 Manual review", "🔎 Нужна ручная проверка"],
};
export type ReviewState = keyof typeof outcomes;
export const isReviewState = (name: string) => Object.hasOwn(outcomes, name);

export function reviewSummary(
  counts: { terminal: ReviewState; n: number }[],
  email: boolean,
  ru: 0 | 1,
) {
  const heading = email
    ? ["📩 Email review complete", "📩 Разбор по письмам завершён"]
    : ["📋 Verification complete", "📋 Проверка завершена"];
  return [
    heading[ru],
    counts
      .map(({ terminal, n }) => outcomes[terminal][ru] + ": " + n)
      .join("\n"),
    ru
      ? "Откройте «Результаты» для подробностей."
      : "Open Results for details.",
  ].join("\n\n");
}

// Promote only a single advertised monthly price paired with a bedroom count.
// Do not turn a deposit, a range, or an uncertain amount into the headline.
function highlights(line: string, ru: 0 | 1) {
  const rent =
    /(?:от\s+|from\s+)?€\s*\d{1,3}(?:[ \u00a0\u202f,]\d{3}|\d{1,2})?(?:[.,]\d{2})?\s*\/\s*(?:мес\.?|month|mo\b)/i.exec(
      line,
    );
  const beds =
    /(?:^|[\s,·])(\d{1,2}\s+(?:спальня|спальни|спален|bedrooms?))(?=$|[\s,.·;])/i.exec(
      line,
    );
  if (
    !rent ||
    !beds ||
    /[?]|(?:^|\s)не (?:подтверж|указан)|неизвест|залог|депозит|сбор|комисси|fee|deposit|unconfirmed|unknown|not confirmed|not verified|up to|до\s*€|\d\s*[-–—]\s*\d|\d\s*(?:или|or)\s*\d/i.test(
      line,
    )
  )
    return "";
  const price = rent[0]
    .split("/")[0]
    .trim()
    .replace(/(?<=\d)\s+(?=\d)/gu, "\u00a0");
  return "💶 " + price + (ru ? " / мес." : " / month") + "   ·   🛏 " + beds[1];
}

function sections(note: string, ru: 0 | 1) {
  const titles = ru
    ? [
        "🏠 По объявлению",
        "🔎 Уточнить",
        "⏱ Время в пути · оценка",
        "👉 Что дальше",
      ]
    : [
        "🏠 Listing details",
        "🔎 To confirm",
        "⏱ Travel estimates",
        "👉 Next step",
      ];
  const buckets = titles.map(() => [] as string[]);
  let headline = "";
  const onePrice =
    note.split("€").length === 2 &&
    note.match(/\d+\s+(?:спальня|спальни|спален|bedrooms?)/gi)?.length === 1;
  let section = 0;
  const markers = [
    /^(?:Факты|Facts|Evidence)\s*:\s*/i,
    /^(?:Уточнить|To confirm|Unknowns)\s*:\s*/i,
    /^(?:Дорога|Travel)\s*:\s*/i,
    /^(?:Шаг|Рекомендация|Next step|Recommendation)\s*:\s*/i,
  ];
  for (const raw of note.split(/\n+|(?<=[.!?])\s+(?=[А-ЯЁA-Z])|;\s+/u)) {
    let line = raw.trim();
    if (!line) continue;
    const explicit = markers.findIndex((m) => m.test(line));
    if (explicit >= 0) {
      section = explicit;
      line = line.replace(markers[explicit], "") || line;
    } else if (
      /^(?:Грубая оценка|Маршруты|До офиса|Пляж —|Commute)/i.test(line)
    )
      section = 2;
    if (section === 0 && onePrice) {
      const summary = highlights(line, ru);
      if (summary) {
        headline = summary;
        // Collapse a redundant price/bedroom prefix only if no context is lost.
        line = line.replace(
          /^(?:Импортировано:\s*)?(?:цена\s+)?(?:от\s+|from\s+)?€[\d\s.,]+\/\s*(?:мес\.?|month|mo)\s*[,·]\s*\d+\s+(?:спальня|спальни|спален|bedrooms?)\s*(?:[,·]\s*|$)/i,
          "",
        );
      }
    }
    line = line
      .replace(
        /^Публичный снимок (?:объявления, полученный накануне,|накануне) подтверждал /i,
        "Снимок накануне: ",
      )
      .replace(
        /^Грубая оценка по району, не маршрут и не текущий трафик:\s*/i,
        "По району, без данных о пробках. ",
      );
    if (headline && line.startsWith("Снимок накануне: ")) {
      line = line.replace(
        /^(Снимок накануне: )€[\d\s.,]+\/мес\.?, ([^,]+), \d+ (?:спальня|спальни|спален) и /i,
        "$1$2 · ",
      );
    }
    for (const chunk of line.split(
      /,\s+(?=но текущая ссылка|поэтому |but the current link)|(?<=по району, без данных о пробках\.)\s+/iu,
    )) {
      const value = chunk.trim();
      if (!value) continue;
      const uncertain =
        section === 0 &&
        /неизвест|(?:^|\s)не (?:подтверж|указан|установ|удалось|ясно)|недоступ|уточнить|каталог|нет данных|unknown|unconfirmed|not (?:confirmed|specified|available)|unavailable|to be confirmed/i.test(
          value,
        );
      const bullet = !line.startsWith(chunk)
        ? value.replace(/^(?:но |поэтому |but )/i, "")
        : value;
      // Only split an explicit list of unknowns, never a qualified statement.
      if (
        (uncertain || section === 1) &&
        bullet.length > 75 &&
        / не подтверждены[.]?$/i.test(bullet)
      ) {
        const items = bullet.replace(/ не подтверждены[.]?$/i, "").split(", ");
        if (items.length >= 3) {
          for (let i = 0; i < items.length; i += 2)
            buckets[1].push("• " + items.slice(i, i + 2).join(", "));
          continue;
        }
      }
      buckets[uncertain ? 1 : section].push("• " + bullet);
    }
  }
  const detail = buckets
    .map((items, i) => (items.length ? [titles[i], ...items].join("\n") : ""))
    .filter(Boolean)
    .join("\n\n");
  return { detail, headline };
}
export function reviewDetail(
  position: number,
  total: number,
  state: ReviewState,
  listing: string,
  note: string,
  ru: 0 | 1,
) {
  const source = /^📩\s*По письму · наличие не подтверждено[.]?\s*/i;
  const email = source.test(note);
  const { detail, headline } = sections(
    note
      .replace(source, "")
      .replace(
        /^Ключи Request\/Batch\/Apartment корректны; Listing ID совпадает\.\s*/i,
        "",
      )
      .replace(/^ID и URL согласуются с исходной записью\.\s*/i, ""),
    ru,
  );
  const text = [
    headline,
    position + "/" + total + " · " + outcomes[state][ru],
    email ? "📩 По письму · наличие не подтверждено" : "",
    detail
      ? "\n" + detail
      : headline
        ? ""
        : "\n" + (ru ? "Результат недоступен." : "Result unavailable."),
    "\n" + listing.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200),
  ]
    .filter(Boolean)
    .join("\n");
  // Leave room for an ellipsis even for pathological, highly fragmented input.
  return text.length <= 4096
    ? text
    : text.slice(0, 4095).replace(/[\uD800-\uDBFF]$/, "") + "…";
}
