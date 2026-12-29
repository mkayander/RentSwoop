import { test, expect } from "vitest";
import { quality } from "../scripts/journal-quality.ts";
import { planJournal } from "../scripts/journal-plan.ts";
import { checkProfile, example, templates } from "../scripts/installation.ts";
const at = (n: number) => new Date(n * 60000).toISOString();
function fixture(): Parameters<typeof quality>[0] {
  const m = { provider: "demo", expectedCards: 3, received: at(1) };
  const base = { at: at(5), basis: "Live" as const };
  const rows = planJournal({
    rows: [],
    journalComplete: true,
    observations: [
      {
        ...base,
        mail: {
          ...m,
          position: 0,
          id: "1",
          outcome: "deferred",
          reason: "review",
        },
      },
      {
        ...base,
        at: at(6),
        mail: {
          ...m,
          position: 0,
          id: "1",
          outcome: "imported",
          reason: "read_back",
        },
      },
      {
        ...base,
        mail: {
          ...m,
          position: 1,
          id: "2",
          outcome: "duplicate",
          reason: "cross_post",
          unit: "demo:1",
        },
      },
      {
        ...base,
        mail: {
          ...m,
          position: 2,
          id: "3",
          outcome: "rejected",
          reason: "policy",
        },
      },
      {
        ...base,
        listing: "demo:1",
        facts: {
          publication: "active",
          check: "Verified",
          lease: "residential",
          fit: "yes",
          rent: 1000,
        },
      },
    ],
  });
  return {
    observed: [m],
    inventory: ["demo:1", "demo:2"],
    rows,
    mailComplete: true,
    journalComplete: true,
    inventoryComplete: true,
    start: at(0),
    now: at(60),
  };
}
test("a later decision closes one position, a cross-post counts once and fit expires", () => {
  const data = fixture();
  const r = quality(data);
  expect(r.totals).toMatchObject({
    decisions: 3,
    confirmedImports: 1,
    excluded: 1,
    duplicates: 1,
    units: 2,
  });
  expect(r.byProvider.demo).toEqual(r.totals);
  expect(r.suitability).toMatchObject({ assessed: 1, share: 1 });
  expect(r.retained).toBe(1);
  expect(JSON.stringify(r)).not.toContain("demo:1");
  expect(quality({ ...data, now: at(1500) }).suitability).toMatchObject({
    unknown: 1,
    share: null,
  });
  expect(
    quality({
      ...data,
      rows: data.rows.map((x) => ({ ...x, Basis: "Review" })),
    }),
  ).toMatchObject({
    totals: { confirmedImports: 0, reviewed: 3 },
    suitability: { assessed: 0, share: null },
  });
});
test("missing receipts, incomplete reads, partial digests and empty cohorts do not give false certainty", () => {
  const w = fixture();
  expect(quality({ ...w, rows: [] }).coverage).toMatchObject({
    unresolved: 1,
    byReason: { missing_event: 1 },
  });
  expect(quality({ ...w, observed: [] })).toMatchObject({
    unmatchedReceipts: 1,
    coverage: { status: "incomplete" },
    suitability: null,
  });
  expect(
    quality({ ...w, observed: [], rows: [] }).suitability?.share,
  ).toBeNull();
  expect(quality({ ...w, journalComplete: false })).toMatchObject({
    suitability: null,
    history: null,
    coverage: { status: "incomplete", unresolved: null },
  });
  expect(quality({ ...w, inventory: [] }).totals.unresolvedCards).toBe(2);
  expect(
    quality({ ...w, observed: [{ ...w.observed[0], expectedCards: 4 }] }),
  ).toMatchObject({
    totals: { missingCards: 1 },
    coverage: { unresolved: 1 },
    suitability: { share: null },
  });
  expect(() =>
    quality({ ...w, observed: [...w.observed, ...w.observed] }),
  ).toThrow(/Invalid/);
  expect(() =>
    planJournal({ rows: [], journalComplete: false, observations: [] }),
  ).toThrow(/Invalid/);
});
test("direct roles retain ownership and fail closed before filing", () => {
  const p = {
    ...example,
    rentalChecks: true,
    directJournal: true,
    archiveProcessedMail: true,
  };
  const [mail, review] = templates(checkProfile(p), {});
  expect(mail).toMatchObject({ event: p.mailFilter });
  expect(review).toMatchObject({ time: p.schedule });
  expect(mail.prompt).toContain("batch_modify_email");
  expect(review.prompt).toContain("journal:quality");
  expect(review.prompt).not.toContain("batch_modify_email");
  for (const { prompt } of [mail, review]) {
    expect(prompt).not.toContain("collection://");
    expect(prompt).toContain("journal_status mode direct");
    expect(prompt).toContain("journal_append with the expected revision");
    expect(prompt).toContain("journal_read matching all six fields");
    expect(prompt).toContain("keep mail in Inbox");
  }
  expect(() => checkProfile({ ...p, journal: "b".repeat(32) })).toThrow(
    /source/,
  );
  expect(() => checkProfile({ ...p, rentalChecks: false })).toThrow(/source/);
  expect(() => checkProfile({ ...p, mode: "base" })).toThrow(/source/);
  expect(() =>
    checkProfile({ ...p, directJournal: "true" as unknown as boolean }),
  ).toThrow(/profile/);
  expect(templates(example, {})[0].prompt).not.toContain("journal_status");
});
test("enabled journal retains the existing event filter, writer and reviewer", () => {
  const p = { ...example, rentalChecks: true, journal: "b".repeat(32) };
  const [mail, review] = templates(checkProfile(p), {});
  expect(mail.prompt).toContain(p.journal);
  expect(review.prompt).toContain("journal:quality");
  expect(mail).toMatchObject({ event: p.mailFilter });
  expect(() => checkProfile({ ...p, journal: p.parent })).toThrow(/source/);
  expect(() => checkProfile({ ...p, rentalChecks: false })).toThrow(/source/);
});

test("search discoveries enter the same cohort only once and a missing assessment remains unknown", () => {
  const w = fixture();
  const observations = [
    {
      listing: "other:9",
      at: at(10),
      basis: "Live" as const,
      facts: { rent: 1000, channel: "search" as const },
    },
  ];
  const inserts = planJournal({ ...w, observations });
  w.rows.push(...inserts);
  w.inventory.push("other:9");
  expect(planJournal({ ...w, observations })).toEqual([]);
  expect(quality(w)).toMatchObject({
    searchDiscoveries: 1,
    mailHomes: 1,
    retained: 2,
    suitability: { assessed: 1, unknown: 1 },
  });
});
test("an importer replay cannot silently convert a proven import to a duplicate", () => {
  const w = fixture();
  const replay = planJournal({
    ...w,
    observations: [
      {
        basis: "Live",
        at: at(61),
        mail: {
          ...w.observed[0],
          position: 0,
          id: "1",
          outcome: "duplicate",
          reason: "repeat",
        },
      },
    ],
  });
  expect(replay).toEqual([]);
});
