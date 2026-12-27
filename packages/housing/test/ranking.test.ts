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
    confidence: "medium",
    action: "verify",
    pursue: true,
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

test("estimates are provisional, respect known modes and never mutate a listing", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const review = parseReview(
    'Facts: Fictional\nRS1:{"o":[10,25],"b":[10,20],"r":[]}',
    now,
    "Done",
  );
  const a = flat("a", {
    "Office transit": n(null),
    "Beach transit": n(null),
    Fees: n(null),
  });
  const before = structuredClone(a);
  const item = rank(
    [a],
    defaultPolicy,
    now,
    "Rating",
    new Map([["a", review]]),
  )[0];
  expect(item).toMatchObject({
    office: 25,
    beach: 20,
    partial: true,
    action: "verify",
    points: { access: 0, office: 15 },
  });
  expect(item.score).toBeGreaterThan(rank([a], defaultPolicy, now)[0].score);
  expect(a).toEqual(before);
  const explicit = rank(
    [flat("a")],
    defaultPolicy,
    now,
    "Rating",
    new Map([["a", review]]),
  )[0];
  expect(explicit).toMatchObject({
    estimates: {},
    office: 20,
    beach: 12,
    action: "verify",
    pursue: true,
  });
  const restrictive = rank(
    [a],
    { ...defaultPolicy, officeMinutes: 20, beachMinutes: 15 },
    now,
    "Rating",
    new Map([["a", review]]),
  )[0];
  expect(restrictive.risks).toEqual(["office_limit", "beach_limit"]);
  for (const language of ["en", "ru"] as const) {
    const text = rankingText([item], "pick", 0, language);
    expect(text).toContain("≈ 10–25");
    expect(text).not.toContain("RS1");
    expect(text).not.toMatch(/Fit points|Баллы/);
    expect(rankingText([item], "why", 0, language)).toMatch(/Fit points|Баллы/);
  }
});
test("material risks block outreach even on a high scoring complete listing", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  for (const risk of [
    "sale",
    "company",
    "habitability",
    "pets",
    "contract",
    "duplicate",
    "parking",
    "availability",
  ]) {
    const review = parseReview(
      "RS1:" + JSON.stringify({ r: [risk] }),
      now,
      "Done",
    );
    const result = rank(
      [flat("a")],
      defaultPolicy,
      now,
      "Rating",
      new Map([["a", review]]),
    )[0];
    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(result.action).toBe("verify");
  }
});

test("original fees and parking complete a lower bound only when fresh and consistent", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const {
    questions,
    followUps,
    draftQuestions,
    feedbackProgress,
    followUpList,
  } = await import("../src/ranking.ts");
  const home = flat("a", { Fees: n(null), Garage: s("Unknown") });
  const before = structuredClone(home);
  const apply = (original: object, at = now, row = home) =>
    rank(
      [row],
      defaultPolicy,
      now,
      "Rating",
      new Map([
        [
          "a",
          parseReview(
            "Facts: confirmed\nRS2:" +
              JSON.stringify({ r: [], original: { rent: 1150, ...original } }),
            at,
            "Done",
          ),
        ],
      ]),
    )[0];
  const complete = {
    parking: 0,
    fees: 30.5,
    available: true,
    residential: true,
  };
  const all = apply(complete);
  expect(all).toMatchObject({
    partial: false,
    cost: 1180.5,
    action: "contact",
    monthly: { fromReview: ["fees", "parking"], remaining: 619.5 },
  });
  expect(home).toEqual(before);
  expect(followUps([all])).toEqual([]);
  expect(feedbackProgress([all])).toEqual({
    liked: 0,
    disliked: 0,
    ready: false,
  });
  const pending = apply({ parking: 0 });
  expect(questions(pending)).toEqual(["availability", "lease_unknown", "fees"]);
  expect(pending.monthly.fees).toBeNull();
  expect(draftQuestions(pending).join(" ")).not.toContain("plaza");
  const restricted = apply({ residential: false, fees: 80 });
  expect(restricted.risks).toContain("contract");
  expect(restricted.action).toBe("verify");
  expect(apply({ available: false }).blockers).toContain("unavailable");
  expect(apply({ fees: 651 }).blockers).toContain("over_budget");
  expect(apply(complete, now - 86400001)).toMatchObject({
    cost: 1150,
    partial: true,
    available: false,
    action: "verify",
  });
  expect(apply({ ...complete, rent: 1400 })).toMatchObject({
    cost: 1150,
    partial: true,
    conflict: true,
  });
  const different = apply({ fees: 60, parking: 10 }, now, flat("a"));
  expect(different.cost).toBe(1190);
  expect(different.risks).toEqual([
    "availability",
    "lease_unknown",
    "parking",
    "fee_conflict",
  ]);
  for (const lang of ["en", "ru"] as const) {
    expect(followUpList([pending], 0, lang)).toContain("Sample a");
    expect(rankingText([pending], "check", 0, lang)).toContain("€650");
    expect(rankingText([pending], "check", 0, lang)).toContain(
      "¿Sigue disponible",
    );
    expect(rankingText([all], "why", 0, lang)).toContain("€30.5");
  }
});

