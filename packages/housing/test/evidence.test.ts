import { expect, test } from "vitest";
import { parseReview } from "../src/evidence.ts";
test("recognizes labelled travel, older inline estimates and bilingual risks", () => {
  for (const [text, office, beach] of [
    [
      "Дорога: офис авто ≈25–40 · ОТ ≈25–35\nДорога: пляж авто ≈10–20 · пешком ≈10–15",
      [25, 35],
      [10, 15],
    ],
    [
      "До офиса — авто ≈20–30 мин, ОТ ≈25–35 мин; до пляжа — авто ≈15–25 мин, ОТ ≈10–15 мин.",
      [20, 30],
      [10, 15],
    ],
    [
      "Travel: Office ~25–40 min by transit\nTravel: Beach ~15–20 min by car",
      [25, 40],
      [15, 20],
    ],
  ] as const)
    expect(parseReview(text, 0, "Blocked").estimates).toEqual({
      office,
      beach,
    });
  expect(
    parseReview("Office ~20-25 km; beach ~50-30 min", 0, "Done").estimates,
  ).toEqual({});
  expect(
    parseReview(
      "Конфликт: продажа, только компании, нет cédula, договор с НДС, тот же текст. No pets. Parking conflict.",
      0,
      "Manual",
    ).risks,
  ).toEqual([
    "sale",
    "company",
    "habitability",
    "pets",
    "contract",
    "duplicate",
    "parking",
    "conflict",
    "availability",
  ]);
  expect(parseReview("Public copy", 0, "Done").risks).toContain("availability");
});
test.each([
  "RS1:{",
  'RS1:{"r":{} }',
  'RS1:{"r":["unknown"]}',
  "RS2:{}",
  'RS1:{"o":[11,10],"r":[]}',
  'RS1:{"r":[]}\nRS1:{}',
  'RS1:{"b":[0,999],"r":[]}',
  'RS1:{"o":[1,2],"score":100,"r":[]}',
])("rejects malformed or ambiguous data %s", (marker) => {
  expect(parseReview("Office ~20–30 min\n" + marker, 0, "Done")).toMatchObject({
    body: "Office ~20–30 min",
    estimates: {},
    malformed: true,
    risks: ["conflict"],
  });
});
