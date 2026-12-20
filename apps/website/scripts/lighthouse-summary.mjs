import assert from "node:assert/strict";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import config from "../lighthouserc.cjs";

const { url, numberOfRuns } = config.ci.collect;
const profile = process.env.LH_PROFILE;
const runs = readdirSync(".lighthouseci")
  .filter((file) => /^lhr-.*\.json$/.test(file))
  .map((file) => JSON.parse(readFileSync(".lighthouseci/" + file, "utf8")));
const lines = [
  `### Lighthouse · ${profile} · medians of ${numberOfRuns} runs`,
  "",
  "| Page | Performance | Accessibility | Best practices | SEO | LCP (ms) | TBT (ms) | CLS | Speed index (ms) |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
];
for (const target of url) {
  const path = new URL(target).pathname;
  const page = runs.filter(
    (run) =>
      new URL(run.finalUrl).pathname === path &&
      run.configSettings.formFactor === profile,
  );
  assert.equal(
    page.length,
    numberOfRuns,
    `Incomplete ${profile} sample for ${path}`,
  );
  const median = (get) =>
    page.map(get).sort((a, b) => a - b)[Math.floor(numberOfRuns / 2)];
  const scores = ["performance", "accessibility", "best-practices", "seo"].map(
    (id) => Math.round(100 * median((run) => run.categories[id].score)),
  );
  const metrics = [
    "largest-contentful-paint",
    "total-blocking-time",
    "cumulative-layout-shift",
    "speed-index",
  ].map(
    (id) =>
      median((run) => run.audits[id]?.numericValue)?.toFixed(
        id === "cumulative-layout-shift" ? 3 : 0,
      ) ?? "—",
  );
  lines.push("| " + [path, ...scores, ...metrics].join(" | ") + " |");
}
const summary =
  lines.join("\n") + "\n\nPerformance scores and timings are advisory.\n\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
