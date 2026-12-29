import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baseline,
  destination,
  clusters,
  filterHomes,
  homes,
  places,
  projectHome,
  reach,
  scenario,
  trip,
  preferenceScore,
} from "../atlas/model.mjs";
const relaxed = places.map((d) => ({ ...d, time: 20 }));
await test("15 to 20 minutes, additions, undo, relocation and other binding restrictions", () => {
  assert.equal(scenario(homes, places, places).within.length, 3);
  const result = scenario(homes, places, relaxed);
  assert.equal(result.within.length, 7);
  assert.deepEqual(
    result.gained.map((h) => h.name),
    [
      "Balcony on Girona",
      "Mercat studio",
      "Seafront flat",
      "Provença penthouse",
    ],
  );
  assert.deepEqual(scenario(homes, relaxed, places).lost, result.gained);
  assert.equal(
    scenario(
      homes,
      places,
      relaxed.map((d) => ({ ...d, x: 8000, z: 0 })),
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
  const neighbors = [dense[0], { ...dense[1], x: 185 }];
  assert.deepEqual(clusters(neighbors, 1, 512), [[neighbors[1], neighbors[0]]]);
  assert.equal(clusters(neighbors, 1, 40).length, 2);
});

import { parseAreas, networkModes } from "../atlas/areas.mjs";
const square = (x, y, n) => [
  [x, y],
  [x + n, y],
  [x + n, y + n],
  [x, y + n],
  [x, y],
];
function feature(mode = "cycle", minutes = 15) {
  return {
    type: "Feature",
    properties: {
      mode,
      minutes,
      source: "Fixture",
      direction: "inbound",
      destination: [2.19, 41.395],
      generatedAt: "2026-01-01T00:00:00.000Z",
      arriveBy: "2026-02-01T08:30:00.000Z",
    },
    geometry: {
      type: "MultiPolygon",
      coordinates: [[square(0, 0, 10), square(2, 2, 2)], [square(20, 20, 1)]],
    },
  };
}
const collection = (...features) => ({ type: "FeatureCollection", features });
const place = (...features) => ({
  enabled: true,
  personal: true,
  mode: "cycle",
  time: 15,
  network: parseAreas(collection(...features)),
});
const home = (lon, lat, precision = "building") => ({
  key: String(lon),
  lon,
  lat,
  precision,
  trips: {},
});
await test("all modes require exact inbound evidence, holes and unknown locations stay excluded", () => {
  const d = place(...networkModes.map((mode) => feature(mode)));
  for (const mode of networkModes) {
    const status = (h) => reach(h, [{ ...d, mode }]).status;
    assert.equal(status(home(2.5, 2.5)), "outside");
    assert.equal(status(home(1, 1)), "within");
    assert.equal(status(home(20.3, 20.6)), "within");
    assert.equal(status(home(2, 2)), "within");
    assert.equal(status(home(10, 8)), "within");
    assert.equal(status(home(11, 7)), "outside");
    assert.equal(status(home(1, 1, "area")), "unknown");
    assert.equal(status(home(null, null)), "unknown");
  }
  assert.equal(reach(home(1, 1), [{ ...d, time: 14 }]).status, "unknown");
});
await test("required intersection, preferred ranking, independent toggles and hard stored limits", () => {
  const a = place(feature());
  const b = feature();
  b.geometry = { type: "Polygon", coordinates: [square(5, 5, 10)] };
  const homes = [home(1, 1), home(8, 8), home(12, 12)];
  const rank = (extra) =>
    scenario(homes, [], [a, ...extra]).within.map((h) => h.key);
  const second = place(b);
  assert.deepEqual(rank([second]), ["8"]);
  assert.deepEqual(rank([{ ...second, priority: "preferred" }]), ["8", "1"]);
  assert.deepEqual(rank([{ ...second, enabled: false }]), ["1", "8"]);
  homes[1].trips.work = { kind: "stored", low: 45, high: 45 };
  assert.deepEqual(rank([second, ...baseline(false)]), []);
});
await test("fail closed on malformed, ambiguous or outbound contours", () => {
  const valid = feature();
  assert.throws(() => place(valid, valid));
  for (const mutate of [
    (f) => (f.properties.direction = "outbound"),
    (f) => (f.properties.minutes = -1),
    (f) => (f.properties.destination = [41, 190]),
    (f) => (f.properties.generatedAt = "yesterday"),
    (f) => delete f.properties.arriveBy,
    (f) => f.geometry.coordinates[0][0].pop(),
    (f) =>
      (f.geometry.coordinates[0][0] = [
        [0, 0],
        [4, 4],
        [0, 3],
        [3, 0],
        [0, 0],
      ]),
    (f) => (f.geometry.coordinates[0][1] = square(12, 12, 1)),
    (f) => (f.geometry.coordinates[0][0] = Array(6001).fill([0, 1])),
  ]) {
    const f = feature("transit");
    mutate(f);
    assert.throws(() => place(f));
  }
  const other = feature("walk");
  other.properties.destination = [1, 1];
  assert.throws(() => place(valid, other));
});

import { adaptAreas } from "./atlas-areas.mjs";
await test("routing export adapter strips unrelated metadata and rejects conflicting inputs", () => {
  const f = feature("walk");
  const metadata = { ...f.properties, privateNote: "omit" };
  const fromRouter = collection({
    ...f,
    properties: { contour: 15, label: "omit" },
  });
  const result = adaptAreas(metadata, fromRouter);
  assert.equal(result.features[0].properties.minutes, 15);
  assert.ok(!JSON.stringify(result).includes("omit"));
  assert.throws(() => adaptAreas(metadata, collection(feature("transit"))));
  assert.throws(() =>
    adaptAreas({ ...metadata, direction: "outbound" }, fromRouter),
  );
});

import { enrich, miniRoute, projections } from "../atlas/enrichment.mjs";
await test("a private center stays approximate, estimates leave confirmed costs alone and paths follow supplied points", () => {
  const data = {
    center: { longitude: 2.19, latitude: 41.395, radius: 180 },
    routes: {
      work: [
        [2.19, 41.395],
        [2.192, 41.394],
        [2.195, 41.395],
      ],
      beach: [
        [2.19, NaN],
        [2.18, 41.394],
      ],
    },
    garage: { low: 60, high: 90, samples: 2 },
  };
  const h = {
    precision: "unknown",
    placed: false,
    price: 1600,
    floor: true,
    monthly: { parking: null },
  };
  const home = enrich(h, data);
  assert.equal(home.precision, "area");
  assert.equal(home.placed, true);
  assert.equal(home.uncertainty, 180);
  assert.equal(home.price, 1600);
  assert.equal(home.monthly.parking, null);
  assert.equal(home.garage.samples, 2);
  const lines = projections(home, baseline(false));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].points.length, 3);
  assert.match(miniRoute(lines)[0].path, /^M[^L]+L[^L]+L/);
  assert.equal(
    projections(
      home,
      baseline(false).map((d) => ({ ...d, enabled: false })),
    ).length,
    0,
  );
  assert.equal(
    projections(
      home,
      baseline(false).map((d) => ({ ...d, mode: 0 })),
    ).length,
    0,
  );
  assert.equal(
    enrich({ ...h, precision: "building" }, data).uncertainty,
    undefined,
  );
  assert.deepEqual(
    enrich(h, {
      garage: { low: 0, high: 1, samples: 0 },
      center: { longitude: 2, latitude: 41, radius: 0 },
    }),
    h,
  );
});

