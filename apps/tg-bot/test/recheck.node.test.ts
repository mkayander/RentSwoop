import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { rank } from "@rentswoop/housing/ranking";
import { defaultPolicy } from "@rentswoop/housing";
import { recheck } from "../scripts/recheck.ts";
import { assistant } from "../scripts/assistant.ts";
const now = Date.parse("2026-03-07"),
  since = now - 7 * 86400000;
const rows = rank(
  Array.from("abcdef12", (k, i) => ({
    id: k.repeat(32),
    url: "https://example.test/" + k,
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.test/" + k },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + k }] },
      "First seen": { date: { start: "2026-03-06" } },
      Stage: { select: { name: i ? "New" : "Shortlist" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 1200 },
    },
  })),
  defaultPolicy,
  now,
  "Rating",
);
test("two bounded passes keep actionable findings through replay and partial coverage", () => {
  const busy = new Set(["2".repeat(32)]);
  const run = (input: unknown = {}, complete = true) =>
    recheck(rows, since, now, busy, complete, 8, true, input);
  expect(run().plan?.[0].page).toBe("a".repeat(32));
  const observations = [
    { rent: 1100.01 },
    { rent: 1300 },
    { restriction: "pets" },
    { notice: "suspicious", rent: undefined },
    { destination: "search" },
    { status: 403 },
    { observedId: "demo:other" },
  ].map((v, i) => {
    const k = "abcdef1"[i];
    return {
      providerId: "demo:" + k,
      page: k.repeat(32),
      observedId: "demo:" + k,
      rental: true,
      areaMatches: true,
      layoutMatches: true,
      rent: 1200,
      destination: "detail",
      status: 200,
      observed: new Date(now).toISOString(),
      ...v,
    };
  });
  const first = run({ observations });
  expect(first).toMatchObject({
    skipped: 1,
    requests: 7,
    reviewed: 7,
    unknown: 3,
    changes: { new: 7 },
  });
  expect(first.findings?.map((f) => f.kind)).toEqual([
    "suspicious",
    "terms",
    "terms",
    "terms",
    "ambiguous",
    "redirect",
    "blocked",
  ]);
  expect(first.findings?.[1].facts).toMatchObject({
    costs: { price: { old: 120000, rent: 110001, delta: -9999 } },
  });
  expect(run({ observations, previous: first })).toMatchObject({
    changes: { new: 0, open: 7 },
    avoided: 7,
    backlog: 0,
  });
  expect(run({ previous: first }, false)).toMatchObject({
    changes: { resolved: 0, open: 7 },
  });
  expect(() =>
    run({ observations: [observations[0], observations[0]] }),
  ).toThrow("Duplicate observation");
});
test("CLI withholds references by default", async () => {
  expect((await assistant(["recheck"], now)).recheck?.plan).toBeUndefined();
  expect(
    (await assistant(["recheck", "--details"], now)).recheck?.plan,
  ).toHaveLength(1);
});

const instant = (seconds: number) =>
  new Date(now + seconds * 1000).toISOString();
const detail = (seconds: number, patch = {}) => ({
  page: "a".repeat(32),
  providerId: "demo:a",
  observedId: "demo:a",
  observed: instant(seconds),
  status: 200,
  destination: "detail",
  rent: 1200,
  areaMatches: true,
  layoutMatches: true,
  rental: true,
  ...patch,
});
const review = (
  seconds: number,
  previous?: unknown,
  observations: unknown[] = [],
  complete = true,
) =>
  recheck(rows, since, now + seconds * 1000, new Set(), complete, 8, true, {
    previous,
    observations,
  });
const first429 = detail(0, { status: 429, retryAfterSeconds: 300 });
const due = (s: number, previous: unknown) =>
  review(s, previous).plan?.some((p) => p.providerId === "demo:a");

test("retry deadlines belong to the exact key, and survive replay and omitted or reset counters", () => {
  const first = review(0, undefined, [first429]);
  expect(first.findings).toMatchObject([
    { retryAfter: now + 300000, access: { attempt: 1 } },
  ]);
  expect(review(1, first, [first429])).toMatchObject({
    reviewed: 0,
    premature: 0,
    changes: { open: 1 },
  });
  for (const s of [1, 299]) {
    expect(review(s, first, [detail(s)])).toMatchObject({
      reviewed: 0,
      premature: 1,
      changes: { resolved: 0 },
      backlog: 7,
    });
    expect(due(s, first)).toBe(false);
  }
  expect(due(300, first)).toBe(true);
  expect(review(300, first, [detail(300)])).toMatchObject({
    changes: { resolved: 1 },
    findings: [{ kind: "published" }],
  });
  for (const attempt of [undefined, 1, 2]) {
    const second = review(300, first, [detail(300, { attempt, status: 503 })]);
    expect(second.findings).toMatchObject([
      { access: { attempt: 2 }, next: "stop_manual_review" },
    ]);
    expect(due(360, second)).toBe(false);
    expect(review(361, second, [detail(361)]).changes.resolved).toBe(0);
  }
  const short = review(0, undefined, [
    detail(0, { status: 0, retryAfterSeconds: 1 }),
  ]);
  expect(due(59, short)).toBe(false);
  expect(due(60, short)).toBe(true);
  expect(() => review(-1, first)).toThrow("Invalid previous report");
  expect(() => review(0, first, [detail(1)])).toThrow("Invalid observation");
  const other = { ...rows.find((x) => x.id === "demo:a")!, id: "other:a" };
  expect(
    recheck([other], since, now, new Set(), true, 1, true, { previous: first })
      .plan,
  ).toMatchObject([{ providerId: "other:a" }]);
});

