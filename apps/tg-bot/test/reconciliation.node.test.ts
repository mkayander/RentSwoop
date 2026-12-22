import { expect, test, vi } from "vitest";
import {
  ReadFailure,
  rehearsal,
  type Candidate,
  type RecordView,
  type Simulation,
} from "../scripts/reconciliation.ts";

function item(id: number): Candidate {
  return {
    providerId: "demo:" + id,
    url: "https://demo.example/" + id,
    rent: 900,
  };
}
function row(id: number): RecordView {
  return {
    ...item(id),
    page: "AA-" + id,
    note: "private",
    firstSeen: "2026-01-01",
  };
}
function fixture(rows = [row(1), row(2)]) {
  const adapter = {
    source: "synthetic",
    now: vi.fn<Simulation["now"]>(() => 0),
    checkSchema: vi.fn<Simulation["checkSchema"]>(),
    list: vi.fn<Simulation["list"]>((cursor?: string) => ({
      rows: cursor ? rows.slice(1) : rows.slice(0, 1),
      more: !cursor && rows.length > 1,
      next: !cursor && rows.length > 1 ? "second" : undefined,
    })),
    get: vi.fn<Simulation["get"]>((page: string) =>
      rows.find((r) => r.page === page),
    ),
    simulate: vi.fn<Simulation["simulate"]>(
      (entry: Candidate, prior?: RecordView) => {
        if (prior) {
          rows.find((r) => r.page === prior.page)!.rent = entry.rent;
          return prior.page;
        }
        const created = { ...row(rows.length + 1), ...entry };
        rows.push(created);
        return created.page;
      },
    ),
  } satisfies Simulation;
  return { adapter, rows };
}

