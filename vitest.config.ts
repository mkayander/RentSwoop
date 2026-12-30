import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "housing",
          include: ["packages/housing/test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "setup",
          include: ["apps/tg-bot/test/*.node.test.ts"],
          testTimeout: 20000,
        },
      },
      {
        plugins: [
          cloudflareTest({
            miniflare: { kvNamespaces: ["OAUTH_KV"] },
            wrangler: { configPath: "./apps/tg-bot/wrangler.json" },
          }),
        ],
        test: {
          name: "worker",
          include: ["apps/tg-bot/test/*.worker.test.ts"],
          unstubGlobals: true,
          restoreMocks: true,
        },
      },
    ],
    coverage: {
      provider: "istanbul",
      thresholds: {
        "apps/tg-bot/src/**/*.ts": {
          lines: 90,
          branches: 80,
          functions: 80,
          statements: 80,
        },
        "packages/housing/src/**/*.ts": {
          lines: 95,
          branches: 90,
          functions: 95,
          statements: 95,
        },
      },
      reporter: ["text", "html", "lcov"],
      include: [
        "apps/*/src/**/*.ts",
        "packages/*/src/**/*.ts",
        "apps/*/scripts/**/*.ts",
      ],
    },
  },
});
