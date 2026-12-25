import { expect, test } from "vitest";
import {
  reconcileTerms,
  type TermInput,
  type TermObservation,
} from "../src/terms.ts";

const primary = { page: "a".repeat(32), providerId: "demo:42" };
const alias = { page: "b".repeat(32), providerId: "other:42" };
const aliases = [{ ...alias, confirmed: true }];
const now = Date.parse("2026-03-07T12:00:00.000Z");
const at = (age = 0) => new Date(now - age).toISOString();
const silent: TermObservation = {
  ...primary,
  location: "description",
  observed: at(),
};
const ban: TermObservation = {
  ...silent,
  ...alias,
  location: "feature",
  pets: "forbidden",
  observed: at(1),
};
const allow: TermObservation = {
  ...silent,
  pets: "allowed",
  lease: "residential",
};
const seasonal: TermObservation = {
  ...silent,
  location: "title",
  lease: "seasonal",
};

function decide(observations: TermObservation[], requirePets = true) {
  return reconcileTerms(primary, { aliases, observations }, now, requirePets);
}

test("a confirmed alias excludes a home for a household with pets even when the primary is silent", () => {
  const result = decide([silent, ban]);
  expect(result).toMatchObject({
    pets: "forbidden",
    lease: "unknown",
    exclude: true,
    conflict: false,
    evidence: [{ ...ban, status: "published", current: true }],
  });
  expect(result.questions[0]).toMatch(/pet ban.*lifted/);
  expect(decide([silent, ban], false)).toMatchObject({
    pets: "forbidden",
    exclude: false,
    conflict: false,
  });
});

test("contradictions across portals and simultaneous contradictory claims survive reordering and replay", () => {
  const history = [allow, ban, { ...ban, pets: "allowed" } as const];
  const result = decide(history);
  expect(result).toMatchObject({
    pets: "conflict",
    lease: "residential",
    conflict: true,
    exclude: true,
  });
  expect(result.evidence).toHaveLength(4);
  expect(decide([ban, ...history.toReversed()])).toEqual(result);
  expect(decide([allow, ban], false)).toMatchObject({
    conflict: true,
    exclude: false,
  });
});

test("only explicit corrections in the same source, location and field supersede a restriction", () => {
  const original = { ...ban, lease: "seasonal" } as const;
  const correction = { ...ban, observed: at(), pets: "allowed" } as const;
  const result = decide([correction, original]);
  expect(result).toMatchObject({
    pets: "allowed",
    lease: "seasonal",
    exclude: true,
  });
  expect(result.evidence).toHaveLength(2);
  expect(
    decide([original, { ...correction, lease: "residential" }]),
  ).toMatchObject({
    pets: "allowed",
    lease: "residential",
    exclude: false,
    conflict: false,
    questions: [],
  });
  expect(
    decide([ban, { ...correction, location: "description" }]),
  ).toMatchObject({ pets: "conflict", exclude: true });
});

test("a seasonal title raises a question even alongside residential text, explicit seasonal-only contracts exclude", () => {
  const result = decide([seasonal, allow]);
  expect(result).toMatchObject({
    lease: "conflict",
    conflict: true,
    exclude: false,
  });
  expect(result.questions).toHaveLength(1);
  expect(result.questions[0]).toMatch(
    /renewable permanent-residence lease.*seasonal/,
  );
  expect(decide([seasonal])).toMatchObject({
    lease: "unknown",
    conflict: true,
    exclude: false,
  });
  expect(decide([{ ...seasonal, location: "description" }])).toMatchObject({
    lease: "seasonal",
    exclude: true,
  });
  expect(decide([])).toMatchObject({
    pets: "unknown",
    lease: "unknown",
    conflict: false,
    exclude: false,
    evidence: [],
  });
});

test("silence, an edited note and a blocked check cannot lift a ban or refresh it", () => {
  const edited = {
    ...silent,
    ...alias,
    location: "feature",
    note: "Pets now allowed",
  } as const;
  const blocked = { ...edited, status: "blocked" } as const;
  expect(decide([ban, edited])).toEqual(decide([ban]));
  expect(decide([blocked, ban])).toMatchObject({
    pets: "forbidden",
    exclude: true,
    evidence: [{ observed: ban.observed, status: "blocked" }],
  });
  expect(decide([{ ...ban, observed: at(86_400_001) }, edited])).toMatchObject({
    pets: "forbidden",
    conflict: true,
    exclude: false,
    evidence: [{ current: false }],
  });
  expect(decide([{ ...allow, observed: at(86_400_001) }])).toMatchObject({
    pets: "unknown",
    lease: "unknown",
  });
  expect(decide([{ ...allow, observed: at(86_400_000) }])).toMatchObject({
    pets: "allowed",
    lease: "residential",
  });
});