test("only explicit fresh original evidence can resolve historical risks", async () => {
  const { parseReview, inheritRisks } = await import("../src/evidence.ts");
  const previous = parseReview("Company only", now - 1000, "Manual");
  const current = (data: object, at = now) =>
    inheritRisks(
      parseReview(
        "Facts: current terms\nRS2:" +
          JSON.stringify({
            r: [],
            original: {
              rent: 1150,
              available: true,
              residential: true,
              ...data,
            },
          }),
        at,
        "Done",
      ),
      previous,
    );
  const select = (review: typeof previous) =>
    rank(
      [flat("a")],
      defaultPolicy,
      now,
      "Rating",
      new Map([["a", review]]),
    )[0];
  expect(select(current({})).risks).toContain("company");
  expect(select(current({ resolved: ["company"] })).action).toBe("contact");
  expect(select(current({ resolved: ["company"] }, now + 1000)).action).toBe(
    "verify",
  );
  expect(
    select(current({ resolved: ["company"], rent: 1100 })).risks,
  ).toContain("company");
});

// Copyable example in docs/product/verification.md.
test("RS2 reviewer handoff keeps the garage included once and fees unknown", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const fixture = [
    "Facts: 2026-01-02 · €1,150/month · 2 bedrooms · garage included",
    "Travel: Office ~15–30 min by car, area estimate",
    "Next step: Confirm fees, lease and availability.",
    'RS2:{"o":[15,30],"r":["availability"],"original":{"rent":1150,"parking":0}}',
    "Source: https://www.alquio.es/es/properties/1234",
  ].join("\n");
  const review = parseReview(fixture, now, "Done");
  expect(review).toMatchObject({
    format: "rs2",
    estimates: { office: [15, 30] },
  });
  expect(review.body).not.toContain("RS2");
  const row = flat("a", { Fees: n(null), Garage: s("Unknown") });
  expect(
    rank([row], defaultPolicy, now, "Rating", new Map([["a", review]]))[0],
  ).toMatchObject({
    cost: 1150,
    partial: true,
    available: false,
    monthly: { parking: 0, fees: null, fromReview: ["parking"] },
  });
});

test("a provider safety warning without rent excludes outreach and suppresses drafts", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const { draftQuestions } = await import("../src/ranking.ts");
  const review = parseReview(
    'Safety warning: Suspicious listing. Do not contact.\nRS2:{"r":["availability","conflict"]}',
    now,
    "Manual",
  );
  const [x] = rank(
    [flat("a")],
    defaultPolicy,
    now,
    "Rating",
    new Map([["a", review]]),
  );
  expect(x.action).toBe("exclude");
  expect(x.blockers[0]).toBe("safety");
  expect(draftQuestions(x)).toEqual([]);
});

test("estimates cover enabled trips for pursuit and keep regular matching independent", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const { alertFor } = await import("../src/index.ts");
  const row = flat("home", {
    "Office transit": n(null),
    "Beach transit": n(null),
    Rent: n(700),
  });
  const review = (
    at = now,
    original: object = { rent: 700, available: true, residential: true },
    r: string[] = [],
  ) =>
    parseReview(
      "Primary listing\nRS2:" +
        JSON.stringify({ o: [5, 10], b: [5, 10], r, original }),
      at,
      "Done",
    );
  const evaluate = (e = review(), policy = defaultPolicy) =>
    rank([row], policy, now, "Rating", new Map([[row.id, e]]))[0];
  const pick = evaluate();
  expect(pick).toMatchObject({
    pursue: true,
    estimated: true,
    gaps: [],
    confidence: "medium",
    action: "contact",
    points: { access: 0 },
  });
  expect(alertFor(row, now - 86400000, defaultPolicy)).toBeFalsy();
  expect(evaluate(review(now, { rent: 700 }))).toMatchObject({
    action: "verify",
    pursue: true,
  });
  expect(evaluate(review(now - 86400001))).toMatchObject({
    action: "verify",
    pursue: true,
    available: false,
  });
  for (const at of [now - 7 * 86400000 - 1, now + 1])
    expect(evaluate(review(at))).toMatchObject({
      pursue: false,
      estimated: false,
      gaps: ["office", "beach"],
    });
  expect(
    evaluate(review(), { ...defaultPolicy, officeMinutes: 9 }),
  ).toMatchObject({ pursue: false, conflict: true });
  expect(
    evaluate(review(), { ...defaultPolicy, officeMinutes: 10 }),
  ).toMatchObject({ pursue: true });
  expect(evaluate(review(now, undefined, ["duplicate"]))).toMatchObject({
    pursue: false,
    action: "verify",
  });
  expect(evaluate({ ...review(), malformed: true })).toMatchObject({
    pursue: false,
    estimated: false,
  });
});

