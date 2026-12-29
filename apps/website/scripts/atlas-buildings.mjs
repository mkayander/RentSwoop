// The map uses integer metres. Rotate each ring to a common start to match
// repeated tile features without conflating footprints with different courtyards.
function ringKey(ring) {
  let first = 0;
  for (let j = 2; j < ring.length; j += 2)
    if (
      ring[j] < ring[first] ||
      (ring[j] === ring[first] && ring[j + 1] < ring[first + 1])
    )
      first = j;
  return ring.slice(first).concat(ring.slice(0, first)).join(",");
}

function roofHeights(houses) {
  const unique = new Map();
  const tops = houses.map(([h], i) =>
    Math.round(Math.max(6, h) * (1150 + (i % 7) * 43)),
  );
  for (const [i, [, outer, ...holes]] of houses.entries()) {
    const key = [ringKey(outer), ...holes.map(ringKey).sort()].join(";");
    const prev = unique.get(key);
    if (prev !== undefined) {
      if (tops[prev] >= tops[i]) {
        tops[i] = 0;
        continue;
      }
      tops[prev] = 0;
    }
    unique.set(key, i);
  }

  // Distinct parts of a building can also overlap. Break ties in the
  // illustrative roof height only for overlapping bounds, in millimetres.
  const bounds = Array.from(unique.values(), (i) => {
    const ring = houses[i][1];
    let left = Infinity,
      right = -Infinity,
      near = Infinity,
      far = -Infinity;
    for (let j = 0; j < ring.length; j += 2) {
      left = Math.min(left, ring[j]);
      right = Math.max(right, ring[j]);
      near = Math.min(near, ring[j + 1]);
      far = Math.max(far, ring[j + 1]);
    }
    return { i, left, right, near, far };
  }).sort((a, b) => a.left - b.left);
  let active = [];
  for (const box of bounds) {
    active = active.filter((b) => b.right > box.left);
    const neighbors = active.filter(
      (b) => b.far > box.near && b.near < box.far,
    );
    while (neighbors.some((b) => Math.abs(tops[b.i] - tops[box.i]) < 50))
      tops[box.i] += 50;
    active.push(box);
  }
  return tops;
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Same-direction edges describe overlapping building parts. Opposite
// directions meet at a party wall. Split at every endpoint so a partial
// overlap still leaves the uncovered portions of a longer facade intact.
function expose(edges, walls) {
  if (edges.length === 1) return;
  const points = new Map();
  for (const e of edges) {
    points.set(e.lo, e.start);
    points.set(e.hi, e.end);
  }
  const ends = [...points.keys()].sort((a, b) => a - b);
  const patches = new Map();
  for (let j = 1; j < ends.length; j++) {
    const a = ends[j - 1],
      b = ends[j];
    let forward, reverse;
    for (const e of edges) {
      if (e.lo > a || e.hi < b) continue;
      if (e.forward) {
        if (!forward || e.h > forward.h) forward = e;
      } else if (!reverse || e.h > reverse.h) reverse = e;
    }
    const front = forward?.h ?? 0,
      back = reverse?.h ?? 0;
    if (front === back) continue;
    const owner = front > back ? forward : reverse;
    const spans = patches.get(owner) ?? [];
    const base = Math.min(front, back);
    const prev = spans.at(-1);
    const [x, z] = points.get(b);
    if (
      prev &&
      prev[4] === base &&
      prev[2] === points.get(a)[0] &&
      prev[3] === points.get(a)[1]
    ) {
      prev[2] = x;
      prev[3] = z;
    } else spans.push([...points.get(a), x, z, base]);
    patches.set(owner, spans);
  }
  // Sparse overrides per house, ring and edge. Null draws the original wall,
  // a number trims its base and an array replaces it with zero or more spans.
  for (const e of edges) {
    const spans = patches.get(e) ?? [];
    const axis = e.start[0] === e.end[0] ? 1 : 0;
    const full =
      spans.length === 1 &&
      spans[0][axis] === e.lo &&
      spans[0][axis + 2] === e.hi;
    if (full && spans[0][4] === 0) continue;
    const house = (walls[e.i] ??= []);
    const ring = (house[e.j] ??= []);
    ring[e.a / 2] = full ? spans[0][4] : spans;
  }
}

export function buildingFaces(houses) {
  const tops = roofHeights(houses),
    walls = [],
    passes = Math.max(1, Math.ceil(houses.length / 45000));
  // Shard by line, never by building. Cap peak memory for large extracts
  // while keeping all potentially overlapping edges in the same pass.
  for (let pass = 0; pass < passes; pass++) {
    const lines = new Map();
    for (const [i, f] of houses.entries()) {
      if (!tops[i]) continue;
      for (let j = 1; j < f.length; j++) {
        const ring = f[j];
        for (let a = 0; a < ring.length; a += 2) {
          const x = ring.at(a - 2),
            z = ring.at(a - 1),
            u = ring[a],
            v = ring[a + 1];
          const dx = u - x,
            dz = v - z;
          if (!dx && !dz) continue;
          // Canonical integer line equation. Use x along non-vertical lines.
          const forward = dx > 0 || (!dx && dz > 0);
          const divisor = gcd(Math.abs(dx), Math.abs(dz)) * (forward ? 1 : -1);
          const intercept = (dx * z - dz * x) / divisor;
          if (Math.abs(intercept) % passes !== pass) continue;
          const key = [dx / divisor, dz / divisor, intercept].join(",");
          const start = forward ? [x, z] : [u, v],
            end = forward ? [u, v] : [x, z];
          const edges = lines.get(key) ?? [];
          edges.push({
            i,
            j,
            a,
            h: tops[i],
            forward,
            start,
            end,
            lo: start[dx ? 0 : 1],
            hi: end[dx ? 0 : 1],
          });
          lines.set(key, edges);
        }
      }
    }
    for (const edges of lines.values()) {
      if (edges.length < 2) continue;
      edges.sort((a, b) => a.lo - b.lo);
      // Axis-aligned streets can put hundreds of independent buildings
      // on one line. Only compare connected runs of overlapping spans.
      for (let i = 0; i < edges.length;) {
        let j = i + 1,
          end = edges[i].hi;
        while (j < edges.length && edges[j].lo < end) {
          end = Math.max(end, edges[j].hi);
          j++;
        }
        if (j > i + 1) expose(edges.slice(i, j), walls);
        i = j;
      }
    }
  }
  return { tops, walls };
}
