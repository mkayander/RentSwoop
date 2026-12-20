import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";

await test("Lighthouse CI warns on slow pages and blocks a median SEO regression", (t) => {
  const cwd = mkdtempSync(resolve(tmpdir(), "website-lhci-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(resolve(cwd, ".lighthouseci"));
  function check(badRuns) {
    for (let i = 0; i < 3; i++) {
      const url = "http://localhost/";
      const report = {
        requestedUrl: url,
        finalUrl: url,
        finalDisplayedUrl: url,
        categories: {
          seo: { score: i < badRuns ? 0.8 : 1 },
          accessibility: { score: 1 },
          "best-practices": { score: 1 },
          performance: { score: 0.4 },
        },
        audits: Object.fromEntries(
          [
            "largest-contentful-paint",
            "speed-index",
            "total-blocking-time",
            "cumulative-layout-shift",
          ].map((key) => [key, { numericValue: 10000, score: 0 }]),
        ),
      };
      report.audits["resource-summary"] = {
        details: {
          items: ["script", "stylesheet", "total"].map((resourceType) => ({
            resourceType,
            transferSize: 100,
            requestCount: 1,
          })),
        },
      };
      writeFileSync(
        resolve(cwd, `.lighthouseci/lhr-${i}.json`),
        JSON.stringify(report),
      );
    }
    return spawnSync(
      "lhci",
      ["assert", "--config=" + resolve("lighthouserc.cjs")],
      { cwd, encoding: "utf8" },
    );
  }
  const isolated = check(1);
  assert.equal(isolated.status, 0, isolated.stderr);
  assert.match(isolated.stderr, /performance/);
  const repeated = check(2);
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stderr, /seo/);
});
