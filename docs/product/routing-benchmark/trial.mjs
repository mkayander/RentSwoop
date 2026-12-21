import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assessOrigin } from "../../../packages/housing/src/location.ts";

const read = (file) =>
  readFileSync(new URL(file, import.meta.url), "utf8").trimEnd();
const header = read("results.csv");
function parse(text, columns) {
  const [first, ...lines] = text.trimEnd().split(/\r?\n/);
  assert.equal(first, columns, "Unexpected CSV header or units");
  const keys = columns.split(",");
  return lines.map((line) => {
    const values = line.split(",");
    assert.equal(values.length, keys.length, "Expected unquoted CSV columns");
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  });
}

const windows = {
  W1: "2027-02-09T09:00:00+01:00",
  W2: "2027-02-11T18:00:00+01:00",
  W3: "2027-02-13T11:00:00+01:00",
};

const candidates = parse(
  read("candidates.csv"),
  "origin_id,civic_candidate,entrance,review,source",
);
const origins = parse(
  read("origins.csv"),
  "id,area,scenario,precision,confirmed",
);
assert.equal(origins.length, 30);
assert.equal(candidates.length, 24);
assert.equal(new Set(candidates.map((x) => x.civic_candidate)).size, 24);
assert.equal(new Set(candidates.map((x) => x.source)).size, 24);
for (const c of candidates) {
  assert.ok(c.civic_candidate && c.entrance && c.source.startsWith("https://"));
  assert.equal(c.review, "pending", "This pack cannot attest public entrances");
}

export const manifest = [];
for (const { id, area, scenario, precision, confirmed } of origins) {
  assert.match(id, /^[US](0[1-9]|1[0-5])$/);
  assert.equal(area, id.startsWith("U") ? "urban" : "suburban");
  assert.ok(scenario && ["true", "false"].includes(confirmed));
  const candidate = candidates.find((x) => x.origin_id === id);
  // Exercise synthetic precision only. The placeholder stays out of the manifest.
  const synthetic = assessOrigin([
    {
      source: "operator",
      precision,
      confirmed: confirmed === "true",
      ...(precision === "unknown"
        ? {}
        : { point: { latitude: 0, longitude: 0 } }),
    },
  ]);
  assert.equal(synthetic.status === "ready", Boolean(candidate));
  for (const role of ["office", "beach"])
    for (const mode of ["car", "transit"])
      for (const [window_id, local_datetime_offset] of Object.entries(
        windows,
      )) {
        manifest.push({
          origin_id: id,
          area,
          scenario,
          candidate: candidate?.civic_candidate ?? null,
          review: candidate?.review ?? "control",
          dispatchReady: false,
          role,
          entrance_id: role === "office" ? "O1" : "B1",
          mode,
          window_id,
          local_datetime_offset,
          time_zone: "Europe/Madrid",
          clock: role === "office" ? "arrive" : "depart",
        });
      }
}
const key = (r) => [r.origin_id, r.role, r.mode, r.window_id].join("/");
assert.equal(new Set(manifest.map(key)).size, 360);
export const exact = manifest.filter((row) => row.candidate);
assert.equal(exact.length, 288);
const groups = (row) => [row.role, row.area, row.mode].join("/");
const allowed = new Map(exact.map((row) => [key(row), row]));

function seconds(value) {
  if (value === "") return null;
  assert.match(value, /^[1-9]\d*$/, "Expected positive whole seconds");
  assert.ok(Number.isSafeInteger(Number(value)));
  return Number(value);
}

export function score(input) {
  const rows = parse(input, header);
  const seen = new Set();
  const buckets = new Map();
  for (const r of rows) {
    const id = key(r);
    const cell = allowed.get(id);
    assert.ok(cell, "Invalid or control cell");
    assert.ok(!seen.has(id), "Duplicate result");
    seen.add(id);
    assert.equal(r.provider, "synthetic");
    assert.equal(r.version, "1");
    assert.equal(r.entrance_id, cell.entrance_id);
    assert.equal(
      r.local_datetime_offset,
      cell.local_datetime_offset,
      "Expected frozen Madrid time and offset",
    );
    assert.ok(
      ["available", "unavailable", "timeout", "incomparable"].includes(
        r.status,
      ),
      "Missing or unknown outcome",
    );
    const estimate = seconds(r.seconds);
    const reference = seconds(r.reference_seconds);
    assert.equal(
      estimate !== null,
      r.status === "available",
      "Outcome contradicts duration",
    );
    assert.equal(
      r.reference_kind,
      reference === null ? "missing" : "synthetic",
    );
    assert.equal(r.classification, "", "Classification must be computed");
    const group = groups(cell);
    const bucket = buckets.get(group) ?? {
      n: 0,
      available: 0,
      paired: 0,
      errors: [],
      borderline: 0,
      falseExclusions: 0,
      falseInclusions: 0,
      eligible: 0,
    };
    buckets.set(group, bucket);
    bucket.n++;
    if (estimate === null) continue;
    bucket.available++;
    if (reference === null) continue;
    bucket.paired++;
    bucket.errors.push(Math.abs(estimate - reference));
    const limit = r.role === "office" ? 3000 : 1800;
    if (
      Math.abs(estimate - limit) <= 300 ||
      Math.abs(reference - limit) <= 300
    ) {
      bucket.borderline++;
      continue;
    }
    if (reference < limit) {
      bucket.eligible++;
      if (estimate > limit) bucket.falseExclusions++;
    } else if (estimate < limit) bucket.falseInclusions++;
  }
  assert.equal(seen.size, allowed.size, "Missing result rows");
  return Object.fromEntries(
    [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([group, { errors, ...counts }]) => {
        const { n, available, paired, eligible, borderline, falseExclusions } =
          counts;
        errors.sort((a, b) => a - b);
        const median = paired
          ? (errors[Math.floor((paired - 1) / 2)] +
              errors[Math.floor(paired / 2)]) /
            2
          : null;
        const p90 = paired ? errors[Math.ceil(paired * 0.9) - 1] : null;
        const insufficient = eligible < 10 || paired / n < 0.8;
        const outcome = insufficient
          ? "inconclusive"
          : available / n >= 0.95 &&
              median <= 300 &&
              p90 <= 720 &&
              falseExclusions === 0
            ? "within thresholds"
            : "review";
        return [
          group,
          {
            ...counts,
            availability: available / n,
            pairedCoverage: paired / n,
            borderlineShare: paired ? borderline / paired : null,
            medianSeconds: median,
            p90Seconds: p90,
            insufficient,
            outcome,
          },
        ];
      }),
  );
}

// Produce a full synthetic sheet, with overrides for hand-calculated test cases.
export function fixture(overrides = []) {
  const lines = exact.map((row, i) => {
    const [status, estimate, reference] = overrides[i] ?? [
      "available",
      1200,
      1140,
    ];
    return [
      "synthetic",
      "1",
      row.origin_id,
      row.role,
      row.entrance_id,
      row.mode,
      row.window_id,
      row.local_datetime_offset,
      "",
      "synthetic",
      status,
      estimate,
      reference == null ? "missing" : "synthetic",
      reference,
      "",
      "",
      "",
    ].join(",");
  });
  return [header, ...lines].join("\n");
}