test("prioritize usable estimated trips over unknown ones and separate source blocks", async () => {
  const { parseReview } = await import("../src/evidence.ts");
  const sparse = { "Office transit": n(null), "Beach transit": n(null) };
  const rows = [
    flat("held", { Check: s("Blocked") }),
    flat("unknown", sparse),
    flat("estimated", {
      ...sparse,
      Check: s("Pending"),
      Rent: n(1600),
      Useful: n(null),
      Fees: n(null),
    }),
  ];
  const review = parseReview(
    'Public copy\nRS2:{"o":[40,50],"b":[20,30],"r":["availability"]}',
    now,
    "Done",
  );
  const picks = shortlist(
    rank(rows, defaultPolicy, now, "Rating", new Map([["estimated", review]])),
  );
  expect(picks.map((x) => x.id)).toEqual(["estimated", "unknown", "held"]);
  expect(picks[0]).toMatchObject({
    pursue: true,
    action: "verify",
    partial: true,
    available: false,
  });
  expect(picks[2].pursue).toBe(false);
  for (const lang of ["en", "ru"] as const) {
    const text = rankingText(picks, "recommend", 0, lang);
    expect(text).toContain(
      lang === "en" ? "Worth pursuing" : "Стоит рассмотреть",
    );
    expect(text).toContain("≈ 40–50");
    expect(text).not.toContain("RS2:");
    expect(rankingText(picks, "compare", 0, lang)).toContain(
      lang === "en" ? "Source blocked" : "Источник недоступен",
    );
  }
});

test("every trip policy requires fresh primary terms to suggest a visit", async () => {
  const { parseReview, inheritRisks } = await import("../src/evidence.ts");
  const { decisionAction, questions } = await import("../src/ranking.ts");
  const full = { rent: 700, available: true, residential: true };
  const source = (original: object, at = now, body = "Primary detail") =>
    parseReview(
      body +
        "\nRS2:" +
        JSON.stringify({ r: [], original, o: [5, 10], b: [5, 10] }),
      at,
      "Done",
    );
  for (const trips of ["stored", "estimated", "disabled"]) {
    const policy =
      trips === "disabled"
        ? { ...defaultPolicy, officeMinutes: null, beachMinutes: null }
        : defaultPolicy;
    const row = flat("home", {
      Rent: n(700),
      Score: n(100),
      Rating: n(5),
      ...(trips !== "stored"
        ? { "Office transit": n(null), "Beach transit": n(null) }
        : {}),
    });
    const pick = (review?: ReturnType<typeof source>) =>
      rank(
        [row],
        policy,
        now,
        "Rating",
        review ? new Map([[row.id, review]]) : undefined,
      )[0];
    const ready = pick(source(full, now - 86400000));
    expect(ready).toMatchObject({
      action: "contact",
      confidence: trips === "estimated" ? "medium" : "high",
    });
    expect(questions(ready)).toEqual([]);
    expect(decisionAction(ready)).toBe("arrange_visit");
    for (const review of [
      source({ rent: 700 }),
      source(full, now - 86400001),
      source({ rent: 700, residential: true }),
    ]) {
      const lead = pick(review);
      expect(lead).toMatchObject({
        action: "verify",
        pursue: true,
        confidence: "medium",
      });
      expect(decisionAction(lead)).toBe("confirm_availability");
    }
    const missingLease = pick(source({ rent: 700, available: true }));
    expect(missingLease).toMatchObject({ action: "verify", pursue: true });
    expect(questions(missingLease)).toEqual(["lease_unknown"]);
    expect(decisionAction(missingLease)).toBe("confirm_lease");
    expect(rankingText([missingLease], "pick", 0, "en")).toContain(
      "Confirm a residential lease",
    );
    expect(pick().action).toBe("verify");
    for (const r of [
      source({ ...full, rent: 701 }),
      source(full, now, "Public copy"),
      inheritRisks(source(full), parseReview("Company only", now - 1, "Done")),
    ]) {
      expect(pick(r)).toMatchObject({ action: "verify", pursue: false });
    }
    expect(pick(source({ ...full, available: false })).action).toBe("exclude");
  }
});
