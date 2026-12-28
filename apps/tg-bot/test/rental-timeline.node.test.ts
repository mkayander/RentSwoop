import { test, expect } from "vitest";
import { timeline, planObservation } from "../scripts/rental-timeline.ts";
import type { Facts, Entry } from "../scripts/rental-journal.ts";

function home(day: number, d: Facts, Subject = "demo:1"): Entry {
  const Observed = new Date(day * 86400000).toISOString();
  return {
    Subject,
    Observed,
    Event: "H/" + Subject + "/" + Observed,
    Kind: "Home",
    Basis: "Live",
    Detail: JSON.stringify(d),
  };
}
test("a missing fee is not a zero or a price change, and denial does not prove withdrawal", () => {
  const a = home(1, {
    rent: 950,
    fees: 10,
    publication: "active",
    check: "Verified",
    fit: "yes",
  });
  const b = home(2, { fees: null, check: "Blocked" });
  const c = home(3, {
    fees: 0,
    rent: 900,
    parking: 85,
    lease: "seasonal",
    pets: "No",
  });
  const restored = home(4, { publication: "active" });
  const history = timeline([restored, b, c, a, b]);
  expect(history.events.map((r) => r.kind)).toEqual([
    "baseline",
    "changed",
    "changed",
  ]);
  expect(history.events.at(-1)?.changes).toContainEqual({
    field: "fees",
    before: 10,
    after: 0,
  });
  expect(history.homes.get(a.Subject)?.fitAt).toBeUndefined();
  expect(planObservation([a], home(2, { fees: null, rent: 950 }))).toEqual([]);
  expect(planObservation([a], home(2, { publication: "active" }))).toHaveLength(
    1,
  );
  expect(() => planObservation([c], b)).toThrow(/Invalid/);
});
test("explicit withdrawal and reappearance require the same listing or confirmed unit", () => {
  const a = home(1, { publication: "active" }),
    b = home(2, { publication: "removed" });
  const c = home(3, { publication: "active" }, "sample:1");
  expect(timeline([a, b, c]).events.map((e) => e.kind)).toEqual([
    "baseline",
    "withdrawn",
    "baseline",
  ]);
  expect(
    timeline([a, b, home(4, { publication: "active" })]).events.at(-1)?.kind,
  ).toBe("relisted");
  expect(
    timeline([
      a,
      b,
      home(4, { publication: "active", unit: a.Subject }, c.Subject),
    ]).events.at(-1)?.kind,
  ).toBe("relisted");
  expect(() => timeline([a, home(1, { parking: 0 })])).toThrow(/Invalid/);
});
