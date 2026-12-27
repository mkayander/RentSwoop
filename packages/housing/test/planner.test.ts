import { expect, test } from "vitest";
import { defaultPolicy as policy, type Apartment } from "../src/index.ts";
import { parseReview } from "../src/evidence.ts";
import { rank, shortlist, rankingText, type Ranked } from "../src/ranking.ts";
import { daily } from "../src/daily.ts";
import { verifiedReport } from "../src/verified.ts";
import { assessHome } from "../src/top.ts";
import {
  tripCoverage,
  estimateRequest,
  verificationPlan,
  priorityText,
  reviewerBrief,
} from "../src/planner.ts";

const day = 86400000;
const now = Date.parse("2026-03-08T12:00Z");
const inputs = { now, since: now - 7 * day, complete: true };
function home(
  n: number,
  check = "Verified",
  precision = "area",
  age = 1,
): Apartment {
  const listing = "demo:" + n;
  return {
    id: n.toString(16).padStart(32, "0"),
    url: "https://example.test",
    properties: {
      Stage: { select: { name: "New" } },
      Check: { select: { name: check } },
      "First seen": {
        date: { start: new Date(now - age * day).toISOString() },
      },
      Apartment: { title: [{ plain_text: "Example" }] },
      "Listing ID": { rich_text: [{ plain_text: listing }] },
      URL: { url: "https://example.test" },
      Score: { number: 90 },
      Rent: { number: 1300 },
      Useful: { number: 75 },
      Beds: { number: 3 },
      "Housing facts": {
        rich_text: [
          {
            plain_text: JSON.stringify({
              version: 1,
              listing,
              observed: new Date(now).toISOString(),
              precision,
              basis: "private-basis",
              conflict: precision === "conflict",
            }),
          },
        ],
      },
    },
  };
}
const review = (fields: string, at = now) =>
  parseReview('Approximate trips\nRS2:{"r":[],' + fields + "}", at, "Done");

test("plan is bounded, prioritizes deadlines and smaller bundles without changing Fit, separates holds", () => {
  const rows = Array.from({ length: 15 }, (_, i) => home(i + 1));
  rows[0] = home(1, "Pending", "area", 6.5);
  rows[1].properties["Beach car"] = { number: 15 };
  rows[2] = home(3, "Blocked");
  rows[3].properties.Rent = { number: 3000 };
  rows[4] = home(5, "Pending", "area", 8);
  rows[10].properties["Listing ID"] = rows[11].properties["Listing ID"];
  const reviews = new Map([
    [rows[7].id, parseReview("Safety warning: unsafe", now, "Done")],
    [rows[8].id, parseReview("Possible duplicate", now, "Done")],
    [rows[9].id, review('"original":{"available":false,"rent":1300}')],
  ]);
  const ranked = rank(rows, policy, now, "Rating", reviews);
  const state = {
    ...inputs,
    busy: new Set([rows[5].id]),
    providerStops: new Set([rows[6].id]),
    holds: new Map([[rows[12].id + "/demo:13", "delayed" as const]]),
  };
  const plan = verificationPlan(ranked, policy, state);
  expect(plan.reasons).toMatchObject({
    restricted: 2,
    manual: 3,
    unsafe: 2,
    open: 1,
    failed: 1,
    outsideWindow: 1,
    delayed: 1,
  });
  expect(plan.items).toHaveLength(4);
  expect(plan.priorities.map((p) => p.listing)).toEqual([
    "demo:1",
    "demo:2",
    "demo:14",
  ]);
  expect(plan.priorities[0]).toMatchObject({
    deadline: now + day / 2,
    change: "pursuit",
    score: ranked.find((x) => x.id === "demo:1")!.score,
  });
  expect(verificationPlan(ranked.toReversed(), policy, state)).toEqual(plan);
  expect(priorityText(plan, "ru")).toContain("В подборке до");
  expect(priorityText(plan, "en")).not.toContain("private-basis");
  expect(
    verificationPlan(ranked, policy, { ...state, complete: false }).items,
  ).toEqual([]);
});

test("only isolated source mistakes are actionable, never a denied source or ambiguous evidence", () => {
  const rows = [home(1), home(2), home(3), home(4)];
  const reviews = new Map(
    rows.map((x, i) => [
      x.id,
      parseReview(
        ["Public copy", "Access denied", "Public copy, no pets", "Public copy"][
          i
        ] + '\nRS2:{"r":[],"original":{"rent":1300},"o":[20,25]}',
        now,
        i === 3 ? "Manual" : "Done",
      ),
    ]),
  );
  const manual = home(5);
  rows.push(manual);
  reviews.set(
    manual.id,
    parseReview(
      'Public copy\nRS2:{"r":["conflict"],"original":{"rent":1300}}',
      now,
      "Done",
    ),
  );
  const plan = verificationPlan(
    rank(rows, policy, now, "Rating", reviews),
    policy,
    inputs,
  );
  expect(plan.reasons).toMatchObject({ manual: 3, restricted: 1 });
  expect(plan.items).toMatchObject([
    {
      change: "repair",
      listing: "demo:1",
      estimates: { destinations: ["beach"] },
    },
  ]);
  expect(reviewerBrief(plan.items[0])).toContain("attribution");
});

