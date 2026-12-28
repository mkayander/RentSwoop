import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyHistory,
  changes,
  decide,
  observe,
  parseHistory,
  restoredHistory,
} from "../atlas/history.mjs";
const key = "a".repeat(32);
const alternative = "b".repeat(32);
const another = "c".repeat(32);
const now = Date.now();
const home = (key, price, tier, floor = false, rent = price) => ({
  key,
  price,
  tier,
  floor,
  monthly: { rent },
});
const catalog = (at, homes, coverage = "complete") => ({
  asOf: new Date(now - at).toISOString(),
  homes,
  coverage,
});
const first = catalog(5000, [
  home(key, 1600, "check", false, 1500),
  home(alternative, 1100, "hold", true),
]);
const second = catalog(3000, [
  home(another, 1380, "visit"),
  home(alternative, 1500, "check", false, 1100),
  home(key, 1500, "pursue", false, 1450),
]);
await test("reorder, exact costs, incomplete fees and confirmed eligibility", () => {
  const original = structuredClone(second);
  const log = observe(observe(emptyHistory(), first), second);
  const recent = (i) => changes(log, second.homes[i], second).recent;
  assert.deepEqual(
    recent(0).map((e) => e.type),
    ["new"],
  );
  assert.deepEqual(recent(1), []);
  assert.deepEqual(
    recent(2).map((e) => e.type),
    ["eligible", "total", "rent"],
  );
  assert.equal(recent(2)[1].from, 1600);
  assert.equal(recent(2)[1].to, 1500);
  assert.deepEqual(second, original);
  assert.equal(observe(log, first), log);
  assert.equal(observe(log, second), log);
  assert.equal(
    observe(log, {
      ...second,
      coverage: "partial",
      asOf: new Date(now).toISOString(),
    }),
    log,
  );
  assert.equal(
    observe(emptyHistory(), catalog(86400001, first.homes), now).samples.length,
    0,
  );
});
await test("private decisions survive a file round trip, reappearance and correction, never transfer by rank", () => {
  let log = decide(observe(emptyHistory(), first), key, "dismiss");
  assert.equal(decide(log, key, "dismiss"), log);
  log = observe(log, catalog(4000, [first.homes[1]]));
  log = observe(parseHistory(JSON.stringify(log)), second);
  assert.equal(changes(log, second.homes[2], second).decision, "dismiss");
  assert.equal(
    changes(log, second.homes[2], second).recent.some(
      (e) => e.type === "total",
    ),
    false,
  );
  assert.equal(changes(log, second.homes[0], second).decision, "undo");
  log = decide(decide(log, key, "pursue"), key, "undo");
  const change = changes(log, second.homes[2], second);
  assert.equal(change.decision, "undo");
  assert.deepEqual(
    change.events.slice(0, 3).map((e) => e.type),
    ["undo", "pursue", "dismiss"],
  );
  assert.doesNotMatch(
    JSON.stringify(log),
    /latitude|longitude|area|photo|name|trips/,
  );
});
await test("reject malformed, ambiguous or oversized history and bound the observation window", () => {
  let log = emptyHistory();
  for (let i = 30; i > 0; i--) log = observe(log, catalog(i, first.homes));
  assert.equal(log.samples.length, 16);
  const invalid = [
    null,
    { ...log, version: 2 },
    { ...log, token: "unexpected" },
    { ...log, samples: [...log.samples].reverse() },
    { ...log, actions: [{ at: 0, key, value: "invented" }] },
    { ...log, samples: [{ at: 0, homes: { [key]: [100, 200, "visit"] } }] },
  ];
  for (const item of invalid)
    assert.throws(() => parseHistory(JSON.stringify(item)));
});

await test("restoring cannot invent a current price, switch catalogs or replace a newer snapshot", () => {
  const log = observe(observe(emptyHistory(), first), second);
  assert.throws(() => restoredHistory(log, first));
  assert.throws(() =>
    restoredHistory(
      log,
      catalog(0, [home("b".repeat(31) + "d", 1500, "visit")]),
    ),
  );
  log.samples[1].homes[key][0] = 2000;
  const restored = restoredHistory(log, second);
  assert.equal(restored.samples[1].homes[key][0], 1500);
});
