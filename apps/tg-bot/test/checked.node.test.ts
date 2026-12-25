import type { Review } from "@rentswoop/housing/evidence";
import { test, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import { rank, shortlist } from "@rentswoop/housing/ranking";
import { checkedReport, readRun } from "../scripts/checked.ts";
import { assistant } from "../scripts/assistant.ts";

const observed = "2026-03-07T10:00:00.000Z";
const now = Date.parse(observed);
const policy = { ...defaultPolicy, requirePets: true, officeMinutes: 30 };
const context = {
  now,
  since: now - 86400000,
  policy,
  limit: 5,
  details: true,
  source: "fixture" as const,
  mode: "top",
  complete: true,
  busy: new Set<string>(),
};
const ref = (k: string) => ({ page: k.repeat(32), providerId: "demo:" + k });
function sample(k: string) {
  return {
    ...ref(k),
    observed,
    observedId: ref(k).providerId,
    rent: 1200,
    rental: true,
    areaMatches: true,
    layoutMatches: true,
    destination: "detail",
    status: 200,
  };
}
function home(k: string): Apartment {
  return {
    id: ref(k).page,
    url: "https://example.test/" + k,
    properties: {
      Apartment: { title: [{ plain_text: "Example" }] },
      URL: { url: "https://example.test/" + k },
      "Listing ID": { rich_text: [{ plain_text: ref(k).providerId }] },
      "First seen": { date: { start: observed } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Beds: { number: 3 },
      Rent: { number: 1200 },
      "Office transit": { number: k === "a" || k === "b" ? null : 24 },
      "Beach car": { number: 15 },
    },
  };
}
const rows = rank(Array.from("edcba", home), policy, now);
const input = (observations: unknown[]) => ({
  version: 1,
  startedAt: observed,
  observations,
});
const run = (obs: unknown[], ctx = context) =>
  checkedReport(rows, readRun(input(obs), now), ctx);

test("five current checks yield two qualifying homes, one borderline and two holds in stable identity order", () => {
  const obs = [
    { ...sample("b"), estimates: { office: { car: [20, 35] } } },
    { ...sample("c"), notice: "suspicious", rent: undefined, status: 410 },
    { ...sample("d"), destination: "search" },
    sample("e"),
    {
      ...sample("a"),
      estimates: { office: { car: [20, 35], transit: [15, 25] } },
    },
  ];
  const before = structuredClone(rows);
  const result = run(obs);
  expect(run(obs.reverse())).toEqual(result);
  expect(result).toMatchObject({
    returned: 2,
    shortfall: 3,
    borderlineCount: 1,
    unverifiedCount: 2,
    ranked: [
      { providerId: "demo:e", routes: { office: { confidence: "measured" } } },
      {
        providerId: "demo:a",
        publication: "published",
        contact: "hold",
        moveIn: "unknown",
        pets: "unknown",
        observed,
        costs: { currency: "EUR" },
        routes: { office: { confidence: "run_estimate", status: "within" } },
      },
    ],
    borderline: [{ providerId: "demo:b", reasons: ["office_borderline"] }],
    unverified: [
      {
        providerId: "demo:c",
        publication: "suspicious",
        contact: "do_not_contact",
      },
      { providerId: "demo:d", publication: "redirect" },
    ],
  });
  expect(run(obs, { ...context, limit: 1 })).toMatchObject({
    qualified: 2,
    returned: 1,
    shortfall: 0,
  });
  expect(rows).toEqual(before);
  expect(shortlist(rows)).toHaveLength(5);
  expect(
    JSON.stringify(run(obs, { ...context, details: false })),
  ).not.toContain("demo:");
});

test("incomplete coverage, busy queue, missing journeys and exact mismatches fail closed", () => {
  expect(run([sample("a")]).reasons).toEqual({ office_unknown: 1 });
  expect(run([sample("d")], { ...context, complete: false })).toMatchObject({
    returned: 0,
    shortfall: null,
    reasons: { incomplete_coverage: 1 },
  });
  expect(
    run([sample("d")], { ...context, busy: new Set([ref("d").page]) }).reasons,
  ).toEqual({ review_in_progress: 1 });
  for (const [changes, reason] of [
    [{ observedId: "other:d" }, "identity_mismatch"],
    [{ rent: 1210 }, "price_changed"],
    [{ areaMatches: false }, "ambiguous"],
    [{ layoutMatches: false }, "ambiguous"],
    [{ rental: false }, "ambiguous"],
    [{ status: 403 }, "blocked"],
    [{ status: 503 }, "transient"],
    [{ notice: "withdrawn" }, "withdrawn"],
    [{ parking: 20 }, "verify_parking"],
    [{ fees: 12 }, "verify_fees"],
    [{ restriction: "lease" }, "lease"],
  ] as const) {
    const result = run([{ ...sample("d"), ...changes }]);
    expect(result.returned).toBe(0);
    expect(result.reasons[reason]).toBe(1);
  }
});

test("the same decision excludes a confirmed alias ban from both picks and explanations", () => {
  const alias = { ...ref("f"), confirmed: true };
  const terms = {
    aliases: [alias],
    observations: [
      { ...alias, observed, location: "feature", pets: "forbidden" },
    ],
  };
  const d = { ...sample("d"), terms };
  const result = run([d, sample("e")]);
  expect(result.ranked?.map((x) => x.providerId)).toEqual(["demo:e"]);
  expect(result.unverified?.[0]).toMatchObject({
    pets: "forbidden",
    terms: { exclude: true, evidence: [{ providerId: "demo:f" }] },
    contact: "hold",
  });
  expect(() => run([d, sample("f")])).toThrow("Overlapping homes");
  expect(
    run([
      { ...d, terms: { ...terms, aliases: [{ ...alias, confirmed: false }] } },
    ]).returned,
  ).toBe(1);
});

test("reject malformed, stale, oversized, duplicate and reassigned observations", () => {
  const s = sample("a");
  for (const changes of [
    { areaMatches: "true" },
    { moveInDate: "2026-02-31" },
    { observed: "2026-03-07T09:59:59.000Z" },
    { observed: "2026-03-07T10:01:00.000Z" },
    { estimates: { office: { car: [25, 10] } } },
    { estimates: { unknown: {} } },
    { page: ref("e").page },
    { providerId: "demo:b" },
    { rentMatches: true },
  ])
    expect(() => run([{ ...s, ...changes }])).toThrow(/Invalid|Refresh/);
  expect(() => run([s, s])).toThrow("Overlapping homes");
  expect(() => run(Array(51).fill(s))).toThrow("Invalid observation run");
  expect(() =>
    readRun({ ...input([]), startedAt: "2026-03-03T10:00:00.000Z" }, now),
  ).toThrow("Invalid observation run");
});

test("CLI uses only the supplied checks for top, compare and recommend and hides private evidence by default", async () => {
  const dir = mkdtempSync(join(tmpdir(), "checked-"));
  try {
    const file = join(dir, "run.json");
    const terms = {
      observations: [
        { ...ref("0"), observed, location: "description", lease: "seasonal" },
      ],
    };
    writeFileSync(
      file,
      JSON.stringify(
        input([
          { ...sample("0"), terms },
          { ...sample("1"), rent: 1550 },
        ]),
      ),
    );
    for (const mode of ["top", "compare", "recommend"]) {
      const args = [mode, "--file", file];
      const report = await assistant([...args, "--details"], now);
      expect(report.checked).toMatchObject({
        ranked: [{ providerId: "demo:1" }],
        unverified: [{ providerId: "demo:0", lease: "seasonal" }],
      });
      expect(report.items).toEqual([]);
      expect((await assistant(args, now)).checked?.ranked).toBeUndefined();
    }
    await expect(assistant(["top"], now)).rejects.toThrow(
      "Select an evidence file",
    );
    await expect(
      assistant(["top", "--file", file, "demo:0"], now),
    ).rejects.toThrow("Select an evidence file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("measured travel takes precedence and valid review estimates use their upper bound", () => {
  const record = home("a");
  const reviews = new Map<string, Review>([
    [
      record.id,
      {
        at: now,
        body: "",
        malformed: false,
        risks: [],
        estimates: { office: [10, 30] as [number, number] },
      },
    ],
  ]);
  const check = (patch = {}, p: typeof policy = policy) =>
    checkedReport(
      rank([record], p, now, "Rating", reviews),
      readRun(input([{ ...sample("a"), ...patch }]), now),
      { ...context, policy: p },
    );
  expect(check().ranked?.[0].routes.office).toMatchObject({
    confidence: "review_estimate",
  });
  expect(
    check({ estimates: { office: { transit: [31, 40] } } }).reasons,
  ).toEqual({ office_over: 1 });
  record.properties["Office car"] = { number: 31 };
  expect(
    check({ estimates: { office: { transit: [14, 21] } } }).reasons,
  ).toMatchObject({ office_too_far: 1, office_over: 1 });
  record.properties["Office car"] = { number: 30 };
  expect(check({ estimates: { office: { car: [31, 40] } } }).returned).toBe(1);
  record.properties.Check.select = { name: "Blocked" };
  expect(check().reasons).toEqual({ blocked: 1 });
  record.properties.Check.select = { name: "Verified" };
  reviews.get(record.id)!.risks.push("safety");
  expect(check().unverified?.[0].contact).toBe("do_not_contact");
});

test("a separate garage quote never changes fit or makes a lead contact-ready", () => {
  const garage = {
    source: "https://example.test/garage/14",
    observed,
    monthly: 100,
    tax: "extra",
    taxPercent: 21,
    available: true,
    access: "full",
    overnightRequired: true,
    vehicleFits: true,
  };
  const lead = run([sample("e")]).ranked![0];
  expect(run([{ ...sample("e"), garage }]).ranked?.[0]).toMatchObject({
    score: lead.score,
    contact: "hold",
    costs: { known: 1200, scenario: { total: 1321, remaining: 479 } },
  });
});

test("ready requires evidence beyond publication and never manufactures a move-in date", () => {
  const record = home("e");
  Object.assign(record.properties, {
    Garage: { select: { name: "Included" } },
    Fees: { number: 0 },
    Pets: { select: { name: "Allowed" } },
    Useful: { number: 95 },
  });
  const p = { ...policy, beachMinutes: null };
  const reviews = new Map<string, Review>([
    [
      record.id,
      {
        at: now,
        body: "",
        malformed: false,
        risks: [],
        estimates: {},
        original: { rent: 1200, residential: true, available: true },
      },
    ],
  ]);
  const check = (patch = {}) =>
    checkedReport(
      rank([record], p, now, "Rating", reviews),
      readRun(input([{ ...sample("e"), ...patch }]), now),
      { ...context, policy: p },
    );
  expect(check().ranked?.[0]).toMatchObject({
    availableAtReview: true,
    contact: "ready",
    lease: "residential",
    pets: "allowed",
    moveIn: "unknown",
    routes: { beach: { status: "disabled" } },
  });
  expect(check({ moveInDate: "2026-04-01" }).ranked?.[0].moveIn).toBe(
    "2026-04-01",
  );
  expect(
    check({
      terms: {
        observations: [
          { ...ref("e"), observed, location: "feature", pets: "forbidden" },
        ],
      },
    }).reasons,
  ).toMatchObject({ pet_conflict: 1, resolve_terms: 1 });
  record.properties.Rating = { number: 1 };
  expect(check().reasons).toEqual({ pass: 1 });
});

test("confirmed aliases honor stored restrictions and the current page identity", () => {
  const primary = home("e"),
    alias = home("f");
  alias.properties.Pets = { select: { name: "No" } };
  const check = (
    link = { ...ref("f"), confirmed: true },
    risks: string[] = [],
  ) => {
    const reviews = new Map<string, Review>([
      [alias.id, { body: "", at: now, risks, estimates: {}, malformed: false }],
    ]);
    return checkedReport(
      rank([primary, alias], policy, now, "Rating", reviews),
      readRun(
        input([
          { ...sample("e"), terms: { aliases: [link], observations: [] } },
        ]),
        now,
      ),
      context,
    );
  };
  expect(check().returned).toBe(0);
  expect(check().unverified?.[0]).toMatchObject({
    aliasHolds: [{ ...ref("f"), reasons: ["pets_forbidden"] }],
  });
  expect(check({ ...ref("f"), confirmed: false }).returned).toBe(1);
  expect(
    check({ ...ref("f"), providerId: "other:f", confirmed: true }).reasons,
  ).toEqual({ alias_identity: 1 });
  alias.properties.Pets = { select: { name: "Ask" } };
  expect(check(undefined, ["safety"]).unverified?.[0].contact).toBe(
    "do_not_contact",
  );
  expect(check(undefined, ["contract"]).returned).toBe(0);
  expect(check(undefined, ["unavailable"]).returned).toBe(1);
});

test("a later blocked or withdrawn primary supersedes publication, independent of aliases", () => {
  const earlier = "2026-03-07T09:55:00.000Z";
  const check = (status: string, observedAt: string, checkedAt: string) => {
    const observation = {
      ...sample("e"),
      observed: checkedAt,
      terms: {
        observations: [
          { ...ref("e"), status, observed: observedAt, location: "feature" },
        ],
      },
    };
    return checkedReport(
      rows,
      readRun({ ...input([observation]), startedAt: earlier }, now),
      context,
    );
  };
  for (const status of ["withdrawn", "blocked"]) {
    expect(check(status, observed, earlier)).toMatchObject({
      returned: 0,
      unverified: [{ publication: status, publicationAt: observed }],
    });
    expect(check(status, observed, observed).returned).toBe(0);
    expect(check(status, earlier, observed).returned).toBe(1);
  }
});

test("partial inventory cannot hide a safety notice or leak details from a missing row", () => {
  const partial = { ...context, complete: false };
  const evidence = readRun(
    input([{ ...sample("e"), notice: "warning", rent: undefined }]),
    now,
  );
  const report = checkedReport([], evidence, partial);
  expect(report).toMatchObject({
    shortfall: null,
    unmatched: 1,
    reasons: { do_not_contact: 1 },
    unmatchedWarnings: [ref("e")],
  });
  expect(
    JSON.stringify(checkedReport([], evidence, { ...partial, details: false })),
  ).not.toContain("demo:");
});
