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

export function detailCache(load, create, redraw) {
  const active = new Map();
  function remove(tile, entry) {
    active.delete(tile);
    entry.request.abort();
    entry.value?.dispose();
  }
  function update(view, distance) {
    const wanted = nearby(view, distance);
    for (const [tile, entry] of active) {
      if (!wanted.includes(tile)) remove(tile, entry);
    }
    for (const tile of wanted) {
      if (active.has(tile)) continue;
      const request = new AbortController();
      const entry = { request };
      active.set(tile, entry);
      load(tile.file, request.signal)
        .then((data) => {
          if (request.signal.aborted) return;
          entry.value = create(tile, data);
          redraw();
        })
        .catch(() => {
          // Retain the overview on network failure. Leaving the tile and
          // returning retries it without a request loop on every redraw.
        });
    }
    return Array.from(active.values(), (e) => e.value).filter(Boolean);
  }
  return {
    update,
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
