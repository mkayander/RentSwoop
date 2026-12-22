import { test, expect, vi } from "vitest";
import { classifyObservation } from "@rentswoop/housing/observation";
import {
  rehearsal,
  type Candidate,
  type Simulation,
} from "../scripts/reconciliation.ts";

// Synthetic worksheet countercheck. Cross-post and suitability decisions here
// represent manual review, never automated property joins.
function lead(id: number, rent = 900): Candidate {
  return { providerId: "demo:" + id, url: "https://demo.example/" + id, rent };
}

type Visit = Candidate & {
  unit?: string;
  terms?: "missing" | "withdrawn";
  emailDelayHours?: number;
};

const visits: Record<number, Visit[]> = {
  1: [{ ...lead(1), emailDelayHours: 18 }],
  2: [lead(2), { ...lead(3), unit: "West-1" }, { ...lead(4), unit: "West-2" }],
  3: [
    { ...lead(3, 890), unit: "West-1" },
    { ...lead(5), terms: "withdrawn" },
  ],
  5: [lead(6)],
  6: [{ ...lead(7), terms: "missing" }],
  8: [{ ...lead(8), unit: "West-1" }],
  9: [{ ...lead(9), unit: "West-?" }],
};
const simulate = vi.fn<Simulation["simulate"]>();
function fortnight() {
  const units = new Set<string>();
  const known = { ...lead(2), page: "AA-1", firstSeen: "2026-01-01", note: "" };
  return Array.from({ length: 14 }, (_, index) => {
    const day = index + 1;
    if (day % 7 === 0) return ["weekly"];
    if (day === 4) {
      return [
        classifyObservation({
          providerId: "demo:outage",
          status: 503,
          destination: "other",
        }).outcome,
      ];
    }
    const inventory = rehearsal({
      source: "example",
      now: () => 0,
      checkSchema: () => {},
      list: () => ({ rows: [known], more: day === 5 }),
      get: () => known,
      simulate,
    });
    inventory.run([]);
    return (visits[day] ?? []).map((home) => {
      const match = inventory.inspect(home);
      if (match === "deferred") return "gap";
      if (match === "existing") return "repeat";
      if (match === "conflicting" || home.unit?.includes("?"))
        return "uncertain";
      if (home.unit && units.has(home.unit)) return "repeat";
      if (home.unit) units.add(home.unit);
      const primary = classifyObservation({
        providerId: home.providerId,
        observedId: home.providerId,
        destination: "detail",
        status: 200,
        rental: true,
        rent: home.rent,
        areaMatches: true,
        rentMatches: true,
        layoutMatches: true,
        notice: home.terms === "withdrawn" ? "withdrawn" : undefined,
      });
      if (primary.outcome === "withdrawn") return "excluded";
      if (primary.outcome !== "published" || home.terms === "missing")
        return "terms";
      if (home.emailDelayHours !== undefined) return "late";
      return "incremental";
    });
  });
}
test("a read-only fortnight distinguishes missing checks from empty results and delayed intake", () => {
  const results = fortnight();
  expect(results).toEqual([
    ["late"],
    ["repeat", "incremental", "incremental"],
    ["repeat", "excluded"],
    ["transient"],
    ["gap"],
    ["terms"],
    ["weekly"],
    ["repeat"],
    ["uncertain"],
    [],
    [],
    [],
    [],
    ["weekly"],
  ]);
  expect(
    results.filter(
      (day) => !day.includes("weekly") && !day.includes("transient"),
    ),
  ).toHaveLength(11);
  expect(results.flat().filter((x) => x === "incremental")).toHaveLength(2);
  expect(fortnight()).toEqual(results);
  expect(simulate).not.toHaveBeenCalled();
});
