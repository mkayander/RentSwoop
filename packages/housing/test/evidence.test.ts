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

test("accepts only explicit legacy parking facts and distinguishes a question from a ban", () => {
  expect(
    parseReview(
      "Факты: гараж включён, есть лифт. Допуск кошки подтвердить нельзя.",
      0,
      "Done",
    ),
  ).toMatchObject({ includedParking: true, risks: [] });
  expect(parseReview("Факты: гараж включён?", 0, "Done").includedParking).toBe(
    false,
  );
  expect(parseReview("Кошки запрещены", 0, "Done").risks).toContain("pets");
});
test.each([
  { fees: -10 },
  { fees: null },
  { parking: 1.123 },
  { rent: 0 },
  { available: "yes" },
  { resolved: ["invented"] },
  { extra: 1 },
])("refuses invalid original terms %j", (extra) => {
  expect(
    parseReview(
      "Facts: rent\nRS2:" +
        JSON.stringify({ r: [], original: { rent: 1000, ...extra } }),
      0,
      "Done",
    ).malformed,
  ).toBe(true);
});
test("copies and blocked sources cannot certify new facts", () => {
  const marker = '\nRS2:{"original":{"rent":1000,"available":true},"r":[]}';
  for (const review of [
    parseReview("Public copy" + marker, 0, "Done"),
    parseReview("Unknown" + marker, 0, "Blocked"),
  ]) {
    expect(review.malformed).toBe(true);
    expect(review.original).toBeUndefined();
  }
  expect(parseReview('Unknown\nRS2:{"r":[]}', 0, "Done").risks).toEqual([
    "availability",
    "lease_unknown",
  ]);
});

test("RS2 requires a summary and one marker ahead of any source lines", () => {
  const marker = 'RS2:{"r":[]}';
  for (const body of [
    marker,
    "Facts\nSource: url\n" + marker,
    "Facts\n" + marker + "\nSecond summary",
    "Facts\n" + marker + "\n" + marker,
    "Facts\n" + marker + '\nRS2 :{"r":[]}',
    'Facts\nRS2:{"o":[39,12],"r":[]}',
  ]) {
    const review = parseReview(body, 0, "Done");
    expect(review.format).toBe("malformed");
    expect(review.body).not.toContain("RS2");
  }
  expect(
    parseReview('Public copy\nRS2:{"r":["availability"]}', 0, "Blocked"),
  ).toMatchObject({
    format: "rs2",
    original: undefined,
    risks: ["availability", "lease_unknown"],
  });
});

test.each([
  ["Facts: Direct detail. Public copy inaccessible", "source"],
  ["Факты: оригинал найден. Публичная копия недоступна", "source"],
  ["Facts: rent", "terms"],
])("isolates rejected original claims for %s", (summary, rejection) => {
  const review = parseReview(
    summary +
      "\nRS2:" +
      JSON.stringify({
        o: [15, 30],
        b: [20, 35],
        r: ["pets"],
        original: {
          rent: 1150,
          fees: rejection === "source" ? 25 : -1,
          available: true,
          residential: true,
          parking: 0,
          resolved: ["contract"],
        },
      }),
    10,
    "Done",
  );
  expect(review).toMatchObject({
    rejection,
    malformed: true,
    format: "malformed",
    estimates: { office: [15, 30], beach: [20, 35] },
    original: undefined,
    risks: expect.arrayContaining([
      "pets",
      "availability",
      "lease_unknown",
      "conflict",
    ]),
  });
  expect(review.body).toBe(summary);
});

test("envelope and range errors never recover either trip, even with conflicting attribution", () => {
  for (const [marker, reason] of [
    ['RS2:{"r":[],"o":[10,20],"b":[30,10],"original":{"rent":1}}', "range"],
    ['RS2:{"r":["other"],"o":[10,20]}', "envelope"],
    [
      'RS2:{"r":[],"o":[10,20],"original":{"rent":1,"resolved":["other"]}}',
      "envelope",
    ],
    ['RS2:{"r":[],"o":[10,20]}\nRS2:{}', "envelope"],
    ['RS3:{"r":[],"o":[10,20]}', "envelope"],
    ['RS2:{"r":[],"o":[10,20]', "envelope"],
    ['RS2:{"r":[],"o":[10,20]}\nSource: url\nmore', "envelope"],
  ])
    expect(parseReview("Public copy\n" + marker, 123, "Done")).toMatchObject({
      rejection: reason,
      malformed: true,
      estimates: {},
      original: undefined,
    });
  expect(
    parseReview(
      'Matched primary. Secondary check inconclusive.\nRS2:{"o":[10,20],"r":[],"original":{"rent":1150}}',
      123,
      "Done",
    ),
  ).toMatchObject({
    format: "rs2",
    estimates: { office: [10, 20] },
    original: { rent: 1150 },
  });
});
