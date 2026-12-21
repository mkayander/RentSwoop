import { expect, test } from "vitest";
import { defaultPolicy, type Apartment } from "../src/index.ts";
import { rank, shortlist, rankingText } from "../src/ranking.ts";
const now = Date.parse("2026-03-10T12:00Z");
const n = (number: number | null) => ({ number });
const s = (name: string) => ({ select: { name } });
function flat(id: string, patch: Apartment["properties"] = {}): Apartment {
  return {
    id,
    url: "https://example.org/",
    properties: {
      Apartment: { title: [{ plain_text: "Sample " + id }] },
      "Listing ID": { rich_text: [{ plain_text: id }] },
      URL: { url: "https://example.org/" + id },
      "First seen": { date: { start: "2026-03-10" } },
      Stage: s("Review"),
      Check: s("Verified"),
      Rent: n(1150),
      Fees: n(40),
      Garage: s("Included"),
      Beds: n(3),
      Useful: n(80),
      Pets: s("Allowed"),
      "Office transit": n(20),
      "Beach transit": n(12),
      ...patch,
    },
  };
}
test("ranking is independent of the external score and separates evidence from price", () => {
  const rows = [
    flat("a", { Score: n(0) }),
    flat("b", { Fees: n(null), Garage: s("Unknown"), Check: s("Pending") }),
    flat("c", {
      Beds: n(null),
      Useful: n(null),
      Pets: s("Ask"),
      "Beach transit": n(null),
      "Office transit": n(null),
      Check: s("Blocked"),
    }),
  ];
  const [a, b, c] = shortlist(
    rank(rows, { ...defaultPolicy, requirePets: true }, now),
  );
  expect(a).toMatchObject({
    confidence: "high",
    action: "contact",
    cost: 1190,
    partial: false,
  });
  expect(b).toMatchObject({
    confidence: "medium",
    action: "verify",
    cost: 1150,
    partial: true,
  });
  expect(c.gaps).toEqual([
    "pets",
    "beds",
    "area",
    "office",
    "beach",
    "verification",
  ]);
  expect(c.confidence).toBe("low");
  for (const language of ["en", "ru"] as const) {
    expect(rankingText([a, b, c], "compare", 0, language)).toContain("#3");
    expect(rankingText([a, b, c], "recommend", 0, language)).toContain("1190");
    for (const i of [0, 1, 2])
      expect(rankingText([a, b, c], "pick", i, language)).toContain("/100");
  }
});
test("hard conflicts, unsafe identities, bad dates and duplicates never win", () => {
  const rows = [
    flat("a", { Pets: s("No") }),
    flat("b", { Rent: n(1800) }),
    flat("c", { Garage: s("Conflict") }),
    flat("d", { Beds: n(1) }),
    flat("e"),
    flat("e"),
    flat("f", { Check: s("Rejected") }),
    flat("g", { Fees: n(-1) }),
    flat("h", { "First seen": { date: { start: "2026-03-11" } } }),
    flat("i", { "First seen": { date: { start: "2026-03-01" } } }),
    flat("j", { "Office transit": n(51) }),
    flat("k", { URL: { url: "https://u:p@example.org" } }),
    flat("l", { Rent: n(null) }),
    flat("m", { "First seen": { date: null } }),
  ];
  expect(
    shortlist(rank(rows, { ...defaultPolicy, requirePets: true }, now)),
  ).toEqual([]);
});
test("deterministic ties, inclusive budgets and disabled commutes", () => {
  const policy = {
    ...defaultPolicy,
    budget: 1190,
    officeMinutes: null,
    beachMinutes: null,
  };
  const a = flat("a", { "Office transit": n(null), "Beach transit": n(null) });
  const result = rank([flat("z"), a], policy, now);
  expect(result[0].id).toBe("a");
  expect(result[0].gaps).toEqual([]);
  expect(result[0].points.access).toBe(0);
  expect(rank([a], { ...policy, budget: 1189 }, now)[0].action).toBe("exclude");
});
test("learns bounded adjustments from contrasting owner votes including older active listings", () => {
  const rows = [
    flat("a", { Vote: n(5) }),
    flat("b", { Vote: n(4), "First seen": { date: { start: "2026-02-01" } } }),
    flat("c", {
      Vote: n(1),
      Useful: n(25),
      "Office transit": n(50),
      Rent: n(1700),
    }),
    flat("d", {
      Vote: n(2),
      Useful: n(20),
      Rent: n(1700),
      "Office transit": n(50),
    }),
    flat("e", { Vote: n(6) }),
  ];
  const result = rank(rows, defaultPolicy, now, "Vote");
  expect(result.find((x) => x.id === "e")!.learned).toBeGreaterThan(0);
  expect(result.every((x) => Math.abs(x.learned) <= 4 && x.score <= 100)).toBe(
    true,
  );
  expect(shortlist(result).map((x) => x.id)).toEqual(["a", "e"]);
  expect(
    rank(rows.slice(1), defaultPolicy, now, "Vote").every(
      (x) => x.learned === 0,
    ),
  ).toBe(true);
});
