import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
// Interpretive miniature landmarks. Heights and bases deliberately amplified.
export function monuments() {
  const all = new T.Group(),
    buckets = new Map();
  let ox = 0,
    oz = 0,
    scale = 1,
    angle = 0;
  function origin(x, z, s, a) {
    ox = x;
    oz = z;
    scale = s;
    angle = a;
  }
  function shape(g, x, y, z, c, light = 0, tilt = 0, spin = 0) {
    const key = c + "-" + light;
    if (!buckets.has(key)) buckets.set(key, { c, light, parts: [] });
    g.rotateZ(tilt);
    g.rotateY(spin);
    g.translate(x, y, z);
    g.scale(scale, scale, scale);
    g.rotateY(angle);
    g.translate(ox, 0, oz);
    buckets.get(key).parts.push(g.index ? g.toNonIndexed() : g);
  }
  const box = (x, y, z, w, h, d, c, light, tilt, spin) =>
    shape(new T.BoxGeometry(w, h, d), x, y, z, c, light, tilt, spin);
  const cone = (x, y, z, r, b, h, c, light = 0, n = 12) =>
    shape(new T.CylinderGeometry(r, b, h, n), x, y, z, c, light);
  const ball = (x, y, z, r, c, light) =>
    shape(new T.SphereGeometry(r, 10, 8), x, y, z, c, light);
  const gold = 0xffd051,
    cream = 0xffe6be,
    stone = 0xd6a164,
    honey = 0xebbc79,
    ochre = 0xc38a56,
    dark = 0x774337,
    glow = 0xff8a30;
  origin(-1280, -943, 4.1, 0.76);
  box(0, 8, 0, 81, 18, 98, stone);
  box(0, 26, 0, 53, 43, 86, cream);
  box(0, 28, 0, 80, 40, 34, ochre);
  for (let j = -3; j <= 3; j++) {
    box(0, 45, j * 12, 43, 8, 13, honey);
    cone(-22, 49, j * 12, 1, 7, 30, stone);
    cone(22, 49, j * 12, 1, 7, 30, stone);
  }
  for (let sign of [-1, 1]) {
    for (let j = -3; j <= 3; j++)
      box(j * 7, 23, sign * 44, 4, 30, 4, dark, glow);
    cone(0, 55, sign * 38, 1, 23, 44, stone);
  }
  function spire(x, z, h, w, top) {
    const b = h * 0.37,
      tip = h * 0.95;
    cone(x, b * 0.5, z, w, w * 1.27, b, honey);
    cone(x, (tip + b) / 2, z, w * 0.32, w, tip - b, stone);
    for (let k = 0; k < 8; k++) {
      const theta = (k * Math.PI) / 4;
      const rib = new T.CylinderGeometry(w * 0.06, w * 0.115, tip - b, 5);
      rib.rotateZ((0.68 * w) / (tip - b));
      rib.translate(0.67 * w, 0, 0);
      rib.rotateY(theta);
      shape(rib, x, (b + tip) / 2, z, cream, 0);
    }
    for (let j = 0; j < 7; j++) {
      const y = b + ((tip - b) * (j + 0.5)) / 7,
        rad = w * (1 - (0.68 * (j + 0.5)) / 7);
      cone(x, y, z, rad + 0.07, rad + 0.2, h * 0.021, ochre);
    }
    cone(x, tip, z, w * 0.39, w * 0.53, h * 0.05, honey, glow);
    ball(x, h, z, w * 0.4, top, gold);
    box(x, h + 3, z, 1.3, 9, 1.3, cream, glow);
    box(x, h + 5, z, 6, 1.4, 1.4, cream, glow);
  }
  for (const s of [-1, 1])
    for (const i of [-3, -1, 1, 3])
      spire(
        i * 7.5,
        s * 37,
        (Math.abs(i) === 1 ? 116 : 99) + (s === 1 ? 0 : 8),
        6.3,
        Math.abs(i) > 1 ? 0xf47342 : gold,
      );
  for (const x of [-15, 15])
    for (const z of [-14, 14]) spire(x, z, 126, 7.5, cream);
  spire(0, 0, 169, 12, gold);
  spire(-33, 0, 130, 7, cream);
  spire(33, 0, 108, 7, cream);
  origin(30, -932, 3.5, 0.22);
  for (let i = 0; i < 35; i++) {
    const radius = (t) =>
      20 *
      (t < 0.45 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.45) / 0.55) ** 2)));
    const c =
      i < 5
        ? 0x996c58
        : i < 12
          ? 0x9a8885
          : i < 21
            ? 0x6797af
            : i < 30
              ? 0x4793ac
              : 0x84b9cc;
    cone(
      0,
      i * 4.12 + 2,
      0,
      radius((i + 1) / 35),
      radius(i / 35),
      4.15,
      c,
      i % 3 === 0 ? 0x31a0ff : 0x5c2c6e,
      32,
    );
    cone(
      0,
      i * 4.12,
      0,
      radius(i / 35) + 0.15,
      radius(i / 35) + 0.15,
      0.64,
      0xd7e9ef,
      0x3461ed,
      32,
    );
  }
  for (let t = 0; t < 12; t++) {
    const v = (Math.PI / 6) * t;
    box(19.8 * Math.sin(v), 35, 19.8 * Math.cos(v), 1.2, 70, 1.2, 0x95c6d9);
  }
  origin(-741, 363, 2.4, -0.54);
  const brick = 0xc06c49;
  for (let s of [-1, 1]) {
    box(11 * s, 12, 0, 10, 24, 11, brick);
    for (let j of [-5, 5]) cone(15 * s, 15, j, 2.2, 2.3, 30, brick);
  }
  box(0, 26, 0, 36, 9, 12, brick);
  box(0, 30, 0, 36, 2, 13, cream, glow);
  for (let i = 0; i < 10; i++) box(3.6 * i - 16.2, 32, 0, 1.3, 2, 12, honey);
  for (let t = 0; t < 14; t++) {
    const v = ((t + 0.5) * Math.PI) / 14;
    box(8 * Math.cos(v), 16 + 8 * Math.sin(v), 0, 3.4, 2.2, 11, brick, 0, v);
  }
  for (let i = 0; i < 2; i++) {
    origin(515 - i * 132, 930 - i * 62, 2.12, 0.76);
    const glass = i === 0 ? 0x668ba3 : 0x81b4c6;
    box(0, 76, 0, 38, 151, 35, glass);
    for (let j = 0; j < 37; j++)
      box(
        0,
        j * 4 + 1,
        0,
        39,
        0.8,
        36,
        i ? cream : 0xabc4d3,
        j % 4 ? 0x173b6b : 0xffae51,
      );
    for (let s of [-1, 1]) {
      for (let q of [-1, 1]) box(s * 19, 78, 18 * q, 2, 156, 2, cream);
      if (!i)
        for (let y = 0; y < 4; y++)
          for (let q of [-1, 1])
            box(0, 19 + y * 38, 18 * s, 1.5, 53, 1.5, cream, 0, q * 0.788);
    }
    box(0, 153, 0, 41, 4, 38, cream);
  }
  // Sea-facing sail and a flotilla on the waterfront.
  origin(-23, 2953, 2.35, 0.55);
  for (let i = 0; i < 27; i++) {
    const w = 75 - 62 * (i / 27) ** 2;
    box((w - 70) * 0.5, 2 + i * 3.8, 0, w, 3.88, 27, 0x68aabc);
    box((w - 70) * 0.5, i * 3.8, 0, w + 1, 0.7, 28, 0xafd9ed, 0x357abc);
  }
  for (let [x, z, s] of [
    [1450, 1510, 1],
    [1477, 1640, 0.8],
    [2200, 710, 0.7],
    [2000, 980, 1.2],
    [600, 2610, 1],
    [900, 2550, 0.7],
    [2600, 540, 1],
    [1250, 2200, 1.3],
    [1780, 1400, 0.6],
    [2510, 1070, 1.2],
    [2820, 340, 0.8],
    [3600, 270, 1.2],
  ]) {
    origin(x, z, s * 1.6, x % 5);
    box(0, 4, 0, 33, 6, 9, 0xf5fcff);
    box(0, 22, 0, 1, 41, 1, 0xc0ad8e);
    const verts = new Float32Array([
      -1, 42, 0, -1, 11, 0, -15, 11, 0, 1, 38, 0, 1, 10, 0, 13, 10, 0,
    ]);
    const sail = new T.BufferGeometry();
    sail.setAttribute("position", new T.BufferAttribute(verts, 3));
    sail.computeVertexNormals();
    sail.setAttribute("uv", new T.BufferAttribute(new Float32Array(12), 2));
    shape(sail, 0, 0, 0, 0xfffff8);
  }
  for (const { parts, c, light } of buckets.values()) {
    const g = mergeGeometries(parts);
    all.add(
      new T.Mesh(
        g,
        new T.MeshStandardMaterial({
          color: c,
          emissive: light,
          side: T.DoubleSide,
          roughness: 0.7,
        }),
      ),
    );
  }
  return all;
}
