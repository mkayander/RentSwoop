import assert from "node:assert/strict";
import test from "node:test";
import {
  cities,
  constrain,
  extent,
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

await test("both ends of the coast are in City for confirmed and approximate homes", () => {
  for (const [lon, lat] of [
    [2.248, 41.45],
    [2.22, 41.43],
    [2.1, 41.36],
    [2.006, 41.305],
    [1.982, 41.281],
  ]) {
    const home = exact(lon, lat);
    const estimated = area(lon, lat);
    assert.ok(home.placed && home.regional);
    assert.ok(estimated.placed && estimated.regional);
    assert.equal(estimated.precision, "area");
    assert.equal(estimated.uncertainty, 300);
    assert.equal(estimated.x, home.x);
    assert.equal(estimated.z, home.z);
  }
  for (const home of [exact(2.45, 41.54), area(2.45, 41.54)]) {
    assert.equal(home.placed, false);
    assert.equal(home.regional, true);
  }
  assert.equal(
    projectHome({ precision: "unknown", area: "Badalona" }, 0, []).placed,
    false,
  );
  assert.equal(inCity(null, null), false);
  assert.equal(inCity(NaN, 0), false);
});

await test("camera bounds match selectable points and every town opens on a detailed tile", () => {
  const edge = { x: extent.left, z: extent.bottom, zoom: 0 };
  constrain(edge, 0.07);
  assert.equal(edge.zoom, 0.07);
  assert.equal(inCity(edge.x, edge.z), true);
  assert.equal(inCity(edge.x - 1, edge.z), false);
  assert.equal(inCity(edge.x, edge.z + 1), false);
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
  const homes = [exact(2.248, 41.45), exact(1.982, 41.281), area(2.1, 41.34)];
  for (const [w, h, scale] of [
    [390, 560, 11700],
    [970, 820, 9100],
    [1380, 640, 5940],
  ]) {
    const bounds = framing(w, h, scale);
    const view = bounds.fit([...homes, { placed: false, x: NaN, z: NaN }]);
    assert.ok(view.zoom >= bounds.minZoom && view.zoom < 0.83);
    assert.equal(view.bearing, 0);
    assert.equal(view.tilt, 0);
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
