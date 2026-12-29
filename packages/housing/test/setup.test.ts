import { test, expect } from "vitest";
import { previewDraft, parseDraft } from "../src/setup.ts";
const draft = {
  version: 1,
  areas: ["L'Hospitalet", "Район 1"],
  zone: "Europe/Madrid",
  budget: 1300,
  officeMinutes: 40,
  beachMinutes: null,
  language: "ru",
  requirePets: true,
  mode: "automated",
};
test("private draft matches real housing rules and retains disabled limits", () => {
  const { profile, examples } = previewDraft(draft);
  expect(examples.map((e) => e.result)).toEqual([
    "matched",
    "over_budget",
    "pets_forbidden",
  ]);
  expect(profile.policy).toMatchObject({
    language: "ru",
    earlyBudget: 1300,
    earlyBeachMinutes: null,
  });
  const english = {
    ...draft,
    requirePets: false,
    language: "en",
    mode: "base",
  };
  expect(previewDraft(english).examples[2].result).toBe("office_too_far");
  expect(
    previewDraft({ ...english, officeMinutes: null, beachMinutes: 10 })
      .examples[2].result,
  ).toBe("beach_too_far");
});
test("incomplete, contradictory or credential-bearing drafts cannot grant rights", () => {
  for (const patch of [
    { version: 0 },
    { areas: [] },
    { areas: ["A", "a"] },
    { areas: ["ab\n"] },
    { areas: ["a,b"] },
    { officeMinutes: undefined },
    { beachMinutes: -1 },
    { budget: 0 },
    { budget: "EUR" },
    { language: "xx" },
    { zone: "Unknown/Zone" },
    { requirePets: "no" },
    { mode: "other" },
    { rights: true },
    { token: "sensitive" },
    { account: "1" },
  ])
    expect(() => parseDraft({ ...draft, ...patch })).toThrow(
      /draft|areas|budget|minutes|choices|zone/i,
    );
  expect(() => parseDraft({})).toThrow(
    /draft|areas|budget|minutes|choices|zone/i,
  );
});

test("lowest accepted budget and disabled limits survive the handoff", () => {
  const input = {
    ...draft,
    budget: 1,
    officeMinutes: null,
    beachMinutes: null,
  };
  const { profile, examples } = previewDraft(input);
  expect(profile.policy).toMatchObject({
    budget: 1,
    earlyBudget: 1,
    officeMinutes: null,
    beachMinutes: null,
    earlyBeachMinutes: null,
  });
  expect(examples.map((x) => x.result)).toEqual([
    "matched",
    "over_budget",
    "pets_forbidden",
  ]);
});
