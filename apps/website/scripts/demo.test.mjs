import assert from "node:assert/strict";
import { test } from "node:test";
import { demoListings } from "../src/components/demoListings.ts";

await test("demo shows exact-budget pending match with incomplete cost, verified match and rejection", () => {
  const [terrace, courtyard, loft] = demoListings(1600, 50);
  assert.equal(terrace.decision.kind, "verified");
  assert.equal(terrace.decision.cost, "complete");
  assert.equal(courtyard.decision.kind, "early");
  assert.equal(courtyard.decision.cost, "partial");
  assert.equal(courtyard.price, "From €1600");
  assert.match(courtyard.reason, /At budget.*unknown/);
  assert.equal(loft.decision.reason, "over_budget");
  assert.match(loft.reason, /€150 over budget/);
});

await test("demo reports first failing rule and keeps lower bounds when filters change", () => {
  const [terrace, courtyard] = demoListings(1550, 40);
  assert.equal(terrace.decision.reason, "office_too_far");
  assert.match(terrace.reason, /5 min over/);
  assert.equal(courtyard.decision.reason, "over_budget");
  assert.equal(courtyard.price, "From €1600");
  assert.equal(demoListings(1750, 20)[2].decision.kind, "verified");
  assert.equal(demoListings(1600, 25)[1].decision.reason, "office_too_far");
  assert.equal(demoListings(1000, 10)[0].decision.reason, "over_budget");
});
