import { test, expect } from "vitest";
import { previewDraft } from "@rentswoop/housing/setup";
import {
  templates,
  hash,
  example,
  checkProfile,
  planner,
} from "../scripts/installation.ts";
import { schedulerStep } from "../scripts/install-scheduler.ts";

const draft = {
  version: 1,
  mode: "automated",
  areas: ["Centro"],
  budget: 1450,
  officeMinutes: 30,
  beachMinutes: null,
  language: "ru",
  zone: "Europe/Madrid",
  requirePets: true,
};
test("preference handoff leaves target, rights and checkpoint private, corrections invalidate approval", () => {
  function plan(input: unknown) {
    const profile = checkProfile({
      ...example,
      ...previewDraft(input).profile,
    });
    expect(profile.rights).toBe(false);
    expect(profile.account).toBe(example.account);
    const p = planner(profile, {
      target: "private",
      sources: {},
      verified: ["identity"],
    });
    p.step("identity", "reuse", "ready");
    p.step("database", "create", "create", async () => {});
    return p.result();
  }
  const original = plan(draft);
  expect(original.next).toBe("database");
  expect(original.approval).toBeTruthy();
  expect(plan(JSON.parse(JSON.stringify(draft)))).toEqual(original);
  expect(plan({ ...draft, budget: 1250 }).approval).not.toEqual(
    original.approval,
  );
  expect(() => plan({ ...draft, account: "wrong" })).toThrow(/draft/);
  expect(JSON.stringify(original)).not.toContain("Centro");
});

const now = 10000000;
const [mail, review] = templates(example, {});
const entry = {
  role: "mail",
  id: "a",
  installation: example.installation,
  configuredAt: now - 50,
  paused: false,
  digest: hash(mail),
  trigger: "gmail",
};
const audit = {
  version: 2,
  target: "house",
  complete: true,
  gmail: true,
  clock: true,
  inspectedAt: now,
  tasks: [entry],
};
const receipt = {
  id: "event",
  task: "a",
  trigger: "gmail",
  digest: hash(mail),
  at: now,
  success: true,
};
const state = (data: unknown, t = mail) =>
  schedulerStep(t, "house", data, now).details.state;
test("independent role capabilities, no silent fallback or duplicate creation", () => {
  expect(state(undefined)).toBe("limited");
  expect(state({ ...audit, gmail: false })).toBe("limited");
  expect(state({ ...audit, clock: false })).toBe("awaiting first run");
  expect(state({ ...audit, clock: false }, review)).toBe("limited");
  expect(state({ ...audit, target: "other" })).toBe("wrong target");
  expect(state({ ...audit, complete: false })).toBe("limited");
  expect(state({ ...audit, inspectedAt: 1 })).toBe("limited");
  expect(state({ ...audit, tasks: [entry, entry] })).toBe("ambiguous");
  expect(state({ ...audit, tasks: [{ ...entry, paused: true }] })).toBe(
    "paused",
  );
  expect(state({ ...audit, tasks: [] })).toBe("create");
  expect(state({ ...audit, tasks: [{ ...entry, digest: hash(review) }] })).toBe(
    "change",
  );
  expect(state([{ ...entry, observed: true }])).toBe("observed");
});
test("original successful receipts bind role, task and current configuration", () => {
  const observed = { ...entry, receipt };
  const timed = {
    ...entry,
    id: "b",
    role: "review",
    trigger: "clock",
    digest: hash(review),
  };
  const data = { ...audit, tasks: [observed, timed] };
  expect(state(data)).toBe("observed");
  expect(state(data, review)).toBe("awaiting first run");
  const clock = {
    ...receipt,
    id: "scheduled",
    task: "b",
    trigger: "clock",
    digest: hash(review),
  };
  expect(
    state(
      { ...audit, tasks: [observed, { ...timed, receipt: clock }] },
      review,
    ),
  ).toBe("observed");
  expect(state({ ...audit, tasks: [observed, { ...timed, receipt }] })).toBe(
    "ambiguous receipt",
  );
  for (const patch of [
    { at: now + 1 },
    { at: 1 },
    { success: false },
    { trigger: "manual" },
    { task: "b" },
    { digest: "old" },
  ]) {
    expect(
      state({
        ...audit,
        tasks: [
          { ...entry, observed: true, receipt: { ...receipt, ...patch } },
        ],
      }),
    ).toBe("awaiting first run");
  }
});
