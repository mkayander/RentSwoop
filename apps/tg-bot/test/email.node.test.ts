import { spawnSync } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { validPortalPair } from "@rentswoop/housing";
import { parseBatch, summarize, yaencontreDigest } from "../scripts/email.ts";
import { intakeReport } from "../scripts/intake-report.ts";

const url = "https://rentals.example/listing/42";
const first = ["42", url, "Example apartment", "2026-01-03", "1500", "2"].join(
  "\t",
);
const second = first.replaceAll("42", "43");
const now = Date.parse("2026-01-04");

test("canonicalizes tracked links and deduplicates before measuring field coverage", () => {
  const tracked = first.replace(url, url + "?utm_id=redacted#fragment");
  const input = [tracked, first, second].join("\r\n");
  const { rows } = parseBatch(input);
  expect(rows[0].properties).toEqual({
    "Listing ID": { rich_text: [{ plain_text: "synthetic:42" }] },
    URL: { url },
    Apartment: { title: [{ plain_text: "Example apartment" }] },
    "First seen": { date: { start: "2026-01-03" } },
    Rent: { number: 1500 },
    Beds: { number: 2 },
    Stage: { select: { name: "New" } },
  });
  expect(summarize(input, now)).toMatchObject({
    candidates: 2,
    duplicates: 1,
    recoveredFields: 12,
    matched: 0,
    skipped: { office_missing: 2 },
    correctionMinutes: null,
  });
});

test.each([
  "not a record",
  first.replace("/42", "/43"),
  first.replace("https:", "http:"),
  first.replace("rentals.example", "rentals.example.invalid"),
  first.replace("1500", "1500 or 1600"),
  first.replace("1500", "-1"),
  first.replace("2026-01-03", "2026-02-29"),
  first.replace("apartment", "<script>"),
  first + "\textra",
])("rejects malformed or ambiguous input %#", (record) => {
  expect(parseBatch(record)).toMatchObject({ rows: [], rejected: 1 });
});

test("quarantines the entire ID on conflicting prices", () => {
  const input = [first, second, first.replace("1500", "1550"), first].join(
    "\n",
  );
  const { rows, conflictingIds } = parseBatch(input);
  expect(rows.map((row) => row.id)).toEqual(["synthetic:43"]);
  expect(conflictingIds).toBe(1);
});

test("preserves missing optional fields and the standard match rules", () => {
  const result = summarize(["42", url, "", "", "", "0"].join("\t"), now);
  expect(result.missing).toEqual({ "First seen": 1, Apartment: 1, Rent: 1 });
  expect(result.skipped).toEqual({ invalid_identity: 1 });
  expect(summarize(first, now + 7 * 86400000).skipped).toEqual({ too_old: 1 });
});

const script = fileURLToPath(new URL("../scripts/email.ts", import.meta.url));
test("only aggregate output leaves the process", () => {
  const run = spawnSync(process.execPath, [script], {
    input: first,
    encoding: "utf8",
  });
  expect(run.status).toBe(0);
  expect(run.stdout).toContain('"candidates": 1');
  expect(run.stdout + run.stderr).not.toMatch(
    /Example apartment|rentals.example|1500|synthetic:42/,
  );
});

