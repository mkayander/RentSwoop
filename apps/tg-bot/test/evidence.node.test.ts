import { afterEach, expect, test, vi } from "vitest";
import { loadEvidence } from "../src/evidence.ts";
afterEach(() => vi.unstubAllGlobals());
const e = {
  NOTION: "fake",
  NOTION_SOURCE: "homes",
  VERIFICATION_SOURCE: "queue",
};
const page = "a".repeat(32);
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const rows = [
  {
    id: page,
    url: "https://example.test",
    properties: { "Listing ID": rich("demo:1") },
  },
];
function record(batch: string, day = 1, state = "Done") {
  return {
    created_time: "2026-01-0" + day,
    properties: {
      Request: { title: [{ plain_text: batch + ":" + page }] },
      Batch: rich(batch),
      Apartment: rich(page),
      "Listing ID": rich("demo:1"),
      State: { select: { name: state } },
      Result: rich("Review " + batch),
    },
  };
}
test("discovers a unique queue, follows cursors and selects by request time", async () => {
  const source = { id: "queue", properties: record("a").properties };
  const fetch = vi
    .fn<(url: string, init: { body: string }) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({ results: [source], has_more: false }),
    )
    .mockResolvedValueOnce(
      Response.json({
        results: [record("new", 2)],
        has_more: true,
        next_cursor: "cursor",
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        results: [
          record("old"),
          record("pending", 3, "Working"),
          record("failed", 4, "Failed"),
        ],
        has_more: false,
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const report = await loadEvidence(
    { ...e, VERIFICATION_SOURCE: undefined },
    rows,
  );
  expect(report).toMatchObject({
    total: 4,
    pending: 1,
    invalid: 0,
    status: "ok",
  });
  expect(report.reviews.get(page)?.body).toBe("Review new");
  expect(fetch.mock.calls[2][0]).toContain("filter_properties=Batch");
  expect(JSON.parse(fetch.mock.calls[2][1].body).start_cursor).toBe("cursor");
});
test("rejects mismatched identities, duplicates and ambiguous timestamps", async () => {
  const badBatch = record("wrong");
  badBatch.properties.Batch = rich("other");
  const badPage = record("wrongPage");
  badPage.properties.Apartment = rich("b".repeat(32));
  const badListing = record("wrongID");
  badListing.properties["Listing ID"] = rich("demo:2");
  vi.stubGlobal("fetch", async () =>
    Response.json({
      results: [
        badBatch,
        badPage,
        badListing,
        record("dup"),
        record("dup"),
        record("sameTime"),
        record("sameTime2"),
        record("invalid", 2, "unexpected"),
      ],
      has_more: false,
    }),
  );
  const report = await loadEvidence(e, rows);
  expect(report.invalid).toBe(7);
  expect(report.reviews.size).toBe(0);
});
test("a broken cursor, ambiguous discovery, wrong binding or unavailable queue never applies partial evidence", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      results: [record("a")],
      has_more: true,
      next_cursor: "stuck",
    }),
  );
  expect((await loadEvidence(e, rows)).status).toBe("unavailable");
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [], has_more: false }),
  );
  for (const source of [undefined, "homes"])
    expect(
      (await loadEvidence({ ...e, VERIFICATION_SOURCE: source }, rows)).status,
    ).toBe("unavailable");
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 403 }));
  expect((await loadEvidence(e, rows)).reviews.size).toBe(0);
});

test("silent follow-ups cannot clear an earlier contract restriction", async () => {
  const older = record("first"),
    latest = record("second", 2);
  older.properties.Result = rich("Company only");
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [latest, older], has_more: false }),
  );
  expect((await loadEvidence(e, rows)).reviews.get(page)?.prior).toEqual([
    "company",
  ]);
});

test("counts all valid-key terminal formats privately, distinguishing a missing result from no queue", async () => {
  const results = [
    "Summary",
    'Summary\nRS1:{"r":[]}',
    'Summary\nRS2:{"r":[]}',
    "Summary\nRS2:{",
    "",
  ].map((body, i) => {
    const row = record("batch" + i, i + 1);
    row.properties.Result = rich(body);
    return row;
  });
  vi.stubGlobal("fetch", async () =>
    Response.json({ results, has_more: false }),
  );
  expect((await loadEvidence(e, rows)).formats).toEqual({
    legacy: 1,
    rs1: 1,
    rs2: 1,
    malformed: 1,
    missing: 1,
  });
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 503 }));
  expect((await loadEvidence(e, rows)).formats).toBeNull();
});

test("incomplete projection cannot masquerade as an empty queue", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: [{ properties: {} }], has_more: false }),
  );
  expect((await loadEvidence(e, rows)).status).toBe("unavailable");
});

test("request creation bounds freshness even for late completions or edits", async () => {
  const now = Date.parse("2026-01-04");
  const older = record("old"),
    latest = record("new", 3);
  older.properties.Result = rich(
    'Removed\nRS2:{"r":[],"original":{"rent":1200,"available":false}}',
  );
  latest.properties.Result = rich(
    'Open\nRS2:{"r":[],"original":{"rent":1200,"available":true}}',
  );
  const inventory = [
    {
      ...rows[0],
      properties: { ...rows[0].properties, Rent: { number: 1200 } },
    },
  ];
  vi.stubGlobal("fetch", async () =>
    Response.json({
      results: [
        { ...latest, last_edited_time: new Date(now).toISOString() },
        older,
      ],
      has_more: false,
    }),
  );
  for (const [time, held] of [
    [now, false],
    [now + 1, true],
    [now - 86400001, true],
  ] as const) {
    const snapshot = await loadEvidence(e, inventory, time);
    expect(snapshot.status === "ok" && snapshot.held(inventory[0])).toBe(held);
  }
  latest.created_time = "";
  expect((await loadEvidence(e, inventory, now)).invalid).toBe(1);
});

test("a timestamp tie preserves holds in either order without endorsing positive evidence", async () => {
  const safety = record("warning", 1, "Manual");
  safety.properties.Result = rich("Safety warning: stop");
  const withdrawn = record("withdrawn");
  withdrawn.properties.Result = rich(
    'Removed\nRS2:{"r":[],"original":{"rent":1200,"available":false}}',
  );
  const positive = record("fresh");
  positive.properties.Result = rich(
    'Available\nRS2:{"o":[15,20],"r":[],"original":{"rent":1200,"available":true}}',
  );
  const blocked = record("blocked", 1, "Blocked");
  const home = {
    ...rows[0],
    properties: { ...rows[0].properties, Rent: { number: 1200 } },
  };
  const read = async (results: ReturnType<typeof record>[]) => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ results, has_more: false }),
    );
    const evidence = await loadEvidence(e, [home], Date.parse("2026-01-02"));
    if (evidence.status !== "ok") throw Error("Expected a complete read");
    return evidence;
  };
  for (const [reason, tied] of [
    ["safety", [safety, blocked]],
    ["withdrawal", [withdrawn, positive]],
    ["both", [withdrawn, safety, positive]],
  ] as const) {
    for (const items of [[...tied], [...tied].reverse()]) {
      const snapshot = await read(items);
      expect(snapshot.reason(home)).toBe(reason);
      expect(snapshot.invalid).toBe(items.length - 1);
      const review = snapshot.reviews.get(page);
      expect(review?.estimates).toEqual({});
      expect(review?.original).toBeUndefined();
      expect(review?.body).toBe("");
    }
  }
  const later = { ...positive, created_time: "2026-01-02" };
  expect((await read([safety, blocked, later])).reason(home)).toBe("safety");
  expect((await read([withdrawn, blocked, later])).reason(home)).toBeNull();
});
