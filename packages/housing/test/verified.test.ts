import { expect, test } from "vitest";
import { defaultPolicy as policy, type Apartment } from "../src/index.ts";
import { rank, shortlist } from "../src/ranking.ts";
import {
  verifiedReport,
  verifiedWindow,
  singleReview,
} from "../src/verified.ts";
import { renderVerified } from "../src/dashboard.ts";
import { parseReview } from "../src/evidence.ts";

const day = 86400000;
const now = Date.parse("2026-03-05");
const since = now - 7 * day;
const ru = { ...policy, language: "ru" as const };
function home(
  n: number,
  score: number | null = 80,
  office: number | null = 20,
  beach: number | null = 10,
): Apartment {
  return {
    id: String(n).padStart(32, "0"),
    url: "https://example.test",
    properties: {
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      "First seen": { date: { start: new Date(since).toISOString() } },
      Apartment: { title: [{ plain_text: "Example" }] },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + n }] },
      URL: { url: "https://example.test" },
      Score: { number: score },
      "Office car": { number: office },
      "Beach transit": { number: beach },
      Rent: { number: 1200 },
      Beds: { number: 3 },
      Useful: { number: 80 },
    },
  };
}
test("regular eligibility uses stored facts only and preserves price floors", () => {
  const rows = [
    home(1),
    home(2, null),
    home(3, 80, null),
    home(4, null, null, null),
  ];
  rows[3].properties.Rating = { number: 5 };
  const reviews = new Map([
    [
      rows[3].id,
      parseReview('RS1:{"o":[10,20],"b":[5,15],"r":[]}', now, "Done"),
    ],
  ]);
  const picks = shortlist(rank(rows, policy, now, "Rating", reviews));
  expect(picks.find((x) => x.row === rows[3])?.office).toBe(20);
  const report = verifiedReport(rows, picks, policy, now, since);
  expect(report.summary).toMatchObject({
    current: 4,
    outcomes: { match: 1, missing: 3, failed: 0 },
    picksWithoutMatch: 3,
    reasons: { score_missing: 2, office_missing: 2, beach_missing: 1 },
    setupKnown: true,
    deliveryChecked: false,
  });
  expect(report.details[3].blockers).toHaveLength(3);
  expect(renderVerified(report, policy, 3)).toContain(
    "Worth pursuing using estimated trips",
  );
  expect(renderVerified(report, ru, 3)).toContain("Стоит рассмотреть");
  expect(renderVerified(report, policy)).toContain(
    "Missing external Score · 2",
  );
  expect(renderVerified(report, ru, 3)).toContain("Нет пути до офиса");
  expect(renderVerified(report, policy, 0)).toContain("Check delivery history");
  expect(renderVerified(report, ru, 5)).toContain("Нет актуальных");
  const disabled = verifiedReport(
    rows,
    [],
    { ...policy, officeMinutes: null, beachMinutes: null },
    now,
  );
  expect(disabled.summary.reasons).toEqual({ score_missing: 2 });
  expect(renderVerified(disabled, policy)).toContain("? / 0");
});
test("known failures take priority, but retain overlapping missing fields", () => {
  const rows = [home(1, 79, null), home(2, 101), home(3), home(4), home(5)];
  rows[2].properties.Rent = {};
  rows[3].properties.Rent = { number: 3000 };
  delete rows[4].properties["Listing ID"];
  const report = verifiedReport(rows, [], policy, now);
  expect(report.summary.outcomes).toEqual({ failed: 4, missing: 1, match: 0 });
  expect(report.summary.reasons).toEqual({
    score_too_low: 1,
    score_invalid: 1,
    office_missing: 1,
    invalid_rent: 1,
    over_budget: 1,
    invalid_identity: 1,
  });
  expect(renderVerified(report, ru, 4)).toContain("Проверьте название");
});
test("window is inclusive and date exclusions partition active Verified inventory", () => {
  const first = home(1);
  expect(verifiedWindow(first, since, now)).toBe("current");
  expect(verifiedWindow(first, since, now + 1)).toBe("expired");
  const rows = [
    "2026-02-29",
    undefined,
    "2026-03-06",
    "2025-01-01",
    "2026-03-04",
  ].map((start, i) => {
    const row = home(i);
    row.properties["First seen"] = start ? { date: { start } } : {};
    return row;
  });
  rows.push({ ...first, in_trash: true });
  expect(verifiedReport(rows, [], policy, now, now).summary.excluded).toEqual({
    invalid: 1,
    missing: 1,
    future: 1,
    expired: 1,
    beforeSetup: 1,
  });
  expect(() => verifiedReport([], [], policy, now, NaN)).toThrow(
    "Invalid alert window",
  );
});
test("single review requires a current unique pair and useful work", () => {
  const row = home(1);
  const pair = { page: row.id, listing: "demo:1" };
  const resolve = (others: Apartment[] = [], body = "Checked", at = now) => {
    const rows = [row, ...others];
    const reviews = new Map([[row.id, parseReview(body, at, "Done")]]);
    return singleReview(
      rows,
      { listing: "demo:1" },
      shortlist(rank(rows, policy, now, "Rating", reviews)),
      since,
      now,
    );
  };
  expect(resolve()).toEqual(pair);
  expect(resolve([{ ...home(2), id: row.id }])).toBeUndefined();
  expect(resolve([], "Possible duplicate")).toBeUndefined();
  row.properties.Fees = { number: 0 };
  row.properties.Parking = { number: 0 };
  expect(resolve()).toEqual(pair);
  expect(
    resolve(
      [],
      'Primary terms\nRS2:{"original":{"rent":1200,"available":true,"residential":true},"r":[]}',
    ),
  ).toBeUndefined();
  expect(resolve([], "Checked", now - day - 1)).toEqual(pair);
  expect(resolve([], "RS1:bad")).toBeUndefined();
  expect(resolve([], "availability unconfirmed")).toEqual(pair);
  row.properties.Rating = { number: 1 };
  expect(resolve()).toBeUndefined();
  row.properties.Check = { select: { name: "Conflict" } };
  expect(resolve()).toBeUndefined();
  row.properties.Check = { select: { name: "Pending" } };
  expect(singleReview([row], { page: row.id }, [], now, now)).toEqual(pair);
  delete row.properties["Listing ID"];
  expect(singleReview([row], { page: row.id }, [], now, now)).toBeUndefined();
  expect(singleReview([], { page: row.id }, [], now, now)).toBeUndefined();
});
