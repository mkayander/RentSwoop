import { expect, test } from "vitest";
import { rank } from "@rentswoop/housing/ranking";
import { defaultPolicy } from "@rentswoop/housing";
import { recheck } from "../scripts/recheck.ts";
import { assistant } from "../scripts/assistant.ts";
const now = Date.parse("2026-03-07"),
  since = now - 7 * 86400000;
const rows = rank(
  Array.from("abcdef12", (k, i) => ({
    id: k.repeat(32),
    url: "https://example.test/" + k,
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.test/" + k },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + k }] },
      "First seen": { date: { start: "2026-03-06" } },
      Stage: { select: { name: i ? "New" : "Shortlist" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 1200 },
    },
  })),
  defaultPolicy,
  now,
  "Rating",
);
test("two bounded passes keep actionable findings through replay and partial coverage", () => {
  const busy = new Set(["2".repeat(32)]);
  const run = (input: unknown = {}, complete = true) =>
    recheck(rows, since, now, busy, complete, 8, true, input);
  expect(run().plan?.[0].page).toBe("a".repeat(32));
  const observations = [
    { rent: 1100.01 },
    { rent: 1300 },
    { restriction: "pets" },
    { notice: "suspicious", rent: undefined },
    { destination: "search" },
    { status: 403 },
    { observedId: "demo:other" },
  ].map((v, i) => {
    const k = "abcdef1"[i];
    return {
      providerId: "demo:" + k,
      page: k.repeat(32),
      observedId: "demo:" + k,
      rental: true,
      areaMatches: true,
      layoutMatches: true,
      rent: 1200,
      destination: "detail",
      status: 200,
      observed: new Date(now).toISOString(),
      ...v,
    };
  });
  const first = run({ observations });
  expect(first).toMatchObject({
    skipped: 1,
    requests: 7,
    reviewed: 7,
    unknown: 3,
    changes: { new: 7 },
  });
  expect(first.findings?.map((f) => f.kind)).toEqual([
    "suspicious",
    "terms",
    "terms",
    "terms",
    "ambiguous",
    "redirect",
    "blocked",
  ]);
  expect(first.findings?.[1].facts).toMatchObject({
    costs: { price: { old: 120000, rent: 110001, delta: -9999 } },
  });
  expect(run({ observations, previous: first })).toMatchObject({
    changes: { new: 0, open: 7 },
    avoided: 7,
    backlog: 0,
  });
  expect(run({ previous: first }, false)).toMatchObject({
    changes: { resolved: 0, open: 7 },
  });
  expect(() =>
    run({ observations: [observations[0], observations[0]] }),
  ).toThrow("Duplicate observation");
});
test("CLI withholds references by default", async () => {
  expect((await assistant(["recheck"], now)).recheck?.plan).toBeUndefined();
  expect(
    (await assistant(["recheck", "--details"], now)).recheck?.plan,
  ).toHaveLength(1);
});
