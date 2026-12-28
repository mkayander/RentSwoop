import { test, expect } from "vitest";
import { daily } from "../src/daily.ts";
import { parseReview } from "../src/evidence.ts";
import { rank, decisionAction, cardLabels } from "../src/ranking.ts";
import { defaultPolicy, type Apartment } from "../src/index.ts";

const now = Date.parse("2026-03-10T12:00Z");
const day = 86_400_000;
const home = (
  id: string,
  age = 0,
  patch: Apartment["properties"] = {},
): Apartment => ({
  id,
  url: "https://example.test/" + id,
  properties: {
    Apartment: { title: [{ plain_text: "Place " + id }] },
    URL: { url: "https://example.test/" + id },
    "Listing ID": { rich_text: [{ plain_text: id }] },
    Stage: { select: { name: "New" } },
    "First seen": { date: { start: new Date(now - age * day).toISOString() } },
    Check: { select: { name: "Verified" } },
    Rent: { number: 800 },
    Fees: { number: 0 },
    Garage: { select: { name: "Included" } },
    Beds: { number: 3 },
    Useful: { number: 80 },
    "Office transit": { number: 15 },
    "Beach transit": { number: 10 },
    ...patch,
  },
});

test.each(["en", "ru"] as const)(
  "daily priorities preserve rank, group overlapping events once, and separate excluded risk alerts in %s",
  (language) => {
    const policy = { ...defaultPolicy, language };
    const rows = [
      home("A"),
      home("B", 6),
      home("C", 1),
      home("D", 6.5),
      home("E", 0),
      home("F", 2),
      home("G", 8),
    ];
    const reviews = new Map([
      [
        "A",
        parseReview(
          'Primary detail\nRS2:{"r":[],"original":{"rent":800,"available":true,"residential":true}}',
          now,
          "Done",
        ),
      ],
      ["D", parseReview("Company only", now - day, "Done")],
      ["E", parseReview("Safety warning: payment before viewing", now, "Done")],
      ["F", parseReview("For sale", now - day - 1, "Done")],
    ]);
    const ranked = rank(rows, policy, now, "Rating", reviews);
    const result = daily(ranked, policy, now);
    expect(result.strongest).toEqual(["A", "C", "B"]);
    expect(result.priorities.map((x) => x.tier)).toEqual([
      "visit",
      "pursue",
      "pursue",
    ]);
    expect(result.priorities[0].ahead).toBeTruthy();
    expect(result.priorities[1].ahead).toBeTruthy();
    expect(result.next).toBe("arrange_visit");
    expect(result.recent).toEqual(["A", "C"]);
    expect(result.urgent).toEqual(["D", "B"]);
    expect(result.newRisks.map((x) => x.id)).toEqual(["E", "D"]);
    for (const name of "ABCDE")
      expect(result.text.split("Place " + name)).toHaveLength(2);
    expect(result.text).not.toMatch(/Place [FG]|undefined|NaN/);
    expect(result.text).toContain(
      language === "ru" ? "не связываться" : "do not contact",
    );
    expect(result.text).toContain(
      language === "ru" ? "Выйдет из подборки" : "Leaves 7-day shortlist",
    );
    expect(result.text.length).toBeLessThan(4096);
  },
);

test("offer the next actionable check when no visits qualify", () => {
  const policy = { ...defaultPolicy, officeMinutes: null, beachMinutes: null };
  const item = rank(
    [home("A", 0, { Check: { select: { name: "Blocked" } } })],
    policy,
    now,
  )[0];
  const result = daily([item], policy, now, "unavailable");
  expect(result.next).toBe("check_alternative");
  expect(result.text).not.toMatch(/Office|Beach|Arrange/);
  expect(result.text).toContain("independent source");
  expect(result.text).toContain("None worth pursuing");
  expect(daily([], policy, now).next).toBe("expand_search");
  const cards = cardLabels("en");
  expect(cards.next({ ...item, action: "pass" })).toBe("Skip");
  expect(cards.next({ ...item, blockers: ["safety"] })).toBe("Do not contact");
  expect(
    decisionAction({
      ...item,
      check: "Verified",
      available: true,
      residential: true,
      gaps: [],
    }),
  ).toBe("compare_tradeoffs");
});

test.each(["en", "ru"] as const)(
  "a fresh home loses visit readiness after a day and hidden homes keep safety warnings in %s",
  (language) => {
    const policy = { ...defaultPolicy, language };
    const listings = [home("A")];
    const review = parseReview(
      'Primary detail\nRS2:{"r":[],"original":{"rent":800,"available":true,"residential":true}}',
      now,
      "Done",
    );
    const rows = (time: number) =>
      rank(listings, policy, time, "Rating", new Map([["A", review]]));
    const fresh = daily(rows(now), policy, now);
    expect(fresh.text.split("\n")[1]).toBe(
      language === "en"
        ? "👉 #1 · Arrange a visit"
        : "👉 #1 · Договориться о просмотре",
    );
    expect(fresh.strongest).toEqual(["A"]);
    const expired = now + day + 1;
    const stale = daily(rows(expired), policy, expired);
    expect(stale.next).not.toBe("arrange_visit");
    expect(stale.text).toContain(
      language === "en" ? "Terms stale" : "Условия устарели",
    );
    const conflict = rank(
      listings,
      policy,
      now,
      "Rating",
      new Map([["A", parseReview("Company only", now, "Done")]]),
    );
    const masked = daily(conflict, policy, now, "ok", new Set(conflict));
    expect(masked.strongest).toEqual([]);
    expect(masked.text).toContain("⚠️");
    expect(masked.newRisks).toEqual(daily(conflict, policy, now).newRisks);
  },
);