test("inconclusive stops never infer withdrawal or erase material evidence", () => {
  for (const [patch, kind] of [
    [{ status: 403 }, "blocked"],
    [{ status: 401 }, "blocked"],
    [{ destination: "challenge" }, "blocked"],
    [{ destination: "search" }, "redirect"],
    [{ destination: "copy" }, "copy"],
    [{ status: 404 }, "ambiguous"],
  ] as const) {
    const first = review(0, undefined, [detail(0, patch)]);
    expect(first.findings).toMatchObject([
      { kind, next: "stop_manual_review" },
    ]);
    expect(review(1, first, [detail(1)])).toMatchObject({
      reviewed: 0,
      changes: { open: 1, resolved: 0 },
    });
    expect(due(86401, first)).toBe(false);
  }
  const terms = review(0, undefined, [detail(0, { rent: 1400 })]);
  const later = review(1, terms, [detail(1, { status: 429 })]);
  expect(later.findings).toMatchObject([
    { kind: "terms", access: { attempt: 1 } },
  ]);
  const second = review(61, later, [detail(61, { status: 408 })]);
  expect(second.findings).toMatchObject([
    { kind: "terms", access: { attempt: 2 } },
  ]);
  expect(due(121, second)).toBe(false);
});

test("partial coverage and cooldowns cannot discard safety, including for a missing page", () => {
  const first = review(0, undefined, [first429]);
  const warning = detail(1, { rent: undefined, notice: "warning" });
  const partial = recheck([], since, now + 1000, new Set(), false, 1, true, {
    previous: first,
    observations: [warning],
  });
  expect(partial).toMatchObject({
    do_not_contact: 1,
    findings: [{ next: "do_not_contact" }],
  });
  const blocked = review(2, partial, [detail(2, { status: 403 })]);
  expect(blocked.recovery).toMatchObject([
    { next: "do_not_contact", reason: "http_403" },
  ]);
  expect(review(300, blocked, [detail(300)])).toMatchObject({
    do_not_contact: 1,
    changes: { resolved: 0 },
  });
});

test("unversioned detailed reports preserve stops and partial reads preserve attempt bounds", () => {
  const first = review(0, undefined, [first429]);
  const legacy = {
    ...first,
    historyVersion: undefined,
    findings: first.findings!.map((f) => ({
      ...f,
      access: undefined,
      next: "respect_backoff",
    })),
  };
  expect(due(299, legacy)).toBe(false);
  const partial = review(300, legacy, [detail(300, { status: 503 })], false);
  expect(partial.findings).toMatchObject([
    { next: "stop_manual_review", access: { attempt: 2 } },
  ]);
  expect(due(360, partial)).toBe(false);
  expect(() =>
    review(300, {
      ...first,
      findings: [{ ...first.findings![0], next: "do_not_contact" }],
    }),
  ).toThrow("Invalid previous report");
});

test("verify honors the exact private recheck report, provider stops and retry windows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "plan-"));
  try {
    const path = join(dir, "report.json");
    const observations = [429, 403].map((status, i) => ({
      page: String(i).repeat(32),
      providerId: "demo:" + i,
      status,
      destination: "detail",
      observed: new Date(now).toISOString(),
    }));
    const report = recheck([], since, now, new Set(), true, 5, true, {
      observations,
    });
    await writeFile(path, JSON.stringify(report));
    const run = (time: number) =>
      assistant(["verify", "--file", path, "--details"], time);
    const preview = await run(now);
    expect(preview.verificationPlan).toMatchObject({
      history: "supplied",
      reasons: { restricted: 1, delayed: 1 },
    });
    expect(preview.selected).toBe(0);
    expect((await run(now + 60000)).items?.map((x) => x.id)).toEqual([
      "demo:0",
    ]);
    await writeFile(path, JSON.stringify({ ...report, complete: false }));
    expect((await run(now + 60000)).verificationPlan).toMatchObject({
      complete: false,
      priorities: 0,
    });
    await writeFile(path, JSON.stringify({ historyVersion: 2 }));
    await expect(run(now)).rejects.toThrow("Invalid previous report");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
