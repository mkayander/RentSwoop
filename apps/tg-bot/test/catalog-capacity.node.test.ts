import { test, expect } from "vitest";
import { alertFor, defaultPolicy } from "@rentswoop/housing";
import { compareReport } from "../scripts/catalog-shadow.ts";
import { sample } from "./catalog-capacity.ts";

const now = Date.parse("2026-03-05T00:00:00Z");
const since = now - 7 * 86400000;
const base = sample(16, now);
function check(other?: typeof base) {
  return compareReport(base, other, defaultPolicy, now, since, new Set());
}
test("a missing or incomplete shadow, stale report and invalid evidence each fail closed", () => {
  expect(check().status).toBe("incomplete");
  expect(check({ ...base, reviews: [] }).status).toBe("incomplete");
  expect(check({ ...base, started: 0 }).status).toBe("stale");
  const copy = structuredClone(base);
  copy.reviews[0].properties.Result.rich_text![0].plain_text = "RS2:{";
  expect(check(copy).status).toBe("invalid");
  expect(
    check({ ...base, inventory: base.inventory.map(() => base.inventory[0]) })
      .status,
  ).toBe("invalid");
});
test("changes to warnings, lease terms, review selection or delivery keys have aggregate explanations", () => {
  const copy = structuredClone(base);
  copy.reviews[0].properties.Result.rich_text![0].plain_text =
    'Published\nRS2:{"r":[]}';
  copy.reviews[1].properties.Result.rich_text![0].plain_text =
    'Published\nRS2:{"r":["contract","pets"]}';
  copy.inventory[12].properties.Check = { select: { name: "Blocked" } };
  copy.inventory[5].properties.Rent.number = 8100;
  const r = check(copy);
  expect(r.status).toBe("mismatch");
  expect(r.differences).toEqual(
    expect.arrayContaining([
      "selections",
      "regular",
      "evidence",
      "holds",
      "ranking",
      "promising",
      "delivery",
    ]),
  );
  expect(JSON.stringify(r)).not.toMatch(
    /idealista|RS2|Published|Example|Safety warning/i,
  );
  const later = structuredClone(base);
  later.reviews[1].last_edited_time = new Date(now).toISOString();
  expect(check(later).status).toBe("equal");
  expect(check(later).shadow?.held).toBe(2);
});
test("previous deliveries suppress keys without changing underlying eligibility", () => {
  const before = structuredClone(base);
  const report = compareReport(
    base,
    base,
    defaultPolicy,
    now,
    since,
    new Set(base.inventory.map((x) => x.id)),
  );
  expect(report.source).toMatchObject({
    regular: 12,
    promising: 1,
    held: 2,
    regularKeys: 0,
    promisingKeys: 0,
  });
  expect(base).toEqual(before);
});
test.each([32, 1000])(
  "local CPU sample of both decision passes, %i homes",
  (size) => {
    const input = sample(size, now),
      mirror = structuredClone(input);
    const run = () =>
      compareReport(
        input,
        mirror,
        defaultPolicy,
        now,
        since,
        new Set(["idealista:1002"]),
      );
    expect(run().status).toBe("equal");
    const timings = Array.from({ length: 5 }, () => {
      const start = process.cpuUsage();
      run();
      const used = process.cpuUsage(start);
      return (used.user + used.system) / 1000;
    }).sort((a, b) => a - b);
    console.info(
      "Node process CPU, comparison only",
      JSON.stringify({
        size,
        medianMs: timings[2],
        dailyMs: Math.round(timings[2] * 288),
      }),
    );
  },
);

import { collect } from "../src/evidence.ts";
test.each([32, 1000, 1600])(
  "regular decision CPU by window at %i homes",
  (size) => {
    const source = sample(size, now);
    const timings: Record<string, number> = {};
    for (const [name, count] of [
      ["idle", 0],
      ["burst", 8],
      ["backlog", 64],
      ["recovery", size],
    ] as const) {
      const rows = source.inventory.slice(0, count);
      const reviews = source.reviews.slice(0, count);
      const run = () => {
        const evidence = collect(rows, reviews, now);
        return rows.filter((r) => alertFor(r, since) && !evidence.held(r));
      };
      expect(run().length).toBeLessThanOrEqual(count);
      timings[name] = Array.from({ length: 7 }, () => {
        const begin = process.cpuUsage();
        run();
        const used = process.cpuUsage(begin);
        return (used.user + used.system) / 1000;
      }).sort((a, b) => a - b)[3];
    }
    console.info(
      "Regular decision CPU",
      JSON.stringify({ size, medianMs: timings }),
    );
  },
);
import { rank } from "@rentswoop/housing/ranking";
import { promising, trial } from "@rentswoop/housing/promising";
import { needsRanking } from "../src/catalog-delta.ts";
test.each([32, 1000, 1600])(
  "local Promising ranking CPU at %i homes",
  (size) => {
    const source = sample(size, now);
    const focus = source.inventory.filter((r) => needsRanking(r, {}, since));
    const ids = new Set(focus.map((r) => r.id));
    const queue = source.reviews.filter((r) =>
      ids.has(r.properties.Apartment.rich_text![0].plain_text),
    );
    const measurements: Record<string, number> = {};
    let expected: string[] | undefined;
    for (const [name, rows, reviews] of [
      ["full", source.inventory, source.reviews],
      ["focused", focus, queue],
    ] as const) {
      const run = () => {
        const active = rows.filter(
          (r) => r.properties.Stage.select?.name !== "History",
        );
        const evidence = collect(active, reviews, now);
        return promising(
          rank(active, defaultPolicy, now, "Rating", evidence.reviews),
          defaultPolicy,
          now,
          since,
          trial(),
          true,
        )
          .filter((r) => r.status === "eligible")
          .map((r) => r.x.id);
      };
      expected ??= run();
      expect(run()).toEqual(expected);
      measurements[name] = Array.from({ length: 7 }, () => {
        const before = process.cpuUsage();
        run();
        const cpu = process.cpuUsage(before);
        return (cpu.user + cpu.system) / 1000;
      }).sort((a, b) => a - b)[3];
    }
    console.info(
      "Node Promising CPU ms",
      JSON.stringify({ size, focus: focus.length, measurements }),
    );
  },
);
