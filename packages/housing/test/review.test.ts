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
      "🏠 Что известно",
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
