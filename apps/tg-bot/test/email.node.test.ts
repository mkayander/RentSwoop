import { spawnSync } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { parseBatch, summarize } from "../scripts/email.ts";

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
