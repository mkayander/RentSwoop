import { expect, test } from "vitest";
import { defaultPolicy as policy, type Apartment } from "../src/index.ts";
import type { Review } from "../src/evidence.ts";
import { rank } from "../src/ranking.ts";
import {
  compareScenario,
  renderScenario,
  scenarioOptions,
} from "../src/scenario.ts";

const now = Date.parse("2026-03-10T12:00Z");
const n = (number: number | null) => ({ number });
function home(id: string, patch: Apartment["properties"] = {}): Apartment {
  return {
    id,
    url: "https://example.test",
    properties: {
      Apartment: { title: [{ plain_text: "Same title" }] },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + id }] },
      URL: { url: "https://example.test/" + id },
      "First seen": { date: { start: "2026-03-10" } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: n(1800),
      Fees: n(0),
      Garage: { select: { name: "Included" } },
      Beds: n(3),
      Useful: n(80),
      "Beach transit": n(30),
      "Office transit": n(50),
      ...patch,
    },
  };
}
const review: Review = {
  body: "",
  at: now,
  risks: [],
  estimates: { office: [45, 60] },
  malformed: false,
};

test("a single minute changes pursuit in place using the high end, with measured routes preferred", () => {
  const rows = [
    home("a", { "Office transit": n(null), Fees: n(null) }),
    home("b"),
  ];
  const reviews = new Map([
    ["a", review],
    ["b", review],
  ]);
  const before = { ...policy, officeMinutes: 59 },
    after = { ...policy, officeMinutes: 60 };
  const result = compareScenario(rows, before, after, now, "Rating", reviews);
  expect(result.summary).toMatchObject({ gained: 1, lost: 0, visitGained: 0 });
  expect(result.details).toMatchObject({ entered: [], left: [] });
  expect(result.details.changes.find((x) => x.gained)).toMatchObject({
    id: "demo:a",
    from: "verify",
    to: "pursue",
    lowerBound: true,
    required: [
      { key: "officeMinutes", minimum: 60, delta: 1, estimated: true },
    ],
    blockers: expect.arrayContaining(["fees", "availability"]),
  });
  expect(renderScenario(result, "en")).toContain("60 min est.");
  expect(renderScenario(result, "ru")).toContain("итог неизвестен");
  const reverse = compareScenario(rows, after, before, now, "Rating", reviews);
  expect(reverse.summary).toMatchObject({ gained: 0, lost: 1, benefit: false });
  expect(reverse.details.left).toEqual([]);
  expect(renderScenario(reverse, "en")).toContain("No new homes");
  expect(
    compareScenario(rows, before, after, now + 8 * 86400000, "Rating", reviews)
      .summary.benefit,
  ).toBe(false);
});

test("show multiple binding limits, including a lower bound, without lifting a conflict", () => {
  const rows = [
    home("c", { Rent: n(1850.25), Fees: n(null), "Office transit": n(55) }),
  ];
  const budgetOnly = { ...policy, budget: 1850.25 };
  const partial = compareScenario(rows, policy, budgetOnly, now);
  expect(partial.summary.benefit).toBe(false);
  expect(partial.details.changes[0]).toMatchObject({
    multipleLimits: true,
    required: [
      { key: "budget", minimum: 1850.25, lowerBound: true, delta: 50.25 },
      { key: "officeMinutes", minimum: 55, estimated: false },
    ],
    remaining: [{ key: "officeMinutes" }],
  });
  const both = { ...budgetOnly, officeMinutes: 55 };
  expect(compareScenario(rows, policy, both, now).summary.gained).toBe(1);
  for (const blocked of [
    { ...review, risks: ["company"] },
    { ...review, malformed: true },
  ]) {
    const held = compareScenario(
      rows,
      policy,
      both,
      now,
      "Rating",
      new Map([["c", blocked]]),
    );
    expect(held.summary).toMatchObject({ gained: 0, benefit: false });
    expect(held.details.changes[0].to).toBe("verify");
  }
});

test("find the exact minimum budget including Fit and keep the visit gate", () => {
  const rows = [home("d")];
  const proposal = { ...policy, budget: 2000 };
  expect(compareScenario(rows, policy, proposal, now).summary).toMatchObject({
    benefit: false,
    fitOnly: 1,
  });
  const reviews = new Map([
    [
      "d",
      {
        ...review,
        original: { rent: 1800, available: true, residential: true },
      },
    ],
  ]);
  const result = compareScenario(
    rows,
    policy,
    proposal,
    now,
    "Rating",
    reviews,
  );
  expect(result.summary).toMatchObject({ gained: 0, visitGained: 1 });
  const minimum = result.details.changes[0].visitMinimum!.minimum;
  const action = (budget: number) =>
    rank(rows, { ...policy, budget }, now, "Rating", reviews)[0].action;
  expect(action(minimum)).toBe("contact");
  expect(action(minimum - 0.01)).toBe("verify");
  expect(
    compareScenario(rows, proposal, policy, now, "Rating", reviews).summary
      .visitLost,
  ).toBe(1);
});

test("bounded previews never enable disabled trips or train on newly eligible ratings", () => {
  const before = { ...policy, beachMinutes: null };
  const options = scenarioOptions(before);
  expect(options.map((o) => o.label)).toEqual([
    "Budget €2000",
    "Office 60 min",
  ]);
  expect(
    scenarioOptions({ ...before, officeMinutes: 355, budget: 99999 }),
  ).toEqual([]);
  const rows = [
    home("a", { Rating: n(4), Rent: n(1000) }),
    home("b", { Rating: n(5), Rent: n(900) }),
    home("c", { Rating: n(2) }),
    home("d", { Rating: n(1), Rent: n(1999) }),
  ];
  const copy = structuredClone(rows);
  const result = compareScenario(rows, before, options[0].policy, now);
  expect(result.ranked.every((x) => x.learned === 0)).toBe(true);
  expect(rank(rows, options[0].policy, now).some((x) => x.learned !== 0)).toBe(
    true,
  );
  expect(rows).toEqual(copy);
  expect(
    compareScenario(
      [...rows, rows[0]],
      before,
      options[0].policy,
      now,
    ).details.changes.some((x) => x.id === "demo:a"),
  ).toBe(false);
});
