import { blockId } from "./tiles.mjs";
// Pack one low-detail rectangular prism per footprint. Align it with the
// longest facade so blocks follow the Eixample grid and leave streets open.
// Large courtyards and L-shaped buildings should not fill the entire box.
export function skyline(houses, tops, tile) {
  const packed = Array.from({ length: 25 }, () => []);
  for (const [index, [, ring]] of houses.entries()) {
    if (!tops[index]) continue;
    let length = 0,
      angle = 0,
      area = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const dx = ring[i] - ring[j],
        dz = ring[i + 1] - ring[j + 1];
      area += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
      if (dx * dx + dz * dz > length) {
        length = dx * dx + dz * dz;
        angle = Math.atan2(dz, dx);
      }
    }
    if (!length || !area) continue;
    // Quantize the orientation to 180 discrete half-turn directions.
    const degrees = (Math.round((angle * 180) / Math.PI) + 180) % 180;
    const c = Math.cos((degrees * Math.PI) / 180),
      s = Math.sin((degrees * Math.PI) / 180);
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      const u = c * ring[i] + s * ring[i + 1],
        v = c * ring[i + 1] - s * ring[i];
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const w = u1 - u0,
      d = v1 - v0;
    const fit = Math.min(0.96, Math.sqrt(Math.abs(area) / (2 * w * d)));
    packed[blockId(tile, ring[0], ring[1])].push(
      Math.round((c * (u1 + u0) - s * (v1 + v0)) / 2),
      Math.round((s * (u1 + u0) + c * (v1 + v0)) / 2),
      Math.max(1, Math.round(w * fit)),
      Math.max(1, Math.round(d * fit)),
      degrees,
      Math.round(tops[index] / 100),
      index % 12,
    );
  }
  return packed;
}
