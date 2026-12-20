module.exports = {
  ci: {
    collect: {
      staticDistDir: `${__dirname}/dist`,
      url: ["http://localhost/", "http://localhost/docs/"],
      numberOfRuns: 3,
      settings:
        process.env.LH_PROFILE === "desktop" ? { preset: "desktop" } : {},
    },
    assert: {
      aggregationMethod: "median",
      assertions: {
        "categories:accessibility": ["error", { minScore: 1 }],
        "categories:seo": ["error", { minScore: 1 }],
        "categories:best-practices": ["error", { minScore: 1 }],
        "resource-summary:script:size": ["error", { maxNumericValue: 100000 }],
        "resource-summary:stylesheet:size": [
          "error",
          { maxNumericValue: 50000 },
        ],
        "resource-summary:total:size": ["error", { maxNumericValue: 300000 }],
        "resource-summary:total:count": ["error", { maxNumericValue: 20 }],
        "categories:performance": ["warn", { minScore: 0.95 }],
        "largest-contentful-paint": ["warn", { maxNumericValue: 2000 }],
        "total-blocking-time": ["warn", { maxNumericValue: 150 }],
        "cumulative-layout-shift": ["warn", { maxNumericValue: 0.1 }],
        "speed-index": ["warn", { maxNumericValue: 3000 }],
      },
    },
  },
};
