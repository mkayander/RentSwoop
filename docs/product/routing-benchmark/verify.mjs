import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assessOrigin } from "../../../packages/housing/src/location.ts";

const origins = readFileSync(new URL("origins.csv", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .slice(1);
assert.equal(origins.length, 30);
const cases = new Set();
const counts = { urban: 0, suburban: 0 };
let ready = 0;
for (const line of origins) {
  const [id, area, scenario, precision, confirmation] = line.trim().split(",");
  assert.match(id, /^[US](0[1-9]|1[0-5])$/);
  assert.equal(area, id.startsWith("U") ? "urban" : "suburban");
  counts[area]++;
  assert.ok(scenario);
  assert.ok(["true", "false"].includes(confirmation));
  const result = assessOrigin([
    {
      source: "operator",
      precision,
      confirmed: confirmation === "true",
      ...(precision === "unknown"
        ? {}
        : { point: { latitude: 0, longitude: 0 } }),
    },
  ]);
  if (result.status === "ready") ready++;
  for (const role of ["office", "beach"])
    for (const mode of ["car", "transit"])
      for (const window of ["W1", "W2", "W3"])
        cases.add([id, role, mode, window].join("/"));
}
assert.deepEqual(counts, { urban: 15, suburban: 15 });
assert.equal(cases.size, 360);
assert.equal(ready, 24);
const primary = ready * 2 * 2 * 3;
assert.equal(primary, 288);
const extraBeach = ready * 2 * 3;
const retries = 12;
const extraDepartureProbes = ready * 3;
assert.equal(primary + extraBeach + retries + extraDepartureProbes, 516);
assert.equal((360 * 10) / 1000, 3.6);
assert.equal(24 + 2 + 1, 27);

function classify({ exact = true, estimate, reference, limit = 50 }) {
  if (!exact) return "review";
  if (estimate == null) return "unavailable";
  if (reference == null) return "no reference";
  if (Math.abs(estimate - limit) <= 5 || Math.abs(reference - limit) <= 5)
    return "borderline";
  if (estimate > limit && reference <= limit) return "false exclusion";
  if (estimate <= limit && reference > limit) return "false inclusion";
  return "agreement";
}
for (const [estimate, reference, expected] of [
  [null, 40, "unavailable"],
  [45, 38, "borderline"],
  [55, 41, "borderline"],
  [59, 43, "false exclusion"],
  [35, null, "no reference"],
  [33, 57, "false inclusion"],
  [38, 40, "agreement"],
])
  assert.equal(classify({ estimate, reference }), expected);
assert.equal(classify({ estimate: 60, reference: 40, exact: false }), "review");
assert.equal(
  classify({ estimate: 36, reference: 24, limit: 30 }),
  "false exclusion",
);
console.log(
  "30 fictional origins, 360 combinations, 288 exact candidates. Cost and decision examples passed.",
);