test("per-trip evidence across one cohort, current run and both decision surfaces", () => {
  const rows = [
    home(1),
    home(2, "Pending", "street"),
    home(3),
    home(4, "Pending", "city"),
    home(5, "Pending", "conflict"),
    home(6),
  ];
  rows[1].properties["Beach car"] = { number: 10 };
  rows[5].properties["Beach car"] = { number: 20 };
  rows[5].properties["Office car"] = { number: 20 };
  const before = rank(rows, policy, now);
  const after = rank(
    rows,
    policy,
    now,
    "Rating",
    new Map([
      [rows[0].id, review('"o":[40,50],"b":[20,30]')],
      [rows[1].id, review('"o":[20,30],"b":[60,80]')],
      [rows[2].id, review('"o":[45,55],"b":[10,20]')],
    ]),
  );
  const aggregate = (ranked: Ranked[]) => {
    const plan = verificationPlan(ranked, policy, inputs);
    return {
      usable: ranked.reduce(
        (n, x) =>
          n +
          Number(x.office !== null && x.office <= 50) +
          Number(x.beach !== null && x.beach <= 30),
        0,
      ),
      pursue: ranked.filter((x) => x.pursue).length,
      conflicts: ranked.filter((x) => x.conflict).length,
      abstain: plan.items.filter((p) => p.estimates.abstain.length).length,
      regular: verifiedReport(rows, shortlist(ranked), policy, now).summary
        .outcomes.match,
    };
  };
  expect(tripCoverage(after, policy, now)).toMatchObject({
    office: {
      estimated: 2,
      stored: 1,
      overLimit: 1,
      conflictingOrigin: 1,
      unknownOrigin: 1,
    },
    beach: {
      estimated: 2,
      stored: 2,
      overLimit: 0,
      conflictingOrigin: 1,
      unknownOrigin: 1,
    },
  });
  expect(
    tripCoverage(after, { ...policy, beachMinutes: null }, now).beach,
  ).toBeNull();
  expect(aggregate(before)).toEqual({
    usable: 3,
    pursue: 1,
    conflicts: 0,
    abstain: 2,
    regular: 1,
  });
  expect(aggregate(after)).toEqual({
    usable: 7,
    pursue: 3,
    conflicts: 1,
    abstain: 2,
    regular: 1,
  });
  const x = after.find((r) => r.id === "demo:1")!;
  expect(x).toMatchObject({
    office: 50,
    beach: 30,
    pursue: true,
    partial: true,
  });
  expect(after.find((r) => r.id === "demo:2")).toMatchObject({
    office: 30,
    beach: 10,
    pursue: true,
  });
  expect(after.find((r) => r.id === "demo:3")).toMatchObject({
    pursue: false,
    risks: expect.arrayContaining(["office_limit"]),
  });
  expect(daily(after, policy, now).pursue).toContain(x.id);
  expect(rankingText(shortlist(after), "compare", 0, "en")).toContain("40–50");
  const observation = {
    page: x.row.id,
    providerId: x.id,
    observedId: x.id,
    observed: new Date(now).toISOString(),
    status: 200,
    destination: "detail" as const,
    rent: 1300,
    rental: true,
    areaMatches: true,
    layoutMatches: true,
  };
  expect(assessHome(x, observation, policy, now).routes.office).toMatchObject({
    status: "within",
    confidence: "review_estimate",
  });
  expect(() =>
    assessHome(x, { ...observation, page: rows[1].id }, policy, now),
  ).toThrow("mismatch");
  const old = rank(
    [rows[0]],
    policy,
    now,
    "Rating",
    new Map([[rows[0].id, review('"o":[20,30]', now - 7 * day - 1)]]),
  )[0];
  expect(estimateRequest(old, { ...policy, beachMinutes: null }, now)).toEqual({
    precision: "area",
    destinations: ["office"],
    abstain: [],
  });
  expect(estimateRequest(x, policy, now).destinations).toEqual([]);
  expect(
    estimateRequest(
      after.find((r) => r.id === "demo:5")!,
      policy,
      now,
    ).precision,
  ).toBe("conflicting");
  expect(
    reviewerBrief(
      verificationPlan(before, policy, inputs).items.find(
        (p) => p.listing === "demo:2",
      ),
    ),
  ).toContain("only missing office trips from the supported street");
});
