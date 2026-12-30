import { test } from "node:test";
import assert from "node:assert/strict";
import { neighborhood, unpack } from "../atlas/city.js";
import {
  tiles,
  nearby,
  detailCache,
  fadeIn,
  blockId,
  blocksInView,
  visibleTiles,
} from "../atlas/tiles.mjs";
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

await test("detail loads in advance of the transition and stays local to the city", () => {
  const view = { x: 0, z: 0 };
  assert.equal(nearby(view, 24001).length, 0);
  assert.equal(nearby(view, 24000).length, 4);
  assert.deepEqual(nearby({ x: 37000, z: 0 }, 12000), []);
});

await test("a failed overview leaves regional ground available and can be retried", async (t) => {
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  assert.deepEqual(await unpack(), { overview: null });
  fetch.mock.mockImplementation(async () =>
    Response.json([[], [], [], [], []]),
  );
  assert.deepEqual(await unpack(), { overview: [[], [], [], [], []] });
});

await test("late tiles share one fade frame, respect zoom-out and reduced motion, and cancel cleanly", () => {
  let now = 0,
    reduced = false,
    redraws = 0,
    next = 0;
  const frames = new Map();
  const fades = fadeIn(() => redraws++, {
    performance: { now: () => now },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame(fn) {
      frames.set(++next, fn);
      return next;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
  });
  const a = {},
    b = {};
  assert.equal(fades.strength(a, 0), 0);
  assert.equal(frames.size, 0);
  assert.equal(fades.strength(a, 1), 0);
  assert.equal(fades.strength(b, 1), 0);
  assert.equal(frames.size, 1);
  const paint = frames.get(next);
  frames.delete(next);
  now = 100;
  paint();
  assert.equal(redraws, 1);
  assert.equal(fades.strength(a, 0.5), 0.25);
  assert.equal(fades.strength(b, 1), 0.5);
  assert.equal(fades.strength(a, 0), 0);
  now = 200;
  assert.equal(fades.strength(a, 1), 1);
  assert.equal(fades.strength(a, 0.5), 0.5);
  reduced = true;
  assert.equal(fades.strength({}, 0.75), 0.75);
  fades.dispose();
  assert.equal(frames.size, 0);
});

import * as T from "three";
import { skyline } from "../atlas/skyline-data.mjs";
import { skylineMesh } from "../atlas/skyline.js";

await test("the tilted view keeps distant buildings beyond the old radius and culls off-screen blocks", () => {
  const view = { x: 500, z: 500 };
  const tile = tiles.find((t) => t.left === 0 && t.top === 0);
  const hit = (t) =>
    t.left < 8000 && t.right > 0 && t.top < 3500 && t.bottom > 0;
  const visible = visibleTiles(view, 10000, hit);
  assert.equal(visible.length, 2);
  assert.ok(visible.some((t) => t.left === 5000));
  assert.deepEqual(visibleTiles(view, 23000, hit), []);
  const mask = blocksInView(tile, hit, view, true, 0, false);
  assert.ok(mask.visible & (1 << 4));
  assert.ok(!(mask.detail & (1 << 4)));
  assert.ok(!(mask.visible & (1 << 24)));
  assert.ok(mask.detail & 1);
  assert.equal(blockId(tile, -1, 5001), 20);
  const shifted = { x: 2650, z: 500 };
  assert.ok(
    blocksInView(tile, hit, shifted, true, mask.detail, false).detail & 1,
  );
  assert.equal(blocksInView(tile, hit, shifted, true, 0, false).detail & 1, 0);
  assert.equal(
    blocksInView(tile, hit, view, false, mask.detail, false).detail,
    0,
  );
});

await test("each visible building has one level of detail and leaving a block releases its mesh", () => {
  const tile = { left: 0, top: 0 };
  const houses = [
    [12, [990, 0, 1010, 20, 1000, 30, 980, 10]],
    [20, [3000, 0, 3050, 0, 3050, 15, 3000, 15]],
    [10, [3000, 0, 3050, 0, 3050, 15, 3000, 15]],
  ];
  const faces = { tops: [12000, 20000, 0], walls: [null, null, null] };
  const packed = skyline(houses, faces.tops, tile);
  assert.equal(packed[0][4], 45);
  assert.equal(packed.flat().length, 14);
  const low = skylineMesh(packed, {}, Array(12).fill(0xffcc88), { value: 0 });
  low.show(-1);
  assert.equal(low.mesh.material.uniforms.count.value, 2);
  const group = new T.Group();
  const near = neighborhood([houses, [], [], [], [], faces], tile, group, {});
  near.show(1, 1, false);
  low.show(~1);
  assert.equal(group.children.length, 1);
  assert.equal(low.mesh.material.uniforms.count.value, 1);
  const first = group.children[0];
  let disposed = false;
  first.geometry.addEventListener("dispose", () => {
    disposed = true;
  });
  near.show(1, 1, true);
  assert.equal(group.children[0], first);
  assert.equal(first.material.uniforms.dusk.value, 1);
  near.show(8, 1, true);
  assert.ok(disposed);
  assert.equal(group.children.length, 1);
  near.dispose();
  low.show(0);
  assert.equal(group.children.length, 0);
  assert.equal(low.mesh.visible, false);
  low.mesh.geometry.dispose();
  low.mesh.material.dispose();
});

await test("bounded skyline downloads reuse local detail and ignore stale network completions", async () => {
  const pending = [];
  let disposed = 0;
  const cache = detailCache(
    (file, signal) =>
      new Promise((resolve) => pending.push({ file, signal, resolve })),
    (_, name) => ({ name, dispose: () => disposed++ }),
    () => {},
  );
  const update = () => cache.update({}, 9000, tiles.slice(0, 4), 2);
  update();
  assert.equal(pending.length, 2);
  cache.seed(tiles[0], () => "local");
  assert.ok(pending[0].signal.aborted);
  pending[0].resolve("obsolete");
  await Promise.resolve();
  assert.equal(update()[0].name, "local");
  assert.equal(pending.length, 3);
  cache.seed(tiles[0], () => assert.fail("should reuse the active tile"));
  cache.dispose();
  assert.equal(disposed, 1);
  assert.ok(pending.every((p) => p.signal.aborted));
});

await test("skyline batches fit 128 houses per row and release their data texture", () => {
  const packed = Array.from({ length: 25 }, () => []);
  for (let i = 0; i < 129; i++) packed[0].push(i, i, 7, 10, 90, 201, 0);
  const low = skylineMesh(packed, {}, [0xf5dec8], { value: 0 });
  low.show(1);
  assert.equal(low.mesh.geometry.instanceCount, 2);
  const texture = low.mesh.material.uniforms.blocks.value;
  assert.equal(texture.image.height, 2);
  assert.equal(texture.image.data[128 * 8 + 3], 0xf5dec8);
  let freed = false;
  texture.addEventListener("dispose", () => {
    freed = true;
  });
  low.mesh.geometry.dispose();
  low.mesh.material.dispose();
  assert.ok(freed);
});
