import assert from "node:assert/strict";
import test from "node:test";
import {
  cities,
  constrain,
  region,
  detailAt,
  inRegion,
  framing,
  inCity,
} from "../atlas/extent.mjs";
import { enrich } from "../atlas/enrichment.mjs";
import { projectHome } from "../atlas/model.mjs";
import { nearby } from "../atlas/tiles.mjs";

const exact = (lon, lat) =>
  enrich(projectHome({ precision: "building", lon, lat }, 0, []));
const area = (longitude, latitude) =>
  enrich(
    { precision: "unknown", placed: false },
    {
      center: { longitude, latitude, radius: 300 },
    },
  );

await test("both ends of the coast are in the detailed area for confirmed and approximate homes", () => {
  for (const [lon, lat] of [
    [2.248, 41.45],
    [2.22, 41.43],
    [2.1, 41.36],
    [2.006, 41.305],
    [1.982, 41.281],
  ]) {
    const home = exact(lon, lat);
    const estimated = area(lon, lat);
    assert.ok(home.placed && inCity(home.x, home.z));
    assert.ok(estimated.placed);
    assert.equal(estimated.precision, "area");
    assert.equal(estimated.uncertainty, 300);
    assert.equal(estimated.x, home.x);
    assert.equal(estimated.z, home.z);
  }
  for (const home of [exact(2.45, 41.54), area(2.45, 41.54)]) {
    assert.ok(home.placed && !inCity(home.x, home.z));
    assert.equal(detailAt(home, 8000), 0);
  }
  for (const home of [exact(3, 42), area(3, 42)]) {
    assert.equal(home.placed, false);
  }
  assert.equal(
    projectHome({ precision: "unknown", area: "Badalona" }, 0, []).placed,
    false,
  );
  assert.equal(inCity(null, null), false);
  assert.equal(inCity(NaN, 0), false);
});

await test("camera bounds match selectable points and every town opens on a detailed tile", () => {
  const edge = { x: region.left, z: region.bottom, zoom: 0 };
  constrain(edge, 0.07);
  assert.equal(edge.zoom, 0.07);
  assert.equal(inRegion(edge.x, edge.z), true);
  assert.equal(inRegion(edge.x - 1, edge.z), false);
  assert.equal(inRegion(edge.x, edge.z + 1), false);
  for (const [name, x, z] of cities) {
    const view = { x, z, zoom: 1 };
    constrain(view, 0.1);
    assert.deepEqual(view, { x, z, zoom: 1 }, name);
    assert.ok(
      nearby(view, 11500).some(
        (t) => x >= t.left && x < t.right && z >= t.top && z < t.bottom,
      ),
      name,
    );
  }
});

await test("north-up overview fits both coasts in the usable area across screen sizes", () => {
  const homes = [
    exact(2.248, 41.45),
    exact(1.982, 41.281),
    area(2.1, 41.34),
    exact(2.45, 41.54),
    exact(1.81, 41.24),
  ];
  for (const [w, h, scale] of [
    [390, 560, 11700],
    [970, 820, 9100],
    [1380, 640, 5940],
  ]) {
    const bounds = framing(w, h, scale);
    const view = bounds.fit([...homes, { placed: false, x: NaN, z: NaN }]);
    assert.ok(view.zoom >= bounds.minZoom && view.zoom < 0.83);
    assert.equal(view.bearing, 0);
    assert.equal(detailAt(view, scale / view.zoom), 0);
    const pixelsPerMetre =
      (h * view.zoom) / (scale * 2 * Math.tan(Math.PI / 12));
    for (const { x, z } of homes) {
      assert.ok(Math.abs(x - view.x) * pixelsPerMetre < w / 2 - 75);
      assert.ok(Math.abs(z - view.z) * pixelsPerMetre < h / 2 - 90);
    }
    assert.equal(bounds.fit([homes[0]]).zoom, 1.25);
    assert.equal(bounds.fit([]), undefined);
  }
});

await test("street detail eases with zoom and fades at the tile boundary", () => {
  const home = exact(2.248, 41.45);
  assert.deepEqual(
    [25000, 22000, 17000, 12000, 5000].map((distance) =>
      detailAt(home, distance),
    ),
    [0, 0, 0.5, 1, 1],
  );
  assert.equal(detailAt({ x: 13800, z: 0 }, 8000), 0.5);
  assert.equal(detailAt({ x: 15000, z: 0 }, 8000), 0);
});
