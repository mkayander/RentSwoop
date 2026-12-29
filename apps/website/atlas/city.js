import * as T from "three";
import earcut from "earcut";
import { monuments } from "./monuments.js";
import { extent, region } from "./extent.mjs";
import { detailCache, fadeIn } from "./tiles.mjs";
import { load, loadOverview } from "./map-data.mjs";
import {
  regionalMap,
  seaColor,
  feather,
  backdrop,
  haze,
} from "./region-ground.mjs";
export async function unpack() {
  // The regional ground and independent tiles remain available when
  // the intermediate layer cannot be fetched or decoded.
  return { overview: await loadOverview().catch(() => null) };
}
function dice(seed = 74) {
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function path(c, arr) {
  c.moveTo(arr[0], arr[1]);
  for (let i = 2; i < arr.length; i += 2) c.lineTo(arr[i], arr[i + 1]);
}
const color = (n, t = 1) => [
  Math.min(255, (n >> 16) * t),
  Math.min(255, ((n >> 8) & 255) * t),
  Math.min(255, (n & 255) * t),
];
const wallTints = [
  0xf1dfcb, 0xe7d2bb, 0xf7ebd8, 0xf2ceac, 0xeac9ae, 0xffebcc, 0xf5dec8,
  0xfff1de,
];
const roofs = [
  0xe9a17f, 0xe2af93, 0xeec49d, 0xf4ddc6, 0xf7d7b6, 0xffe6ca, 0xeeb693,
  0xeeb595, 0xf1cbae, 0xf5dcc2, 0xf4dfc6, 0xd99071,
];
const pick = (arr, i) => arr[i % arr.length];
function height(f, i, faces) {
  if (faces) return faces.tops[i] / 1000;
  return Math.max(6, f[0]) * (1.15 + (i % 7) * 0.043);
}
export function basemap(
  [houses, water, roads, green, land, faces],
  night,
  flat = false,
  mobile = false,
  bounds = extent,
) {
  const r = dice(),
    canvas = document.createElement("canvas"),
    overview = bounds === extent,
    width = bounds.right - bounds.left,
    depth = bounds.bottom - bounds.top,
    size = overview ? (mobile ? 2048 : 4096) : mobile ? 1280 : 2048;
  canvas.width = size;
  canvas.height = Math.round((size * depth) / width);
  const c = canvas.getContext("2d", { alpha: overview });
  c.scale(size / width, canvas.height / depth);
  c.translate(-bounds.left, -bounds.top);
  c.fillStyle = night ? "#263247" : "#ead9bd";
  c.fillRect(bounds.left, bounds.top, width, depth);
  function area(ob, fill) {
    c.beginPath();
    for (let i = 1; i < ob.length; i++) {
      path(c, ob[i]);
      c.closePath();
    }
    c.fillStyle = fill;
    c.fill("evenodd");
  }
  for (const ob of [...land, ...green]) {
    area(
      ob,
      ob[0] === "sand"
        ? night
          ? "#595148"
          : "#ffdf9a"
        : night
          ? "#142d37"
          : ["#98c688", "#aacd89", "#bad888", "#a4cc81"][Math.floor(r() * 4)],
    );
  }
  c.lineJoin = "round";
  c.lineCap = "round";
  for (const [cl, arr] of roads) {
    c.beginPath();
    path(c, arr);
    const main = ["primary", "trunk", "motorway", "secondary"].includes(cl);
    c.lineWidth = main ? 16 : cl === "tertiary" ? 12 : cl === "path" ? 3.5 : 7;
    c.strokeStyle = night
      ? main
        ? "#d69856"
        : cl === "path"
          ? "#435060"
          : "#867064"
      : main
        ? "#fff5db"
        : "#fff0d6";
    if (cl === "rail") {
      c.strokeStyle = night ? "#394661" : "#ccbbab";
      c.lineWidth = 4;
    }
    c.stroke();
    if (main) {
      c.lineWidth = 3;
      c.strokeStyle = night ? "#ffe9a9" : "#ffdb98";
      c.stroke();
    }
  }
  const sea = seaColor(c, night);
  // Fill the ocean as one shape before painting separate coastal details.
  // Antialiased edges of adjacent polygons otherwise leak lines of sand.
  if (overview) {
    c.beginPath();
    for (const [kind, ...rings] of water)
      if (kind === "ocean")
        for (const ring of rings) {
          path(c, ring);
          c.closePath();
        }
    c.fillStyle = sea;
    c.fill("evenodd");
  }
  for (const ob of water) {
    area(
      ob,
      ob[0] === "ocean" || ob[0] === "dock"
        ? sea
        : night
          ? "#164762"
          : "#65c7ce",
    );
    c.save();
    c.clip("evenodd");
    if (ob[0] === "ocean") {
      c.lineJoin = "round";
      const pts = ob[1];
      for (const [w, alpha] of [
        [100, 0.09],
        [37, 0.21],
        [12, 0.5],
      ]) {
        c.lineWidth = w;
        c.strokeStyle = "rgba(239,255,255," + alpha * (night ? 0.25 : 1) + ")";
        // Skip vector tile seams.
        c.beginPath();
        for (let i = 2; i < pts.length; i += 2) {
          let dx = pts[i] - pts[i - 2],
            dy = pts[i + 1] - pts[i - 1];
          if ((!dx || !dy) && Math.abs(dx + dy) > 45) continue;
          c.moveTo(pts[i - 2], pts[i - 1]);
          c.lineTo(pts[i], pts[i + 1]);
        }
        c.stroke();
      }
      if (overview) {
        c.restore();
        continue;
      }
      let minX = 1e5,
        minZ = 1e5,
        maxX = -1e5,
        maxZ = -1e5;
      for (let i = 0; i < pts.length; i += 2) {
        minX = Math.min(minX, pts[i]);
        minZ = Math.min(minZ, pts[i + 1]);
        maxX = Math.max(maxX, pts[i]);
        maxZ = Math.max(maxZ, pts[i + 1]);
      }
      for (let i = 0; i < ((maxX - minX) * (maxZ - minZ)) / 620; i++) {
        const x = minX + r() * (maxX - minX),
          z = minZ + r() * (maxZ - minZ),
          len = 3 + r() * 25;
        c.strokeStyle = "rgba(241,255,255," + r() * (night ? 0.14 : 0.43) + ")";
        c.lineWidth = 1 + r() * 2;
        c.beginPath();
        c.moveTo(x, z);
        c.lineTo(x + len, z - len * 0.38);
        c.stroke();
      }
    }
    c.restore();
  }
  for (let i = 0; i < houses.length; i++) {
    const h = height(houses[i], i, faces);
    if (!h) continue;
    c.save();
    c.translate(h * 0.5, -h * 0.23);
    area(houses[i], night ? "#040a2480" : "#77566a46");
    c.restore();
  }
  if (flat)
    for (let i = 0; i < houses.length; i++) {
      if (faces && !faces.tops[i]) continue;
      area(houses[i], night ? "#394763" : "#" + pick(roofs, i).toString(16));
      c.strokeStyle = night ? "#536785" : "#af907e";
      c.lineWidth = 1.5;
      c.stroke();
    }
  if (overview) feather(c, extent);
  return canvas;
}
// Use the opaque pass to draw the overview, detail, then roofs and walls.
// Fade to the overview before the tile boundary without flattening rooftops
// onto one another or writing stencil masks for fully transparent fragments.
const blend = {
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendSrcAlpha: T.OneFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
};
const fade = `(1.0 - smoothstep(1900.0, 2480.0, distance(localPoint, focus)))
 * smoothstep(0.0, 2400.0, min(min(localPoint.x - (${extent.left}.0), ${extent.right}.0 - localPoint.x), min(localPoint.y - (${extent.top}.0), ${extent.bottom}.0 - localPoint.y)))`;
// Batch each miniature into a single draw call. Day and night tints share geometry.
export function miniature(payload) {
  const [houses, , roads, greens, , faces] = payload;
  const r = dice();
  let sz = Math.max(2048, houses.length * 26);
  let pts = new Float32Array(sz * 3),
    day = new Uint8Array(sz * 3),
    night = new Uint8Array(sz * 3),
    idx = new Uint32Array(sz * 2);
  function grow(a) {
    const larger = new a.constructor(Math.ceil(a.length * 1.5));
    larger.set(a);
    return larger;
  }
  let count = 0,
    n = 0;
  function add(x, y, z, d, k) {
    if (count === sz) {
      pts = grow(pts);
      day = grow(day);
      night = grow(night);
      sz = Math.floor(pts.length / 3);
    }
    const i = count * 3;
    pts[i] = x;
    pts[i + 1] = y;
    pts[i + 2] = z;
    day[i] = d[0];
    day[i + 1] = d[1];
    day[i + 2] = d[2];
    night[i] = k[0];
    night[i + 1] = k[1];
    night[i + 2] = k[2];
    return count++;
  }
  function tri(a, b, c) {
    if (n + 3 > idx.length) idx = grow(idx);
    idx[n++] = a;
    idx[n++] = b;
    idx[n++] = c;
  }
  function side(a, b, c, d) {
    tri(a, b, c);
    tri(a, c, d);
  }
  function wall(x, z, u, v, base, h, d1, k1, d2, k2) {
    // Retain the original vertical gradient where a neighboring roof cuts
    // through the wall. The two faces share exactly the same sill height.
    if (base) {
      const blend = (bottom, top) =>
        bottom.map((c, i) => c + ((top[i] - c) * base) / h);
      d2 = blend(d2, d1);
      k2 = blend(k2, k1);
    }
    const start = add(x, base, z, d2, k2);
    add(u, base, v, d2, k2);
    add(u, h, v, d1, k1);
    add(x, h, z, d1, k1);
    side(start, start + 1, start + 2, start + 3);
  }
  function shade(x, z) {
    return 0.82 + (-x * 0.81 + z * 0.55) * 0.17;
  }
  for (const [i, f] of houses.entries()) {
    const h = height(f, i, faces),
      w = pick(wallTints, i),
      roof = pick(roofs, i),
      val = 0.86 + r() * 0.29,
      roofTint = 0.972 + r() * 0.05;
    // Keep tree placement and tints stable when skipping repeated footprints.
    if (!h) continue;
    const p = f.length === 2 ? f[1] : f.slice(1).flat(),
      holes = [];
    let b = count,
      total = 0;
    for (let j = 1; j < f.length - 1; j++) {
      total += f[j].length / 2;
      holes.push(total);
    }
    let top = earcut(p, holes),
      d = color(roof, roofTint),
      k = color(0x465577, val);
    for (let j = 0; j < p.length; j += 2) add(p[j], h, p[j + 1], d, k);
    for (let j = 0; j < top.length; j += 3)
      tri(b + top[j], b + top[j + 1], b + top[j + 2]);
    for (let j = 1; j < f.length; j++) {
      const ring = f[j],
        cuts = faces?.walls[i]?.[j];
      let x = ring.at(-2),
        z = ring.at(-1);
      for (let a = 0; a < ring.length; a += 2) {
        const u = ring[a],
          v = ring[a + 1],
          dx = u - x,
          dz = v - z,
          len = Math.sqrt(dx * dx + dz * dz) || 1;
        const factor = shade(dz / len, -dx / len),
          d1 = color(w, factor),
          d2 = color(w, 0.78 * factor),
          k1 = color(0x38456a, factor),
          k2 = color(0x17233e, factor);
        const cut = cuts?.[a / 2];
        if (Array.isArray(cut)) {
          for (const [x0, z0, x1, z1, base] of cut)
            wall(x0, z0, x1, z1, base / 1000, h, d1, k1, d2, k2);
        } else if (dx || dz)
          wall(x, z, u, v, (cut ?? 0) / 1000, h, d1, k1, d2, k2);
        x = u;
        z = v;
      }
    }
  }
  const leaves = [
    0x67934c, 0x56834b, 0x678e43, 0x7ca34a, 0x7da85b, 0x508765, 0x8cad55,
    0x89b666,
  ];
  function tree(x, z, rad) {
    const tint = pick(leaves, Math.floor(r() * 8)),
      a = count,
      h = rad * 1.35;
    add(x, h * 1.83, z, color(tint, 1.22), color(0x255256));
    add(x, 0, z, color(tint, 0.6), color(0x0d2937));
    for (let j = 0; j < 5; j++) {
      const q = j * Math.PI * 0.4;
      add(
        x + Math.cos(q) * rad,
        h * 0.8,
        z + Math.sin(q) * rad,
        color(tint, shade(Math.cos(q), Math.sin(q)) * 1.12),
        color(0x143c42),
      );
      tri(a, a + 2 + j, a + 2 + ((j + 1) % 5));
      tri(a + 1, a + 2 + j, a + 2 + ((j + 1) % 5));
    }
  }
  for (const [cl, points] of greens) {
    if (cl === "sand" || cl === "rock") continue;
    const xs = [],
      zs = [];
    for (let i = 0; i < points.length; i += 2) {
      xs.push(points[i]);
      zs.push(points[i + 1]);
    }
    let minX = Math.min(...xs),
      minZ = Math.min(...zs),
      w = Math.max(...xs) - minX,
      h = Math.max(...zs) - minZ;

    for (let j = 0; j < Math.min(450, (w * h) / 620); j++) {
      const x = minX + w * r(),
        z = minZ + h * r();
      let inside = false;
      for (let a = 0, b = xs.length - 1; a < xs.length; b = a++) {
        if (
          zs[a] > z !== zs[b] > z &&
          x < ((xs[b] - xs[a]) * (z - zs[a])) / (zs[b] - zs[a]) + xs[a]
        )
          inside = !inside;
      }
      if (inside) tree(x, z, 7 + r() * 8);
    }
  }
  for (const [cl, p] of roads) {
    if (!["minor", "tertiary", "primary", "secondary"].includes(cl)) continue;
    const offset = cl === "minor" ? 7 : 11;
    for (let i = 2; i < p.length; i += 2) {
      let x = p[i - 2],
        z = p[i - 1],
        dx = p[i] - x,
        dz = p[i + 1] - z,
        len = Math.hypot(dx, dz);
      for (let l = 13; l < len - 5; l += 33 + r() * 21) {
        const a = l / len,
          b = ((r() > 0.5 ? -1 : 1) * offset) / len;
        if (r() < 0.7)
          tree(x + a * dx - b * dz, z + a * dz + b * dx, 6 + r() * 4);
      }
    }
  }
  if (count > sz || n > idx.length)
    throw Error("City mesh capacity exceeded " + count + " " + n);
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    "position",
    new T.BufferAttribute(pts.subarray(0, count * 3), 3),
  );
  geo.setAttribute(
    "lightColor",
    new T.BufferAttribute(day.subarray(0, count * 3), 3, true),
  );
  geo.setAttribute(
    "darkColor",
    new T.BufferAttribute(night.subarray(0, count * 3), 3, true),
  );
  geo.setIndex(new T.BufferAttribute(idx.subarray(0, n), 1));
  const uniforms = {
    amount: { value: 1 },
    dusk: { value: 0 },
    focus: { value: new T.Vector2() },
  };
  const mat = new T.ShaderMaterial({
    ...blend,
    side: T.DoubleSide,
    uniforms,
    vertexShader: `attribute vec3 lightColor; attribute vec3 darkColor; uniform float dusk; varying vec2 localPoint; varying vec3 tint;
 void main(){ tint=mix(lightColor,darkColor,dusk);
 localPoint=position.xz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `varying vec3 tint;varying vec2 localPoint;uniform vec2 focus;uniform float amount;
 void main(){float alpha=amount*(${fade}); if(alpha<=0.)discard;gl_FragColor=vec4(tint,alpha);}`,
  });
  return new T.Mesh(geo, mat);
}
function paint(ctx, canvas, bounds, project, amount = 1) {
  const { left: x, top: z, right, bottom } = bounds;
  const [a, b] = project({ x, z }),
    [u, v] = project({ x: right, z }),
    [m, n] = project({ x, z: bottom });
  ctx.save();
  ctx.globalAlpha = amount;
  ctx.transform(
    (u - a) / canvas.width,
    (v - b) / canvas.width,
    (m - a) / canvas.height,
    (n - b) / canvas.height,
    a,
    b,
  );
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

// Soften the transition from municipal roads to parks and city streets.
function overviewOpacity(distance) {
  return 1 - 0.8 * T.MathUtils.smoothstep(distance, 34000, 110000);
}

export function drawFlat(ctx, city, night, project, view, distance, redraw) {
  if (!city.cache) {
    city.cache = detailCache(
      load,
      (bounds, data) => ({
        bounds,
        data,
        dispose() {
          this.paper = null;
        },
      }),
      redraw,
    );
    city.fade = fadeIn(redraw);
    city.dispose = () => {
      city.fade.dispose();
      city.cache.dispose();
    };
  }
  ctx.fillStyle = night ? "#12223e" : "#f1dfca";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (city.night !== night || !city.region) {
    city.night = night;
    city.haze = haze(night);
    city.region = regionalMap(night, true);
    if (city.overview) city.paper = basemap(city.overview, night, true, true);
  }
  paint(ctx, city.haze, backdrop, project);
  paint(ctx, city.region, region, project);
  if (city.paper)
    paint(ctx, city.paper, extent, project, overviewOpacity(distance));
  const items = city.cache.update(view, distance);
  if (!items.length || !view.detail) return;
  // Composite the local tiles together before softening the outer edge,
  // so adjacent tiles never get a transparent border between them.
  const layer = (city.layer ??= document.createElement("canvas"));
  const { width, height } = ctx.canvas;
  if (layer.width !== width) layer.width = width;
  if (layer.height !== height) layer.height = height;
  const local = layer.getContext("2d");
  local.clearRect(0, 0, width, height);
  for (const item of items) {
    if (item.night !== night) {
      item.night = night;
      item.paper = basemap(item.data, night, true, true, item.bounds);
    }
    paint(
      local,
      item.paper,
      item.bounds,
      project,
      city.fade.strength(item, view.detail),
    );
  }
  const [x, y] = project(view),
    [u, v] = project({ ...view, x: view.x + 1 });
  const scale = Math.hypot(u - x, v - y);
  const mask = local.createRadialGradient(
    x,
    y,
    1900 * scale,
    x,
    y,
    2480 * scale,
  );
  mask.addColorStop(0, "black");
  mask.addColorStop(1, "transparent");
  local.save();
  local.globalCompositeOperation = "destination-in";
  local.fillStyle = mask;
  local.fillRect(0, 0, width, height);
  local.restore();
  ctx.drawImage(layer, 0, 0);
}

export function createScene(renderer, city, mobile, redraw) {
  const scene = new T.Scene();
  const ground = new T.Group(),
    buildings = new T.Group();
  scene.add(ground, buildings);
  let night = false;
  const arrival = fadeIn(redraw);
  const focus = { value: new T.Vector2() };
  function surface(bounds, render, order = -1) {
    const { left, top, right, bottom } = bounds;
    const mesh = new T.Mesh(
      new T.PlaneGeometry(right - left, bottom - top),
      new T.MeshBasicMaterial(),
    );
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.position.set((left + right) / 2, -1, (top + bottom) / 2);
    // The full region owns the ground depth. Paint the feathered overview
    // and local detail over it in a fixed order, without writing depth.
    mesh.renderOrder = order;
    Object.assign(mesh.material, blend, {
      depthTest: bounds === region,
      depthWrite: bounds === region,
    });
    if (order < -1) mesh.material.onBeforeCompile = preserveAlpha;
    else {
      mesh.material.onBeforeCompile = (shader) => {
        shader.uniforms.focus = focus;
        shader.vertexShader =
          "varying vec2 localPoint;\n" +
          shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\n localPoint=(modelMatrix*vec4(position,1.)).xz;",
          );
        shader.fragmentShader =
          "varying vec2 localPoint;uniform vec2 focus;\n" +
          shader.fragmentShader.replace(
            "#include <colorspace_fragment>",
            "#include <colorspace_fragment>\n gl_FragColor.a=opacity*(" +
              fade +
              ");",
          );
      };
    }
    ground.add(mesh);
    function paintGround() {
      mesh.material.map?.dispose();
      const tex = new T.CanvasTexture(render());
      tex.colorSpace = T.SRGBColorSpace;
      tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      mesh.material.map = tex;
      mesh.material.needsUpdate = true;
    }
    return {
      material: mesh.material,
      paintGround,
      dispose() {
        ground.remove(mesh);
        mesh.material.map?.dispose();
        mesh.material.dispose();
        mesh.geometry.dispose();
      },
    };
  }
  const background = surface(backdrop, () => haze(night), -4);
  const base = surface(region, () => regionalMap(night, mobile), -3);
  const overview =
    city.overview &&
    surface(extent, () => basemap(city.overview, night, true, mobile), -2);
  const cache = detailCache(
    load,
    (bounds, data) => {
      const mesh = miniature(data);
      const land = surface(bounds, () =>
        basemap(data, night, true, mobile, bounds),
      );
      Object.assign(mesh.material, {
        stencilWrite: true,
        stencilRef: 1,
        stencilZPass: T.ReplaceStencilOp,
      });
      buildings.add(mesh);
      return {
        mesh,
        land,
        dispose() {
          buildings.remove(mesh);
          mesh.geometry.dispose();
          mesh.material.dispose();
          land.dispose();
        },
      };
    },
    redraw,
  );
  function update(view, camera, distance) {
    focus.value.set(view.x, view.z);
    if (overview) overview.material.opacity = overviewOpacity(distance);
    const lift = view.tilt / 49;
    // Keep a finite separation between roof planes as their geometry
    // fades into the painted footprints. Never squash onto a single plane.
    const height = Math.max(0.2, lift);
    const relief = T.MathUtils.smoothstep(lift, 0, 0.4);
    buildings.scale.y = landmarks.scale.y = height;
    buildings.visible = landmarks.visible = relief > 0 && view.detail > 0;
    landmarks.traverse((o) => {
      if (o.isMesh) o.material.opacity = relief * view.detail;
    });
    for (const entry of cache.update(view, distance)) {
      if (entry.night !== night) {
        entry.land.paintGround();
        entry.night = night;
        entry.mesh.material.uniforms.dusk.value = +night;
      }
      const amount = arrival.strength(entry, view.detail);
      entry.land.material.opacity = amount;
      entry.mesh.material.uniforms.amount.value = amount * relief;
      entry.mesh.visible = amount > 0;
      entry.mesh.material.uniforms.focus.value.set(view.x, view.z);
    }
  }
  function dispose() {
    arrival.dispose();
    cache.dispose();
    background.dispose();
    base.dispose();
    overview?.dispose();
    landmarks.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
  }
  // Three normally forces alpha to one in its opaque draw list. Retain
  // the map mask and landmark opacity while keeping stencil draw order.
  function preserveAlpha(shader) {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      "#undef OPAQUE\n#include <opaque_fragment>",
    );
  }
  const landmarks = monuments();
  landmarks.traverse((o) => {
    if (o.isMesh)
      Object.assign(o.material, blend, { onBeforeCompile: preserveAlpha });
  });
  scene.add(landmarks);
  const ambient = new T.HemisphereLight(0xfff6e5, 0xfed2c0, 2.1);
  const sun = new T.DirectionalLight(0xffefdf, 2.1);
  sun.position.set(-1, 1.3, 0.55);
  scene.add(ambient, sun);
  function lighting(dark) {
    night = dark;
    background.paintGround();
    base.paintGround();
    overview?.paintGround();
    scene.background = new T.Color(night ? 0x16213a : 0xf9e8d7);
    ambient.color.set(night ? 0x7584ec : 0xfff6e5);
    ambient.groundColor.set(night ? 0x9888ae : 0xfed2c0);
    ambient.intensity = night ? 1.12 : 2.1;
    sun.color.set(night ? 0xffba70 : 0xffefdf);
    sun.intensity = night ? 1.38 : 2.1;
    landmarks.traverse((o) => {
      if (o.material?.emissive)
        o.material.emissiveIntensity = night ? 0.9 : 0.03;
    });
  }
  return { scene, lighting, landmarks, update, dispose };
}
