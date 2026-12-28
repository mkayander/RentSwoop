import { expect, test } from "vitest";
import { recover, recoveryStart } from "../scripts/mail-recovery.ts";
import { planJournal } from "../scripts/journal-plan.ts";
const at = (n: number) => new Date(1800000000000 + n * 60000).toISOString();
function sample(): Parameters<typeof recover>[0] {
  const m = { provider: "fotocasa", received: at(1), expectedCards: 2 };
  const rows = planJournal({
    rows: [],
    journalComplete: true,
    observations: [
      {
        basis: "Live",
        at: at(3),
        mail: {
          ...m,
          id: "1",
          position: 0,
          outcome: "imported",
          reason: "read_back",
        },
      },
    ],
  });
  return {
    now: at(31),
    since: at(0),
    start: at(-3000),
    inventory: ["fotocasa:1"],
    rows,
    observed: [{ ...m, ids: ["1", "2"], processed: true, inbox: false }],
    mailComplete: true,
    journalComplete: true,
    inventoryComplete: true,
  };
}
test("resume only missing positions after grace, including archived mail", () => {
  const w = sample();
  expect(recover({ ...w, now: at(30) }).inFlight).toBe(1);
  expect(recover(w).work[0].positions).toEqual([
    { position: 1, action: "screen" },
  ]);
  w.inventory.push("fotocasa:2");
  expect(recover(w).work[0].positions).toEqual([
    { position: 1, action: "reconcile" },
  ]);
  w.rows.push(
    ...planJournal({
      rows: w.rows,
      journalComplete: true,
      observations: [
        {
          basis: "Live",
          at: at(30),
          mail: {
            provider: "fotocasa",
            received: at(1),
            expectedCards: 2,
            id: "2",
            position: 1,
            outcome: "duplicate",
            reason: "repeat",
          },
        },
      ],
    }),
  );
  w.observed[0].processed = false;
  expect(recover(w).work[0].action).toBe("file");
  w.observed[0].processed = true;
  expect(recover(w)).toMatchObject({
    work: [],
    complete: 1,
    checkpoint: w.now,
  });
});
test("holds collisions, identity drift, incomplete windows and unconfirmed writes", () => {
  const w = sample(),
    m = w.observed[0];
  for (const observed of [
    [m, m],
    [{ ...m, ids: ["3", "2"] }],
    [{ ...m, expectedCards: undefined }],
  ]) {
    expect(recover({ ...w, observed }).work[0].action).toBe("review");
  }
  expect(recover({ ...w, inventory: [] }).work[0].action).toBe("review");
  for (const change of [
    { mailComplete: false },
    { start: at(0) },
    { journalComplete: false },
    { inventoryComplete: false },
    { observed: [] },
  ]) {
    expect(recover({ ...w, ...change })).toMatchObject({
      incomplete: true,
      checkpoint: w.since,
      work: [],
    });
  }
  expect(recoveryStart(at(4000), at(0), at(10))).toBe(at(-20));
  expect(
    recover({ ...w, observed: [m, { ...m, received: at(-1) }] }).historical,
  ).toBe(1);
});
