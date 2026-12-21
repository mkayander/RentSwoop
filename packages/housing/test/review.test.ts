import { test, expect } from "vitest";
import { reviewDetail, reviewSummary } from "../src/review.ts";

test("legacy prose becomes readable without losing uncertainty or decimals", () => {
  const text = reviewDetail(
    1,
    3,
    "Blocked",
    "example:4",
    "📩 По письму · наличие не подтверждено. ID и URL согласуются с исходной записью. Цена €1 350. Текущая ссылка недоступна. Грубая оценка по району: до офиса 30 мин; до пляжа 12 мин. Рекомендация: уточнить сборы.",
    1,
  );
  expect(text).toBe(
    [
      "1/3 · 🔒 Нет доступа к источнику",
      "📩 По письму · наличие не подтверждено",
      "",
      "🏠 По объявлению",
      "• Цена €1 350.",
      "",
      "🔎 Уточнить",
      "• Текущая ссылка недоступна.",
      "",
      "⏱ Время в пути · оценка",
      "• Грубая оценка по району: до офиса 30 мин",
      "• до пляжа 12 мин.",
      "",
      "👉 Что дальше",
      "• уточнить сборы.",
      "",
      "example:4",
    ].join("\n"),
  );
});
test("structured notes keep the original numbers and literal markup", () => {
  const text = reviewDetail(
    2,
    2,
    "Done",
    "demo",
    "Facts: €1,300.50 <b> & _\nTo confirm: Parking\nTravel: Office 20 min\nTravel: Beach 15 min\nNext step: Ask for details",
    0,
  );
  expect(text).toContain("• €1,300.50 <b> & _");
  expect(text).toContain("⏱ Travel estimates\n• Office 20 min\n• Beach 15 min");
  expect(text).toContain("👉 Next step\n• Ask for details");
  expect(
    reviewDetail(1, 1, "Manual", "demo", "a\n".repeat(1000) + "xyz", 0).length,
  ).toBeLessThanOrEqual(4096);
  expect(
    reviewDetail(1, 1, "Manual", "demo", "a\n".repeat(1500), 0),
  ).toHaveLength(4096);
  expect(reviewDetail(1, 1, "Expired", "demo", "", 0)).toContain(
    "Result unavailable",
  );
  expect(reviewSummary([{ terminal: "Blocked", n: 2 }], true, 1)).toContain(
    "Нет доступа к источнику: 2",
  );
});

test("headline keeps advertised minimum and separates unknowns from source facts", () => {
  const text = reviewDetail(
    1,
    2,
    "Blocked",
    "demo",
    "📩 По письму · наличие не подтверждено. Импортировано: цена от €1 350/мес., 2 спальни, 60 м²; тип площади не указан. Сборы неизвестны. Договор на год. Дорога: офис 20 мин. Шаг: проверить условия.",
    1,
  );
  expect(text.startsWith("💶 от €1 350 / мес.   ·   🛏 2 спальни")).toBe(true);
  expect(text).toContain(
    "🏠 По объявлению\n• 60 м²\n• Договор на год.\n\n🔎 Уточнить\n• тип площади не указан.\n• Сборы неизвестны.",
  );
  expect(text).toContain("наличие не подтверждено");
  expect(
    reviewDetail(
      1,
      1,
      "Done",
      "demo",
      "Снимок накануне подтверждал €1 500/мес., 3 спальни и 60 м².",
      1,
    ),
  ).toMatch(/^💶 €1 500/);
});
test("avoid ambiguous headline values, preserve both offers and literal evidence", () => {
  for (const line of [
    "Deposit €900/month · 2 bedrooms",
    "€900/month · 2 bedrooms; €800/month · 1 bedroom",
    "€900/month · 1–2 bedrooms",
    "To confirm: €900/month · 2 bedrooms",
    "€900/month · 2 bedrooms unknown",
  ]) {
    const text = reviewDetail(1, 1, "Manual", "demo", line, 0);
    expect(text).not.toContain("💶");
    expect(text).toContain("€900");
  }
  expect(
    reviewDetail(
      1,
      1,
      "Done",
      "demo",
      "Facts: €1,300/month · 2 bedrooms\nTo confirm: Parking",
      0,
    ),
  ).toMatch(/^💶 €1,300 \/ month   ·   🛏 2 bedrooms/);
});

test("separates long lists of missing items and keeps snapshot attribution", () => {
  const text = reviewDetail(
    1,
    1,
    "Blocked",
    "demo",
    "Публичный снимок накануне подтверждал €1 350/мес., аренду на год, 2 спальни и 60 м². Наличие, условия договора, полезная площадь, парковка и коммунальные расходы не подтверждены.",
    1,
  );
  expect(text).toContain("• Снимок накануне: аренду на год · 60 м²");
  expect(text).toContain(
    "🔎 Уточнить\n• Наличие, условия договора\n• полезная площадь, парковка и коммунальные расходы",
  );
});
