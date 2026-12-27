import { spawnSync } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { preflight } from "../scripts/review-check.ts";

const page = "a".repeat(32);
const observed = "2026-03-01T10:00:00.000Z";
const now = Date.parse(observed);
const observation = {
  page,
  observed,
  providerId: "demo:1",
  observedId: "demo:1",
  status: 200,
  destination: "detail",
  rent: 1150,
  areaMatches: true,
  layoutMatches: true,
  rental: true,
};
const marker =
  'RS2:{"o":[15,30],"r":["availability"],"original":{"rent":1150}}';
const input = {
  expected: {
    page,
    batch: "test",
    listing: "demo:1",
    rent: 1150,
    created: observed,
  },
  request: "test:" + page,
  result:
    "Facts: Matching primary. Secondary check inconclusive.\n" +
    marker +
    "\nSource: https://www.alquio.es/es/properties/1234",
  state: "Done",
  observation,
};
test("preflight binds one proposal to its exact queue request, observation and rent", () => {
  expect(preflight(input, now)).toBe("consistent");
  for (const [changes, reason] of [
    [{ request: "other:" + page }, "identity"],
    [{ expected: { ...input.expected, page: "b".repeat(32) } }, "identity"],
    [{ expected: { ...input.expected, listing: "demo:2" } }, "identity"],
    [{ expected: { ...input.expected, batch: "bad!" } }, "identity"],
    [{ observation: { ...observation, observedId: "demo:2" } }, "state"],
    [{ observation: { ...observation, rent: 1200 } }, "state"],
    [{ observation: { ...observation, status: 999 } }, "observation"],
    [
      {
        expected: {
          ...input.expected,
          created: new Date(now + 1).toISOString(),
        },
      },
      "history",
    ],
    [{ state: "Queued" }, "source"],
    [{ result: "Public copy\n" + marker }, "source"],
    [{ result: input.result.replace("1150", "1100") }, "terms"],
    [{ result: input.result.replace("15,30", "15,10") }, "range"],
    [{ result: input.result.replace('["availability"]', "[]") }, "risks"],
    [{ result: input.result + "\n" + marker }, "envelope"],
    [{ result: "Facts\nSource: url\n" + marker }, "envelope"],
    [{ result: "Facts\n" + marker + "\nOther" }, "envelope"],
  ] as const)
    expect(preflight({ ...input, ...changes }, now)).toBe(reason);
});

test.each([
  ["copy", 200, "Manual", ["availability"]],
  ["search", 200, "Manual", ["availability"]],
  ["detail", 403, "Blocked", ["availability"]],
  ["other", 200, "Manual", ["availability", "conflict"]],
] as const)(
  "non-primary %s %d can keep trips but cannot certify terms",
  (destination, status, state, r) => {
    const proposal = {
      ...input,
      state,
      observation: { ...observation, status, destination },
    };
    expect(preflight(proposal, now)).toBe("source");
    expect(
      preflight(
        {
          ...proposal,
          result:
            "Facts: Availability unconfirmed\nRS2:" +
            JSON.stringify({ r, o: [25, 35] }),
        },
        now,
      ),
    ).toBe("consistent");
  },
);

test("preserves a leading safety warning, explicit withdrawal and whole marker at the writer limit", () => {
  const header = "Safety warning: Do not contact\n";
  const record =
    '\nRS2:{"r":["availability","conflict"],"original":{"rent":1150,"available":false}}';
  const proposal = {
    ...input,
    observation: { ...observation, notice: "suspicious" },
    result: header.padEnd(2000 - record.length, "a") + record,
  };
  expect(preflight(proposal, now)).toBe("consistent");
  expect(preflight({ ...proposal, result: proposal.result + " " }, now)).toBe(
    "length",
  );
  expect(
    preflight({ ...proposal, result: "Facts\n" + header + record }, now),
  ).toBe("warning");
  expect(preflight({ ...proposal, result: header + marker }, now)).toBe(
    "withdrawal",
  );
});

test("offline process never prints invalid input or parser errors", () => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../scripts/review-check.ts", import.meta.url))],
    {
      encoding: "utf8",
      input: '{"private-data":',
    },
  );
  expect(status).toBe(1);
  expect(stdout.trim()).toBe('{"check":"input"}');
  expect(stderr).toBe("");
});
