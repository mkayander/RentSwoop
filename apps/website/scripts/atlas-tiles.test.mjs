import { test } from "node:test";
import assert from "node:assert/strict";
import { tiles, nearby, detailCache } from "../atlas/tiles.mjs";
import { readTile } from "./atlas-tiles.mjs";
import { cities } from "../atlas/extent.mjs";

await test("the complete tile set covers both coasts, with neighborhoods on either side of Badalona's seam", async () => {
  assert.equal(tiles.length, 72);
  for (const tile of tiles) {
    const [houses, water, roads] = await readTile(tile);
    assert.ok(houses.length || roads.length || water.length, tile.file);
    for (const [name, x, z] of cities) {
      if (
        x >= tile.left &&
        x < tile.right &&
        z >= tile.top &&
        z < tile.bottom
      ) {
        assert.ok(houses.length > 200 && roads.length > 200, name);
      }
    }
    if (["0_-2.json.gz", "1_-2.json.gz", "-4_2.json.gz"].includes(tile.file)) {
      assert.ok(houses.length > 2000 && roads.length > 1000);
      assert.ok(water.some(([kind]) => kind === "ocean"));
    }
  }
  for (let x = -27000; x < 13000; x += 530)
    for (let z = -13000; z < 22000; z += 530) {
      const visible = nearby({ x, z }, 10200);
      assert.ok(visible.length > 0 && visible.length <= 4);
    }
});
await test("jumping prevents late tiles replacing the current view and releases abandoned resources", async () => {
  const pending = [],
    released = [],
    loaded = [];
  const cache = detailCache(
    (file, signal) =>
      new Promise((resolve) => pending.push({ file, signal, resolve })),
    (_, file) => {
      loaded.push(file);
      return { dispose: () => released.push(file) };
    },
    () => {},
  );
  const center = { x: 0, z: 0 },
    badalona = { x: 4864, z: -6044 };
  cache.update(center, 9000);
  cache.update(center, 9000);
  assert.equal(pending.length, 4);
  cache.update(badalona, 9000);
  assert.ok(pending.some((p) => p.signal.aborted));
  for (const p of pending) p.resolve(p.file);
  await Promise.resolve();
  assert.deepEqual(
    loaded.sort((a, b) => a.localeCompare(b)),
    nearby(badalona, 9000)
      .map((t) => t.file)
      .sort((a, b) => a.localeCompare(b)),
  );
  assert.deepEqual(cache.update(badalona, 35000), []);
  assert.deepEqual(
    released.sort((a, b) => a.localeCompare(b)),
    loaded,
  );
  cache.dispose();
  assert.deepEqual(
    released.sort((a, b) => a.localeCompare(b)),
    loaded,
  );
});
await test("failed detail leaves overview usable and retries only after leaving the tile", async () => {
  let requests = 0;
  const cache = detailCache(
    async () => {
      requests++;
      throw Error("offline");
    },
    () => assert.fail(),
    () => assert.fail(),
  );
  const point = { x: 2500, z: -7500 };
  cache.update(point, 4000);
  await Promise.resolve();
  assert.deepEqual(cache.update(point, 4000), []);
  assert.equal(requests, 1);
  cache.update(point, 40000);
  cache.update(point, 4000);
  assert.equal(requests, 2);
  cache.dispose();
});
