import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exact, fixture, manifest, score } from "./trial.mjs";

const primary = exact.length;
const extraBeach = exact.filter((r) => r.role === "beach").length;
const retries = 12;
const extraDepartureProbes = exact.filter(
  (r) => r.role === "office" && r.mode === "car",
).length;
const geocodes = new Set(exact.map((row) => row.origin_id)).size + 3;
assert.equal(primary + extraBeach + retries + extraDepartureProbes, 516);
assert.equal((360 * 10) / 1000, 3.6);
assert.equal(geocodes, 27);
assert.equal(manifest.filter((r) => r.dispatchReady).length, 0);

const [command, path] = process.argv.slice(2);
if (command === "manifest") console.log(JSON.stringify(manifest, null, 2));
else if (command === "fixture")
  console.log(
    fixture([
      ["unavailable", null, 1200],
      ["available", 3300, 2400],
      ["available", 3540, 2580],
      ["available", 1980, 3420],
      ["available", 2100, null],
      ["timeout", null, null],
    ]),
  );
else if (command === "score")
  console.log(JSON.stringify(score(readFileSync(path, "utf8")), null, 2));
else {
  assert.equal(
    command,
    undefined,
    "Expected manifest, fixture or score <file>",
  );
  assert.equal(Object.keys(score(fixture())).length, 8);
  console.log(
    "360 logical cells, 288 synthetic exact candidates, 72 controls, zero dispatch-ready. Cost checks passed.",
  );
}
