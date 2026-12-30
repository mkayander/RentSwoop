import { test, expect } from "vitest";
import { sample } from "./catalog-capacity.ts";
import { sourcePreflight } from "../scripts/catalog-preflight.ts";
const now = Date.parse("2026-03-05T00:00:00Z");
test("two complete reads allow reordered pages but hold on changed notes and expired snapshots", () => {
  const a = sample(16, now),
    b = structuredClone(a);
  b.inventory.reverse();
  expect(sourcePreflight(a, b, now).status).toBe("source_consistent");
  b.inventory[0].properties.Notes = { rich_text: [{ plain_text: "private" }] };
  expect(sourcePreflight(a, b, now)).toEqual({ status: "drift" });
  expect(sourcePreflight(a, a, now + 900001)).toEqual({ status: "stale" });
});
test("hold unresolved history, media, duplicate identities and missing review targets without leaking data", () => {
  const a = sample(16, now);
  a.inventory[15].properties["Listing ID"] = { rich_text: [] };
  a.inventory[12].properties["Photo URL"] = {
    url: "https://private.example/a",
  };
  a.inventory.push(a.inventory[1]);
  a.inventory.shift();
  const report = sourcePreflight(a, a, now);
  expect(report).toMatchObject({
    status: "hold",
    blockers: {
      missingKeys: 1,
      duplicates: 1,
      invalidListings: 1,
      orphaned: 1,
    },
  });
  expect(JSON.stringify(report)).not.toMatch(/private|idealista|https|Example/);
});
