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

// The queue also contains free-form paragraphs written before section labels.
function sections(note: string, ru: 0 | 1) {
  const groups = [
    {
      title: ["🏠 Evidence", "🏠 Что известно"],
      match: /^(?:Факты|Facts|Evidence)\s*:\s*/i,
    },
    {
      title: ["🔎 To confirm", "🔎 Уточнить"],
      match:
        /^(?:(?:Уточнить|To confirm|Unknowns)\s*:\s*|(?=Оригинальная публичная|Текущая ссылка|Не подтвержден|[^.!?]{1,100} не подтвержден|The original page))/i,
    },
    {
      title: ["⏱ Travel estimates", "⏱ Время в пути · оценка"],
      match:
        /^(?:(?:Дорога|Travel)\s*:\s*|(?=Грубая оценка|Маршруты|До офиса|Пляж —|Commute))/i,
    },
    {
      title: ["👉 Next step", "👉 Что дальше"],
      match: /^(?:Шаг|Рекомендация|Next step|Recommendation)\s*:\s*/i,
    },
  ];
  const parts: string[] = [];
  let last = -1;
  for (const line of note.split(
    /\n+|(?<=[.!?])\s+(?=[А-ЯЁA-Z])|;\s+(?=до пляжа|to the beach)/u,
  )) {
    const value = line.trim();
    if (!value) continue;
    const index = groups.findIndex((g) => g.match.test(value));
    const group = index < 0 ? Math.max(last, 0) : index;
    const body = value.replace(groups[group].match, "") || value;
    if (group !== last) parts.push(groups[group].title[ru]);
    parts.push("• " + body);
    last = group;
  }
  return parts.join("\n").replace(/\n(?=[^•])/gu, "\n\n");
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
  const detail = sections(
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
    position + "/" + total + " · " + outcomes[state][ru],
    email ? "📩 По письму · наличие не подтверждено" : "",
    "\n" + (detail || (ru ? "Результат недоступен." : "Result unavailable.")),
    "\n" + listing.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200),
  ]
    .filter(Boolean)
    .join("\n");
  // Leave room for an ellipsis even for pathological, highly fragmented input.
  return text.length <= 4096
    ? text
    : text.slice(0, 4095).replace(/[\uD800-\uDBFF]$/, "") + "…";
}
