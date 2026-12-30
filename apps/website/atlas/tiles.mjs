import { extent } from "./extent.mjs";
const { left, top, right, bottom, step } = extent;
export const tiles = [];
for (let x = left; x < right; x += step) {
  for (let z = top; z < bottom; z += step) {
    tiles.push({
      left: x,
      top: z,
      right: x + step,
      bottom: z + step,
      file: x / step + "_" + z / step + ".json.gz",
    });
  }
}

// Use the same ownership rule for both meshes. A footprint belongs to
// exactly one kilometre block even if it straddles a delivery tile edge.
export function blockId(tile, x, z) {
  const cell = (delta) => Math.min(4, Math.max(0, Math.floor(delta / 1000)));
  return cell(x - tile.left) + 5 * cell(z - tile.top);
}

export function blocksInView(t, intersects, view, full, previous, mobile) {
  let visible = 0,
    detail = 0;
  for (let id = 0; id < 25; id++) {
    const left = t.left + (id % 5) * 1000,
      top = t.top + Math.floor(id / 5) * 1000;
    if (!intersects({ left, top, right: left + 1000, bottom: top + 1000 }))
      continue;
    const bit = 1 << id;
    visible |= bit;
    // Keep a block for an extra 300 m on the way out so a small pan
    // around the refinement boundary doesn't churn its geometry.
    const threshold = (mobile ? 1500 : 2000) + (previous & bit ? 300 : 0);
    if (full && Math.hypot(left + 500 - view.x, top + 500 - view.z) < threshold)
      detail |= bit;
  }
  return { visible, detail };
}

// Draw at most four detailed tiles. The overview remains underneath while
// moving, at regional scales and when a detail request fails.
export function nearby(view, distance) {
  // Fetch before the camera starts lifting buildings at 22 km.
  if (distance > 24000) return [];
  const radius = Math.min(step / 2, distance * 0.66);
  const gap = (t) =>
    Math.hypot(
      Math.max(t.left - view.x, 0, view.x - t.right),
      Math.max(t.top - view.z, 0, view.z - t.bottom),
    );
  return tiles.filter((t) => gap(t) < radius).sort((a, b) => gap(a) - gap(b));
}

// A tilted, off-center view can include tiles well beyond the camera target.
// Test volumes, not ground centers. Account for roofs across ownership edges.
export function visibleTiles(view, distance, intersects) {
  if (distance >= 22000) return [];
  const gap = (t) =>
    Math.hypot(
      (t.left + t.right) / 2 - view.x,
      (t.top + t.bottom) / 2 - view.z,
    );
  return tiles.filter(intersects).sort((a, b) => gap(a) - gap(b));
}

export function detailCache(load, create, redraw) {
  const active = new Map();
  function remove(tile, entry) {
    active.delete(tile);
    entry.request?.abort();
    entry.value?.dispose();
  }
  function update(view, distance, wanted = nearby(view, distance), limit = 4) {
    for (const [tile, entry] of active) {
      if (!wanted.includes(tile)) remove(tile, entry);
    }
    let pending = 0;
    for (const entry of active.values()) if (entry.pending) pending++;
    for (const tile of wanted) {
      if (active.has(tile)) continue;
      if (pending >= limit) break;
      const request = new AbortController();
      const entry = { request, pending: true };
      pending++;
      active.set(tile, entry);
      load(tile.file, request.signal)
        .then((data) => {
          if (request.signal.aborted) return;
          entry.value = create(tile, data);
          entry.pending = false;
          redraw();
        })
        .catch(() => {
          if (request.signal.aborted) return;
          entry.pending = false;
          redraw();
          // Keep the failed entry until departure to avoid retry loops.
        });
    }
    return Array.from(active.values(), (e) => e.value).filter(Boolean);
  }
  return {
    update,
    has: (tile) => active.has(tile),
    pending: (tile) => active.get(tile)?.pending,
    seed(tile, build) {
      const entry = active.get(tile);
      if (entry?.value) return;
      entry?.request?.abort();
      active.set(tile, { value: create(tile, build()) });
    },
    dispose() {
      for (const [tile, entry] of active) remove(tile, entry);
    },
  };
}

// A tile may finish decoding after the camera has already zoomed in.
// Ease it into the current frame. The camera, not elapsed time, sets
// the upper bound so a zoom-out never leaves ghost buildings behind.
export function fadeIn(redraw, env = window) {
  let frame = 0;
  function paint() {
    frame = 0;
    redraw();
  }
  return {
    strength(tile, detail) {
      if (!detail) return 0;
      tile.ready ||= env.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (tile.ready) return detail;
      const now = env.performance.now();
      tile.start ??= now;
      const t = Math.min(1, (now - tile.start) / 200);
      tile.ready = t >= 1;
      if (!tile.ready && !frame) frame = env.requestAnimationFrame(paint);
      return detail * t * t * (3 - 2 * t);
    },
    dispose() {
      if (frame) env.cancelAnimationFrame(frame);
    },
  };
}
