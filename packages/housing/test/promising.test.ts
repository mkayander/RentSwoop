import { test, expect } from "vitest";
import {
  defaultPolicy,
  evaluateListing,
  type Apartment,
} from "../src/index.ts";
import { promising, trial, provisionalCard } from "../src/promising.ts";
import { rank, rankingText } from "../src/ranking.ts";
import { parseReview, inheritRisks } from "../src/evidence.ts";
const now = Date.parse("2026-03-20T12:00Z");
const since = now - 7 * 86400000;
function home(
  name = "a",
  beds: number | null = 3,
  layout: object = {},
): Apartment {
  const id = "demo:" + name;
  return {
    id: name.repeat(32),
    url: "https://example.test",
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.test/" + name },
      "Listing ID": { rich_text: [{ plain_text: id }] },
      "First seen": { date: { start: new Date(now - 86400000).toISOString() } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      "Housing facts": {
        rich_text: [
          {
            plain_text: JSON.stringify({
              version: 1,
              listing: id,
              basis: "Floor plan",
              precision: "area",
              observed: new Date(now).toISOString(),
              ...layout,
            }),
          },
        ],
      },
      Rent: { number: 900 },
      Fees: { number: 0 },
      Garage: { select: { name: "Included" } },
      Useful: { number: 80 },
      Beds: { number: beds },
      "Office transit": { number: 15 },
      "Beach transit": { number: 10 },
    },
  };
}
function decide(
  row: Apartment,
  review?: ReturnType<typeof parseReview>,
  complete = true,
) {
  return promising(
    rank(
      [row],
      defaultPolicy,
      now,
      "Rating",
      review ? new Map([[row.id, review]]) : undefined,
    ),
    defaultPolicy,
    now,
    since,
    trial(),
    complete,
  )[0];
}
test("inclusive provisional floor, deadline and deterministic IDs preserve the regular decision", () => {
  const a = home(),
    b = home("b"),
    c = home("c");
  c.properties["First seen"] = {
    date: { start: new Date(since).toISOString() },
  };
  const rows = rank([b, c, a], defaultPolicy, now).map((x) => ({
    ...x,
    score: 75,
  }));
  expect(
    promising(rows, defaultPolicy, now, since, trial(), true).map(
      (d) => d.x.id,
    ),
  ).toEqual(["demo:c", "demo:a", "demo:b"]);
  rows[0].score = 74;
  expect(
    promising(rows, defaultPolicy, now, since, trial(), true).at(-1)?.reasons,
  ).toContain("fit");
  expect(decide(a).status).toBe("eligible");
  expect(decide(a, undefined, false).status).toBe("deferred");
  expect(decide(a, parseReview("Old", now - 86400001, "Done")).status).toBe(
    "deferred",
  );
  a.properties.Score = { number: 80 };
  expect(decide(a).status).toBe("regular");
  expect(evaluateListing(a, since).status).toBe("matched");
  expect(
    promising(rows, defaultPolicy, now, now, trial(), true).every((d) =>
      d.reasons.includes("cutoff"),
    ),
  ).toBe(true);
});
test("adverse evidence, unknown location and unsafe identity cannot pass", () => {
  const a = home();
  const remove = parseReview(
    'Removed\nRS2:{"r":[],"original":{"rent":900,"available":false}}',
    now,
    "Done",
  );
  for (const review of [
    inheritRisks(parseReview("Silent", now, "Manual"), remove),
    parseReview('Sale\nRS2:{"r":["sale"]}', now, "Done"),
    parseReview("Safety warning: unsafe", now, "Manual"),
  ])
    expect(decide(a, review).status).toBe("rejected");
  a.properties.Fees = { number: null };
  expect(
    decide(
      a,
      parseReview(
        'Rent\nRS2:{"r":[],"original":{"rent":900,"fees":1000}}',
        now,
        "Done",
      ),
    ).reasons,
  ).toContain("over_budget");
  const d = decide(a);
  expect(provisionalCard(d, defaultPolicy)).toContain("900+");
  expect(provisionalCard(d, { ...defaultPolicy, language: "ru" })).toContain(
    "не подтверждено",
  );
  const review = parseReview('Estimate\nRS2:{"o":[10,60],"r":[]}', now, "Done");
  expect(decide(a, review).status).toBe("eligible");
  a.properties["Office transit"] = { number: null };
  expect(decide(a, review).reasons).toContain("office_limit");
  for (const [name, value] of Object.entries({
    "Housing facts": {},
    Rating: { number: 1 },
    URL: { url: "https://user@unsafe.example/" },
  })) {
    const x = home();
    x.properties[name] = value;
    expect(decide(x).status).toBe("rejected");
  }
});
test("one-bedroom exception needs dated evidence of separate usable desk locations", () => {
  const policy = { ...defaultPolicy, workspaceException: true };
  const desks = { livingDesk: true, sleepingDesk: true, separate: true };
  const suitable = home("a", 1, desks);
  expect(rank([suitable], defaultPolicy, now)[0].blockers).toContain("beds");
  for (const row of [
    home("a", 0, desks),
    home("a", 1, { ...desks, conflict: true }),
    home("a", 1, { ...desks, separate: false }),
  ])
    expect(rank([row], policy, now)[0].action).toBe("exclude");
  for (const row of [
    home("a", 1),
    home("a", 1, { ...desks, observed: "stale" }),
    home("a", null),
  ]) {
    const ranked = rank([row], policy, now);
    expect(ranked[0].action).toBe("verify");
    expect(promising(ranked, policy, now, since, trial(), true)[0].status).toBe(
      "rejected",
    );
  }
  expect(
    rankingText(rank([home("a", 1)], policy, now), "pick", 0, "en"),
  ).toContain("separate bedroom");
  expect(
    promising(
      rank([suitable], policy, now),
      policy,
      now,
      since,
      trial(),
      true,
    )[0].status,
  ).toBe("eligible");
  suitable.properties.Check = { select: { name: "Pending" } };
  expect(evaluateListing(suitable, since, policy)).toMatchObject({
    reason: "too_few_beds",
  });
});
test("an unknown first-seen date never changes the order of valid tied candidates", () => {
  const unknown = home("b"),
    newer = home("a"),
    older = home("c");
  unknown.properties["First seen"] = { date: null };
  older.properties["First seen"] = {
    date: { start: new Date(since).toISOString() },
  };
  const rows = [newer, unknown, older].map(
    (row) => rank([row], defaultPolicy, now)[0],
  );
  const result = promising(rows, defaultPolicy, now, since, trial(), true);
  expect(result.map((r) => r.x.id)).toEqual(["demo:c", "demo:a", "demo:b"]);
  expect(result[2].status).toBe("rejected");
});
