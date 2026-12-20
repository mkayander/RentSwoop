import { expect, test } from "vitest";
import { githubRepo, selectRun, verifyBundle } from "../scripts/release.ts";
const passed = {
  headSha: "abc",
  event: "push",
  conclusion: "success",
  status: "completed",
  databaseId: 42,
};
test("accepts main push and operator-triggered CI runs", () => {
  expect(selectRun([passed], "abc")).toBe("42");
  expect(selectRun([{ ...passed, event: "workflow_dispatch" }], "abc")).toBe(
    "42",
  );
});
test.each([
  { headSha: "other" },
  { event: "pull_request" },
  { status: "queued" },
  { conclusion: "failure" },
])("rejects ineligible CI result %o", (change) => {
  expect(() => selectRun([{ ...passed, ...change }], "abc")).toThrow(
    /successful main CI/,
  );
});
test("does not fall back to old success during a rerun", () => {
  expect(() =>
    selectRun([{ ...passed, status: "in_progress" }, passed], "abc"),
  ).toThrow(/successful main CI/);
});
test("verifies the exact downloaded bytes", () => {
  const name =
    "worker-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  verifyBundle(name, Buffer.from("abc"));
  expect(() => verifyBundle(name, Buffer.from("abd"))).toThrow(/checksum/);
});

test.each([
  "https://github.com/example/fork.git",
  "git@github.com:example/fork",
  "ssh://git@github.com/example/fork.git",
])("release follows the fork at %s", (remote) => {
  expect(githubRepo(remote)).toBe("example/fork");
});
test("rejects unrelated release hosts", () => {
  expect(() => githubRepo("https://example.com/org/repo")).toThrow(
    /GitHub origin/,
  );
});
