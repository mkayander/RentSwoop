const assert = require("node:assert/strict");
process.env.SITE_URL = "https://site.example";
const { ci } = require("./live.cjs");
const local = require("../../apps/website/lighthouserc.cjs").ci;
assert.deepEqual(ci.collect.url, [
  "https://site.example/",
  "https://site.example/docs/",
]);
assert.equal(ci.collect.staticDistDir, undefined);
assert.equal(ci.collect.numberOfRuns, 3);
assert.equal(ci.assert.aggregationMethod, "median");
assert.equal(local.assert.assertions["categories:seo"][0], "error");
for (const [id, [, options]] of Object.entries(local.assert.assertions)) {
  assert.deepEqual(ci.assert.assertions[id], ["warn", options], id);
}