test("refuses oversized stdin with a generic error", () => {
  const run = spawnSync(process.execPath, [script], {
    input: "x".repeat(65537),
    encoding: "utf8",
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("64 KiB");
  expect(run.stdout).toBe("");
});

test("validates direct rental identity before joining digests", () => {
  const uuid = "aaaaaaaa-1111-4111-8111-111111111111";
  const link =
    "https://www.habitaclia.com/alquiler/piso/centro/example/" + uuid + "/d";
  const ya = "https://www.yaencontre.com/alquiler/piso/inmueble-123-456";
  const row = (id: string, u: string) =>
    [id, u, "Example", "2026-01-03", "1400", "2"].join("\t");
  const a = row("habitaclia:" + uuid, link),
    b = row("yaencontre:123-456", ya);
  const data = parseBatch(
    [
      a,
      b,
      a.replace("www.", ""),
      b,
      b.replace("-123-", "-321-"),
      b.replace(".com/", ".com.evil/"),
      a + "?action=track",
      a.replace("/piso/", "/../"),
      a.replace("/d\t", "/x\t"),
      b.replace("-456\t", "-4567\t"),
    ].join("\n"),
  );
  expect(data.rows.map((x) => x.id)).toEqual([
    "habitaclia:" + uuid,
    "yaencontre:123-456",
  ]);
  expect(data).toMatchObject({ duplicates: 2, rejected: 6 });
});

const base = "https://www.yaencontre.com/alquiler/piso/inmueble-12345-";
const ordinary = base + "987654321";
const promoA = base + "Promo-1-987654321";
const promoB = base + "Promo-2-987654321";

test("counts Yaencontre cards before parsing, preserving ambiguous units across replay", () => {
  const event = {
    key: "digest",
    received: "2026-01-03T00:00:00.000Z",
    processed: "2026-01-03T00:01:00.000Z",
    labeled: true,
    ...yaencontreDigest([
      { kind: "property", links: [ordinary] },
      { kind: "property", links: [promoA, promoA] },
      {
        kind: "navigation",
        links: ["https://www.yaencontre.com/alquiler/pisos"],
      },
      { kind: "property", links: [promoB] },
    ]),
  };
  expect(event.expectedCards).toBe(3);
  expect(event.cards).toEqual([
    {
      position: 0,
      id: "12345-987654321",
      outcome: "deferred",
      reason: "review",
    },
    { position: 1, outcome: "unmatched", reason: "identity" },
    { position: 2, outcome: "unmatched", reason: "identity" },
  ]);
  const report = intakeReport({
    version: 1,
    mailComplete: true,
    inventoryComplete: true,
    inventory: ["yaencontre:12345-987654321"],
    events: [
      event,
      event,
      {
        ...event,
        processed: "2026-01-03T00:02:00.000Z",
        cards: [
          {
            position: 0,
            id: "12345-987654321",
            outcome: "imported",
            reason: "read_back",
          },
        ],
      },
    ],
  });
  expect(report).toMatchObject({
    messages: 1,
    mentions: 3,
    unique: 1,
    retries: 4,
    outcomes: { imported: 1, unmatched: 2 },
    unresolved: { yaencontre: 2 },
    cardCoverage: { status: "complete", missingDecisions: 0 },
  });
  expect(JSON.stringify(report)).not.toMatch(/https|987654321|Promo/);
});

test("rejects unverified Promo IDs in intake and listing links", () => {
  for (const id of [
    "yaencontre:12345-Promo-1-987654321",
    "yaencontre:12345-987654321",
    "idealista:987654321",
  ]) {
    expect(validPortalPair(id, promoA)).toBe(false);
    expect(parseBatch([id, promoA, "", "", "", ""].join("\t"))).toMatchObject({
      rows: [],
      rejected: 1,
    });
  }
  expect(validPortalPair("yaencontre:12345-987654321", ordinary)).toBe(true);
});

test("keeps unparseable and conflicting cards without following or exposing links", () => {
  const broken = [
    null,
    [ordinary],
    promoA.replace("https:", "http:"),
    promoA.replace(".com/", ".com.example/"),
    promoA.replace("/piso/", "/piso/../piso/"),
    promoA.replace("Promo-1", "Promo-0"),
    promoA.replace("Promo", "%50romo"),
    promoA + "?action=private",
    "https://www.yaencontre.com/account/unsubscribe",
  ];
  const result = yaencontreDigest([
    ...broken.map((link) => ({ kind: "property" as const, links: [link] })),
    { kind: "property", links: [] },
    { kind: "property", links: [ordinary, promoB] },
    { kind: "property", links: [ordinary, base + "22"] },
    {
      kind: "property",
      links: [
        ordinary,
        "https://www.habitaclia.com/alquiler/piso/centro/example/aaaaaaaa-1111-4111-8111-111111111111/d",
      ],
    },
  ]);
  expect(result.expectedCards).toBe(broken.length + 4);
  for (const [position, card] of result.cards.entries())
    expect(card).toEqual({
      position,
      outcome: "unmatched",
      reason: position <= broken.length ? "parse" : "identity",
    });
});
