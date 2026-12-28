import { expect, test } from "vitest";
import { record, ordered, type Entry } from "../scripts/rental-journal.ts";
const Observed = "2026-02-01T00:00:00.000Z";
const row: Entry = {
  Event: "M/demo_0/0/" + Observed,
  Kind: "Mail",
  Subject: "demo_0",
  Basis: "Review",
  Observed,
  Detail: JSON.stringify({
    provider: "demo",
    received: new Date(0).toISOString(),
    position: 0,
    id: "1",
    expectedCards: 1,
    outcome: "duplicate",
    reason: "repeat",
  }),
};
test("read back an interrupted import before retrying and reject conflicting identities", async () => {
  const rows: Entry[] = [];
  const store = {
    read: async () => ({ rows, complete: true }),
    append: async (values: Entry[]) => {
      rows.push(...values);
      throw Error("lost");
    },
  };
  await expect(record(store, [row])).rejects.toThrow("lost");
  expect(await record(store, [row])).toEqual({ added: 0, verified: 1 });
  await expect(record(store, [{ ...row, Basis: "Live" }])).rejects.toThrow(
    /Invalid/,
  );
  await expect(
    record({ ...store, read: async () => ({ complete: false, rows }) }, [row]),
  ).rejects.toThrow(/Invalid/);
  await expect(
    record(
      {
        ...store,
        read: async () => ({ complete: true, rows: [] }),
        append: async () => {},
      },
      [row],
    ),
  ).rejects.toThrow(/Invalid/);
  expect(rows).toHaveLength(1);
});
test("reject private fields, invalid positions and keys, decode connector escapes", () => {
  for (const patch of [
    { body: "mail" },
    { position: 1 },
    { id: "bad/identifier" },
    { reason: "wrong" },
    { expectedCards: 0 },
  ]) {
    expect(() =>
      ordered([
        {
          ...row,
          Detail: JSON.stringify({ ...JSON.parse(row.Detail), ...patch }),
        },
      ]),
    ).toThrow(/Invalid/);
  }
  expect(() => ordered([{ ...row, Event: "fake" }])).toThrow(/Invalid/);
  expect(
    ordered([
      {
        ...row,
        Subject: "demo\\_0",
        Detail: row.Detail.replace("{", "\\{").replace("}", "\\}"),
      },
    ]),
  ).toEqual(ordered([row]));
});
test("an identical card on a later retry is a no-op, a changed identity needs review", async () => {
  const { planDecision } = await import("../scripts/rental-journal.ts");
  const next = {
    ...row,
    Observed: "2026-03-01T00:00:00.000Z",
    Event: row.Event.replace("02-01", "03-01"),
  };
  expect(planDecision([row], next)).toEqual([]);
  expect(() =>
    planDecision([row], {
      ...next,
      Detail: next.Detail.replace('"id":"1"', '"id":"2"'),
    }),
  ).toThrow(/Invalid/);
});