test("pause before page two, resume once, retain human edits, verify one change and replay", () => {
  const { adapter, rows } = fixture();
  const original = adapter.list.getMockImplementation()!;
  adapter.list.mockImplementationOnce(original).mockImplementationOnce(() => {
    throw new ReadFailure("allowance", 5000);
  });
  const plan = rehearsal(adapter);
  const batch = [
    {
      ...item(2),
      providerId: "DEMO:2",
      url: item(2).url + "?utm_source=abc#top",
    },
    { ...item(1), rent: 950 },
    item(3),
  ];
  expect(plan.run(batch)).toMatchObject({
    attempted: 0,
    deferred: 3,
    gap: "allowance",
    pages: 1,
    retryAt: 5000,
    complete: false,
  });
  rows[0].note = "manual edit";
  adapter.now.mockReturnValue(4999);
  expect(plan.run(batch).deferred).toBe(3);
  adapter.now.mockReturnValue(5000);
  const report = plan.run(batch);
  expect(report).toMatchObject({
    attempted: 1,
    confirmed: 1,
    conflicting: 1,
    unchanged: 1,
    pages: 2,
    ageMs: 5000,
    complete: true,
  });
  expect(JSON.stringify(report)).not.toMatch(
    /private|demo|second|AA-|synthetic/,
  );
  expect(plan.run(batch)).toMatchObject({
    attempted: 0,
    unchanged: 2,
    conflicting: 1,
  });
  expect(adapter.checkSchema).toHaveBeenCalledTimes(1);
  expect(adapter.list.mock.calls).toEqual([
    [undefined],
    ["second"],
    ["second"],
  ]);
  expect(adapter.simulate.mock.calls).toEqual([[item(3), undefined]]);
  expect(rows[0]).toEqual({ ...row(1), note: "manual edit" });
});
test("reads scale with pages and changes, preserving First seen and notes", () => {
  const { adapter, rows } = fixture();
  const batch = [
    ...Array<Candidate>(100).fill(item(2)),
    { ...item(1), rent: 950 },
  ];
  expect(rehearsal(adapter).run(batch)).toMatchObject({
    confirmed: 1,
    unchanged: 100,
  });
  expect(adapter.get).toHaveBeenCalledTimes(2);
  expect(adapter.list).toHaveBeenCalledTimes(2);
  expect(rows[0]).toEqual({ ...row(1), rent: 950 });
});
test("complete empty inventory and lost create response require a fresh scan before replay", () => {
  const { adapter, rows } = fixture([]);
  const plan = rehearsal(adapter);
  expect(plan.run([])).toMatchObject({ complete: true, pages: 1 });
  const create = adapter.simulate.getMockImplementation()!;
  adapter.simulate.mockImplementationOnce((entry) => {
    create(entry);
    throw new Error("private");
  });
  expect(plan.run([item(1), item(1)])).toMatchObject({
    attempted: 1,
    uncertain: 1,
    deferred: 1,
    complete: false,
  });
  expect(plan.run([item(1)]).deferred).toBe(1);
  expect(rehearsal(adapter).run([item(1)])).toMatchObject({
    unchanged: 1,
    attempted: 0,
  });
  expect(rows).toHaveLength(1);
});
test("lost update receipt can be verified by page ID", () => {
  const { adapter } = fixture();
  const update = adapter.simulate.getMockImplementation()!;
  adapter.simulate.mockImplementationOnce((entry, prior) => {
    update(entry, prior);
    throw new Error();
  });
  expect(rehearsal(adapter).run([{ ...item(1), rent: 950 }]).confirmed).toBe(1);
});
test.each([undefined, "loop"])("rejects bad cursor %s", (next) => {
  const { adapter } = fixture();
  adapter.list.mockReturnValue({ rows: [], more: true, next });
  expect(rehearsal(adapter).run([item(3)])).toMatchObject({
    gap: "cursor",
    deferred: 1,
  });
});
test("source, page cap, and stale snapshots block operations", () => {
  const { adapter } = fixture();
  expect(rehearsal(adapter, 1).run([item(2)]).gap).toBe("cap");
  const plan = rehearsal(adapter);
  plan.run([]);
  adapter.source = "other";
  expect(plan.run([item(3)]).gap).toBe("source");
  const older = rehearsal(adapter);
  adapter.now.mockReturnValue(900000);
  expect(older.run([item(3)]).gap).toBe("stale");
  expect(adapter.simulate).not.toHaveBeenCalled();
});
test.each(["timeout", "throttle", "permission", "schema"] as const)(
  "bounds retries after %s",
  (reason) => {
    const { adapter } = fixture();
    adapter.list.mockImplementation(() => {
      throw new ReadFailure(reason);
    });
    const plan = rehearsal(adapter);
    for (let i = 0; i < 5; i++) {
      adapter.now.mockReturnValue(i * 5000);
      expect(plan.run([item(2), item(3)])).toMatchObject({
        deferred: 2,
        gap: reason,
      });
    }
    expect(adapter.list).toHaveBeenCalledTimes(
      reason === "permission" || reason === "schema" ? 1 : 3,
    );
  },
);
test("page collisions, duplicate IDs and disagreeing keys are quarantined", () => {
  const { adapter } = fixture([
    row(1),
    { ...row(2), page: "aa1" },
    row(3),
    { ...row(4), providerId: "demo:3" },
    row(5),
  ]);
  expect(
    rehearsal(adapter).run([
      item(1),
      item(2),
      item(3),
      item(4),
      { ...item(6), url: item(5).url },
    ]),
  ).toMatchObject({ conflicting: 5, conflicts: 2, attempted: 0 });
});
test("an unknown allowance reset blocks further queries", () => {
  const { adapter } = fixture();
  adapter.list.mockImplementation(() => {
    throw new ReadFailure("allowance");
  });
  const plan = rehearsal(adapter);
  plan.run([]);
  adapter.now.mockReturnValue(120000);
  expect(plan.run([item(3)])).toMatchObject({
    gap: "allowance",
    deferred: 1,
    retryAt: undefined,
  });
  expect(adapter.list).toHaveBeenCalledTimes(1);
});
test("wrong verification page stops the whole batch", () => {
  const { adapter } = fixture();
  adapter.get.mockReturnValueOnce({ ...row(3), page: "different" });
  const plan = rehearsal(adapter);
  expect(plan.run([item(3), item(4)])).toMatchObject({
    uncertain: 1,
    confirmed: 0,
    deferred: 1,
    complete: false,
  });
  expect(adapter.simulate).toHaveBeenCalledTimes(1);
});