test("an unconfirmed match, another unit with the same address and price, and partial ID matches stay separate", () => {
  const otherUnit = {
    ...ban,
    page: "c".repeat(32),
    providerId: "other:43",
    address: "Demo 5",
    rent: 1000,
  };
  const home = { ...silent, address: "Demo 5", rent: 1000 };
  expect(
    reconcileTerms(
      primary,
      {
        aliases: [{ ...alias, confirmed: false }],
        observations: [
          home,
          ban,
          otherUnit,
          { ...ban, page: primary.page },
          { ...ban, providerId: primary.providerId },
        ],
      },
      now,
      true,
    ),
  ).toEqual(decide([]));
  expect(
    decide([
      home,
      otherUnit,
      { ...ban, page: primary.page },
      { ...ban, providerId: primary.providerId },
    ]),
  ).toEqual(decide([]));
});

test("a withdrawn alias cannot speak for an active listing or erase a prior restriction", () => {
  const withdrawal = { ...silent, ...alias, status: "withdrawn" } as const;
  const former = { ...allow, ...alias, observed: at(2) };
  expect(decide([former, withdrawal])).toMatchObject({
    pets: "unknown",
    lease: "unknown",
  });
  expect(decide([former, withdrawal, allow])).toMatchObject({
    pets: "allowed",
    lease: "residential",
    exclude: false,
    conflict: false,
  });
  expect(decide([ban, withdrawal, allow])).toMatchObject({
    pets: "conflict",
    exclude: false,
    conflict: true,
  });
  expect(decide([ban, withdrawal, allow])).toEqual(
    decide([allow, withdrawal, ban]),
  );
});

test("a failed retry after withdrawal cannot reactivate old terms", () => {
  const withdrawal = {
    ...silent,
    ...alias,
    observed: at(2),
    status: "withdrawn",
  } as const;
  const blocked = {
    ...withdrawal,
    observed: at(1),
    status: "blocked",
  } as const;
  const old = { ...ban, observed: at(3) };
  const history = [old, withdrawal, blocked];
  expect(decide(history)).toMatchObject({
    conflict: true,
    exclude: false,
    evidence: [{ status: "withdrawn", current: false }],
  });
  expect(decide(history.toReversed())).toEqual(decide(history));
  expect(
    decide([...history, { ...old, observed: at(), pets: "allowed" }]),
  ).toMatchObject({
    pets: "allowed",
    conflict: false,
    exclude: false,
  });
});

test.each([
  { page: "" },
  { providerId: "42" },
  { providerId: "other:" + "x".repeat(200) },
  { observed: at(-1) },
  { observed: "2026-02-31T00:00:00.000Z" },
  { observed: "2026-03-05" },
  { location: "note" },
  { status: "blocked" },
  { status: "withdrawn" },
  { status: "copy" },
  { pets: "yes" },
  { lease: "unknown" },
])("rejects malformed or ineligible evidence %j", (fields) => {
  expect(() => decide([{ ...allow, ...fields } as TermObservation])).toThrow(
    "Invalid term evidence",
  );
});

test.each([
  { aliases: [...aliases, ...aliases], observations: [] },
  { aliases: [{ ...primary, confirmed: true }], observations: [] },
  { aliases: [{ ...alias, confirmed: "yes" }], observations: [] },
  { aliases: null, observations: [] },
  {
    aliases: Array.from({ length: 101 }, (_, i) => ({
      ...alias,
      confirmed: true,
      providerId: "demo:" + i,
    })),
    observations: [],
  },
  { observations: Array.from({ length: 1001 }, () => ban) },
  { observations: null },
])("rejects ambiguous or unbounded input %#", (input) => {
  expect(() => reconcileTerms(primary, input as TermInput, now, true)).toThrow(
    "Invalid term evidence",
  );
});
