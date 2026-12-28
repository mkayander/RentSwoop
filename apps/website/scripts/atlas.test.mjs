import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baseline,
  clusters,
  filterHomes,
  homes,
  places,
  projectHome,
  reach,
  scenario,
} from "../atlas/model.mjs";
const relaxed = places.map((d) => ({ ...d, time: 20 }));
await test("15 to 20 minutes, additions, undo, relocation and other binding restrictions", () => {
  assert.equal(scenario(homes, places, places).within.length, 1);
  const result = scenario(homes, places, relaxed);
  assert.equal(result.within.length, 4);
  assert.deepEqual(
    result.gained.map((h) => h.name),
    ["Balcony on Girona", "Mercat studio", "Seafront flat"],
  );
  assert.deepEqual(scenario(homes, relaxed, places).lost, result.gained);
  assert.equal(
    scenario(
      homes,
      places,
      relaxed.map((d) => ({ ...d, x: 8000 })),
    ).within.length,
    0,
  );
  assert.equal(
    scenario(
      homes.map((h) => ({ ...h, tier: "hold" })),
      places,
      relaxed,
    ).viable.length,
    0,
  );
  assert.equal(
    scenario(filterHomes(homes, { beds: 4 }), places, relaxed).gained.length,
    0,
  );
});
await test("highest estimate, stored overage, unsupported modes, disabled places and unreachable trips", () => {
  const dest = baseline(false);
  const status = (
    work,
    beach = { low: 9, high: 9, kind: "stored" },
    d = dest,
  ) => reach({ trips: { work, beach } }, d).status;
  const estimate = { low: 13, high: 17, kind: "estimate" };
  assert.equal(status(estimate), "borderline");
  assert.equal(status(null, { low: 16, high: 16, kind: "stored" }), "outside");
  assert.equal(status({ unreachable: true }), "outside");
  assert.equal(status(null), "unknown");
  assert.equal(
    status(
      estimate,
      undefined,
      dest.map((d) => ({ ...d, mode: 0 })),
    ),
    "unknown",
  );
  assert.equal(status(null, undefined, dest.slice(1)), "within");
});
await test("areas never become building pins, unknown homes stay off map and clusters retain selected home", () => {
  const district = [["EL BORN", 15, 10]];
  const origin = (precision) =>
    projectHome(
      { area: "El Born", precision, lat: null, lon: null },
      0,
      district,
    );
  assert.equal(origin("unknown").placed, false);
  assert.equal(origin("area").placed, true);
  const dense = Array.from({ length: 150 }, (_, i) =>
    projectHome({ precision: "building", lat: 41.395, lon: 2.19 }, i, district),
  );
  const groups = clusters(dense, 82);
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0].id, 82);
});
