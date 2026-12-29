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
  if (distance > 17500) return [];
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
