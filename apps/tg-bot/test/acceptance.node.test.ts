import { test, expect } from "vitest";
import { audit } from "../scripts/acceptance.ts";
const page = "a".repeat(32),
  listing = "demo:42",
  now = Date.parse("2026-03-15T12:00:00Z");
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const home = {
  id: page,
  url: "",
  last_edited_time: "2026-03-14",
  properties: { "Listing ID": rich(listing) },
};
const message = 'Private summary\nRS2:{"o":[15,20],"r":["availability"]}';
const entry = (batch: string, result = message) => ({
  id: "b".repeat(32),
  url: "",
  created_time: new Date(now - (batch === "a" ? 60000 : 30000)).toISOString(),
  properties: {
    ...home.properties,
    Request: { title: [{ plain_text: batch + ":" + page }] },
    Batch: rich(batch),
    Apartment: rich(page),
    State: { select: { name: "Blocked" } },
    Result: rich(result),
  },
});
const request = {
  batch: "a",
  page,
  listing,
  terminal: "Blocked",
  message: 1,
  created: now - 60000,
  completed: now,
};
const receipt = { page, listing, state: "sent", message: 3, created: now };
test("distinguishes repeated reviews from homes and separates receipt channels", () => {
  const result = audit(
    [home],
    [entry("a"), entry("b")],
    [request, { ...request, batch: "b", message: 2 }],
    [
      receipt,
      { ...receipt, state: "review" },
      { ...receipt, listing: "other" },
    ],
    0,
    now,
    1200,
  );
  expect(result).toMatchObject({
    rs2: 2,
    latest: 1,
    requests: 2,
    homes: 1,
    summaryReceipts: 2,
    reader: "observed",
    alerts: { confirmed: 1, unknown: 1, unmatched: 1 },
    monitorRead: "not_measured",
    longestBatchMinutes: 1,
  });
  expect(JSON.stringify(result)).not.toMatch(/Private|demo:42|aaaaaaa/);
});
test("no recent completions is pending, edits need independent history", () => {
  expect(
    audit([home], [entry("a")], [request], [], now, now, 1200).reader,
  ).toBe("await_batch");
  expect(
    audit(
      [{ ...home, last_edited_time: new Date(now).toISOString() }],
      [entry("a")],
      [request],
      [],
      0,
      now,
      1200,
    ).manualHistoryUnknown,
  ).toBe(1);
  expect(() => audit([], [], [], [], 0, now, 2001)).toThrow("Invalid interval");
});
test("untracked requests, identity mismatch, malformed evidence and uncertain summary fail closed", () => {
  const run = (records = [entry("a")], requests = [request], cap = 1200) =>
    audit([home], records, requests, [], 0, now, cap);
  expect(run([entry("a")], [])).toMatchObject({
    reader: "inspect",
    orphaned: 1,
  });
  expect(run([entry("a"), entry("a")]).missing).toBe(1);
  expect(run([entry("a", "Private\nRS2:{")]).invalid).toBe(1);
  expect(run([entry("a")], [{ ...request, listing: "other" }]).missing).toBe(1);
  expect(run([entry("a")], [{ ...request, message: 0 }]).unknownSummary).toBe(
    1,
  );
  expect(run([entry("a")], [request], 10).overLimit).toBe(1);
  expect(
    run([entry("a"), entry("b")], [request, { ...request, batch: "b" }])
      .summaryReceipts,
  ).toBe(0);
});
