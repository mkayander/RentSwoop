import { test, expect } from "vitest";
import { assistant } from "../scripts/assistant.ts";
test("trial scenarios never expose identifiers by default or grant delivery credit", async () => {
  const args = ["promising", "--cap", "1", "--workspace-exception"];
  const report = (await assistant(args)).promising;
  expect(report).toMatchObject({
    source: "fixture",
    regular: 1,
    additional: 1,
    withinCap: 1,
    delivery: "unknown",
    assessment: "hold",
    setupKnown: false,
  });
  expect(JSON.stringify(report)).not.toContain("demo:");
  expect(
    (await assistant([...args, "demo:0", "--details"])).promising?.details,
  ).toMatchObject({ listing: "demo:0", withinCap: true });
  expect(
    (await assistant([...args, "--fit-floor", "100"])).promising?.additional,
  ).toBe(0);
  await expect(assistant(["promising", "--details"])).rejects.toThrow(
    "single ID",
  );
  await expect(assistant(["promising", "--cap", "0"])).rejects.toThrow(
    "Invalid trial",
  );
});