import { railPath } from "../atlas/metro-projection.mjs";
await test("Metro projection preserves crossings without joining clipped track segments", () => {
  const path = [[-30, 10], [130, 10], [140, 10], null, [40, 20], [60, 20]];
  assert.equal(
    railPath([path], (point) => point, 100, 100),
    "M-30.0 10.0L130.0 10.0M40.0 20.0L60.0 20.0",
  );
});

import transit from "../atlas/assets/transit.json" with { type: "json" };
await test("Barcelona metro branches contain ordered station nodes on contiguous physical tracks", () => {
  assert.match(transit.source, /OpenStreetMap contributors.*ODbL/);
  assert.deepEqual(
    transit.lines.map((l) => l.name),
    [
      "L1",
      "L2",
      "L3",
      "L4",
      "L5",
      "L6",
      "L7",
      "L8",
      "L9N",
      "L9S",
      "L10N",
      "L10S",
      "L11",
      "L12",
    ],
  );
  for (const line of transit.lines) {
    assert.match(line.color, /^#[0-9a-f]{6}$/i);
    assert.equal(line.paths.length, 1);
    const [path] = line.paths;
    assert.ok(
      path.every(
        ([lon, lat]) => lon > 1.9 && lon < 2.4 && lat > 41.2 && lat < 41.6,
      ),
    );
    assert.ok(line.stations.length >= 2);
    let previous = -1;
    for (const station of line.stations) {
      assert.ok(station.name.trim());
      const index = path.findIndex(
        ([lon, lat]) => lon === station.lon && lat === station.lat,
      );
      assert.ok(index > previous, line.name + " stop missing or out of order");
      previous = index;
    }
    assert.equal(previous, path.length - 1);
  }
});

import { underground } from "../atlas/underground.mjs";
import * as T from "three";
await test("underground rails are physically below the surface with dimmer stencil treatment under buildings", () => {
  const scene = new T.Scene(),
    building = new T.Mesh(),
    landmarks = new T.Group();
  scene.add(new T.Group(), building, landmarks);
  const line = {
    color: "#aabbcc",
    paths: [
      [
        { x: 1, z: 2 },
        { x: 30, z: 4 },
      ],
    ],
    stations: [{ x: 1, z: 2 }],
  };
  const rails = underground(T, [line], { scene, landmarks });
  const [ground, under] = rails.children;
  const pos = ground.geometry.attributes.position;
  assert.ok(pos.count > 6);
  for (let i = 0; i < pos.count; i++) assert.equal(pos.getY(i), -18);
  assert.equal(building.material.stencilRef, 1);
  assert.equal(under.material.stencilRef, 1);
  assert.ok(
    under.material.opacity < ground.material.opacity &&
      ground.material.opacity < 1,
  );
  assert.equal(under.material.depthWrite, false);
  assert.equal(under.material.depthFunc, T.GreaterDepth);
});
await test("each demo home selects a real named beach until its destination is moved", () => {
  const beach = places[1];
  assert.equal(destination(homes[0], beach).detail, "Platja de la Nova Icària");
  assert.equal(destination(homes[1], beach).detail, "Platja de la Mar Bella");
  const custom = {
    ...beach,
    nearest: false,
    detail: "Custom point",
    x: 123,
    z: 321,
  };
  assert.equal(destination(homes[1], custom), custom);
});

await test("demo gyms follow the selected home, including relocation and reset", () => {
  const gym = places[2];
  assert.equal(
    destination(homes[0], gym).detail,
    "Eurofitness Estació del Nord",
  );
  assert.equal(destination(homes[1], gym).detail, "énergie Fitness Poblenou");
  const fixed = {
    ...gym,
    nearest: false,
    detail: "Custom point",
    x: 8000,
    z: 1000,
  };
  assert.equal(destination(homes[1], fixed), fixed);
  assert.equal(reach(homes[1], [fixed]).status, "outside");
  assert.equal(
    destination(homes[1], baseline(true)[2]).detail,
    "énergie Fitness Poblenou",
  );
  assert.equal(reach(homes[1], [gym]).status, "within");
});

await test("private destinations use only bound places and never expose work coordinates", () => {
  const [work, beach, gym] = baseline(false);
  const legacy = { ...homes[0], trips: { gym: null, beach: null, work: null } };
  for (const d of [work, beach, gym, ...places]) {
    assert.equal(destination(legacy, d).x, undefined);
    assert.equal(destination(legacy, d).detail, undefined);
    assert.equal(trip(legacy, d), null);
  }
  const t = {
    kind: "estimate",
    low: 5,
    high: 11,
    place: { name: "Imported site", latitude: 41.395, longitude: 2.19 },
  };
  const h = { ...legacy, trips: { work: t, beach: t, gym: t } };
  assert.equal(destination(h, work).detail, t.place.name);
  assert.equal(destination(h, work).x, undefined);
  for (const d of [gym, beach]) {
    const target = destination(h, d);
    assert.equal(target.detail, t.place.name);
    assert.equal(target.x, 0);
    assert.equal(target.z, 0);
    assert.equal(trip(h, { ...d, mode: 2 }), t);
    assert.equal(trip(h, { ...d, mode: 1 }), null);
  }
  const drive = { ...gym, mode: 2 };
  assert.equal(
    trip({ trips: { gym: { ...t, place: undefined } } }, drive),
    null,
  );
  assert.equal(trip({ trips: { gym: { ...t, kind: "stored" } } }, drive), null);
  assert.equal(preferenceScore(h, [gym]), 1);
  assert.equal(preferenceScore(legacy, [gym]), 0);
  assert.equal(reach(legacy, [gym]).status, "within");
  assert.equal(
    reach(legacy, [{ ...gym, priority: "required" }]).status,
    "unknown",
  );
});

import { buildingFaces } from "./atlas-buildings.mjs";
import { miniature } from "../atlas/city.js";
import { cityNear } from "../atlas/viewport.js";
import { readTile } from "./atlas-tiles.mjs";

const rect = (x, z, u, v) => [x, z, u, z, u, v, x, v];
await test("repeated footprints keep the taller roof, preserve holes and separate overlapping roof levels", () => {
  const shell = rect(0, 0, 10, 10);
  const hole = [2, 2, 2, 4, 4, 4, 4, 2];
  const houses = [
    [10, shell, hole],
    [15, [10, 10, 0, 10, 0, 0, 10, 0], hole],
    [10, shell],
    ...Array.from({ length: 5 }, (_, i) => [
      10,
      rect(20 + i * 10, 20, 25 + i * 10, 25),
    ]),
    [15, rect(5, 5, 15, 15)],
  ];
  const { tops } = buildingFaces(houses);
  assert.equal(tops[0], 0);
  assert.ok(tops[1] > 0 && tops[2] > 0);
  assert.ok(Math.abs(tops[1] - tops[8]) >= 50);
});
await test("party walls retain only the exposed step, partial overlaps and courtyard openings", () => {
  const { tops, walls } = buildingFaces([
    [20, rect(0, 0, 10, 10)],
    [8, rect(10, 2, 20, 6)],
    [12, rect(30, 0, 40, 10), [32, 2, 32, 8, 38, 8, 38, 2]],
    [7, rect(32, 2, 38, 8)],
  ]);
  assert.deepEqual(walls[0][1][2], [
    [10, 0, 10, 2, 0],
    [10, 2, 10, 6, tops[1]],
    [10, 6, 10, 10, 0],
  ]);
  assert.deepEqual(walls[1][1][0], []);
  assert.equal(walls[2][2][1], tops[3]);
  assert.deepEqual(walls[3][1][0], []);
  const overlap = buildingFaces([
    [12, [0, 0, 10, 10, 0, 10]],
    [20, [3, 3, 7, 7, 3, 6]],
  ]);
  assert.deepEqual(overlap.walls[0][1][1], [
    [0, 0, 3, 3, 0],
    [7, 7, 10, 10, 0],
  ]);
});

await test("Barcelona mesh has no overlapping vertical facade spans across the full zoom range", async () => {
  // Densest Barcelona tile and both sides of the Badalona boundary.
  const houses = [];
  for (const file of ["-1_-1.json.gz", "0_-2.json.gz", "1_-2.json.gz"]) {
    const [more] = await readTile({ file });
    for (const house of more) houses.push(house);
  }
  const faces = JSON.parse(JSON.stringify(buildingFaces(houses)));
  const mesh = miniature([houses, [], [], [], [], faces]);
  const { array: positions } = mesh.geometry.attributes.position;
  const { array: index } = mesh.geometry.index;
  // Inspect the actual triangles independently of the compiler's line keys.
  // Each facade starts with a horizontal sill and ends in a vertical edge.
  const lines = new Map();
  for (let i = 0; i < index.length; i += 3) {
    const a = 3 * index[i],
      b = 3 * index[i + 1],
      c = 3 * index[i + 2];
    if (
      positions[a + 1] !== positions[b + 1] ||
      positions[b + 1] === positions[c + 1]
    )
      continue;
    const x = positions[a],
      z = positions[a + 2],
      u = positions[b],
      v = positions[b + 2];
    const vertical = x === u;
    const line = vertical
      ? "x" + x
      : [(v - z) / (u - x), (u * z - x * v) / (u - x)].join(",");
    const spans = lines.get(line) ?? [];
    spans.push(
      vertical
        ? [Math.min(z, v), Math.max(z, v)]
        : [Math.min(x, u), Math.max(x, u)],
    );
    lines.set(line, spans);
  }
  assert.ok(lines.size > 100000);
  for (const spans of lines.values()) {
    spans.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++)
      assert.ok(spans[i - 1][1] <= spans[i][0]);
  }
  mesh.geometry.dispose();
  mesh.material.dispose();
  const maxHeight = Math.max(...faces.tops) / 1000;
  for (const d of [3180 / 0.5359 / 4.8, 6640 / 0.5359 / 0.83]) {
    const tilt = (49 * Math.PI) / 180;
    const nearest =
      (d * Math.cos(tilt) - maxHeight) /
      (Math.cos(tilt) + 1.04 * Math.tan(Math.PI / 12) * Math.sin(tilt));
    assert.ok(cityNear(d) < nearest);
    assert.ok((d * d) / (cityNear(d) * 2 ** 24) < 0.005);
  }
});
