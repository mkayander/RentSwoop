import assert from "node:assert/strict";
import { test } from "node:test";
import { manifest, fixture, score } from "./trial.mjs";

await test("Madrid windows are offset-qualified, all entrances are blocked", () => {
  assert.equal(manifest.filter((x) => x.review === "pending").length, 288);
  assert.equal(manifest.filter((x) => x.review === "control").length, 72);
  assert.ok(manifest.every((x) => !x.dispatchReady && !("point" in x)));
  const display = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (const row of manifest) {
    assert.equal(
      display.format(new Date(row.local_datetime_offset)),
      { W1: "Tue 09:00", W2: "Thu 18:00", W3: "Sat 11:00" }[row.window_id],
    );
  }
});

await test("hand-scored office cohort retains unavailable and unpaired journeys", () => {
  // Four observed errors + 30 defaults of 60 seconds. Rank 31 of 34 is 900.
  const rows = [];
  rows[0] = ["unavailable", null, 1200];
  rows[1] = ["available", 3300, 2400];
  rows[2] = ["available", 3540, 2580];
  rows[12] = ["available", 1980, 3420];
  rows[13] = ["available", 2100, null];
  rows[14] = ["available", 3600, 2400];
  const groups = score(fixture(rows));
  assert.equal(Object.keys(groups).length, 8);
  assert.deepEqual(groups["office/urban/car"], {
    n: 36,
    available: 35,
    paired: 34,
    eligible: 32,
    borderline: 1,
    falseExclusions: 2,
    falseInclusions: 1,
    availability: 35 / 36,
    pairedCoverage: 34 / 36,
    borderlineShare: 1 / 34,
    medianSeconds: 60,
    p90Seconds: 900,
    insufficient: false,
    outcome: "review",
  });
  assert.equal(groups["beach/urban/car"].outcome, "within thresholds");
});

await test("beach error median averages middle two. No data never becomes zero minutes", () => {
  const rows = Array(288).fill(["timeout", null, null]);
  rows[6] = ["available", 2160, 1440];
  rows[7] = ["available", 1740, 1440];
  const groups = score(fixture(rows));
  const beach = groups["beach/urban/car"];
  assert.equal(beach.medianSeconds, 510);
  assert.equal(beach.p90Seconds, 720);
  assert.equal(beach.falseExclusions, 1);
  assert.equal(beach.borderline, 1);
  assert.ok(beach.insufficient);
  const empty = groups["office/suburban/transit"];
  assert.equal(empty.outcome, "inconclusive");
  assert.equal(empty.availability, 0);
  assert.equal(empty.medianSeconds, null);
  assert.equal(empty.p90Seconds, null);
  assert.equal(empty.borderlineShare, null);
});

await test("reject malformed or incomplete sheets", () => {
  const valid = fixture();
  const [, first] = valid.split("\n");
  for (const bad of [
    valid + "\n" + first,
    valid.slice(0, valid.lastIndexOf("\n")),
    valid.replace("U01", "U15"),
    valid.replace("seconds", "minutes"),
    valid.replace("+01:00", ""),
    valid.replace("+01:00", "+02:00"),
    valid.replace("available,1200", ",1200"),
    valid.replace("available,1200", "unavailable,1200"),
    valid.replace("1200", "0"),
    valid.replace("1200", "2m"),
    valid.replace("1200", ""),
    valid.replace("1140", "-1"),
    valid.replace("synthetic", "production"),
  ])
    assert.throws(() => score(bad));
});
