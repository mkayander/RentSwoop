import { underground } from "./underground.mjs";
import * as T from "three";
import { createScene, basemap, unpack } from "./city.js";
import { radius } from "./model.mjs";
const clamp = (v, l, h) => Math.max(l, Math.min(v, h));
const radians = Math.PI / 180;
const meters = ([lon, lat]) => ({
  x: (lon - 2.19) * 83500,
  z: (41.395 - lat) * 111200,
});

// Clip the ring to the visible side of the camera before projecting.
// Otherwise a large contour crossing the camera plane flips over the city.
function polygonPath(rings, project, view, distance) {
  const a = view.bearing * radians;
  const sx = Math.sin(a),
    sz = Math.cos(a);
  const depth = (p) => distance - ((p.x - view.x) * sx + (p.z - view.z) * sz);
  return rings
    .map((ring) => {
      const points = [];
      let last = meters(ring[0]);
      for (let i = 1; i < ring.length; i++) {
        const next = meters(ring[i]);
        const from = depth(last),
          to = depth(next);
        if (from > 0 !== to > 0) {
          const t = from / (from - to);
          points.push({
            x: last.x + t * (next.x - last.x),
            z: last.z + t * (next.z - last.z),
          });
        }
        if (to >= 0) points.push(next);
        last = next;
      }
      return points.length > 2
        ? "M" +
            points
              .map((p) =>
                project(p)
                  .map((n) => n.toFixed(1))
                  .join(" "),
              )
              .join("L") +
            "Z"
        : "";
    })
    .join("");
}

// The closest roofs remain well beyond a quarter of the orbit radius
// even at maximum tilt and zoom. Keep precision as the camera pulls back.
export const cityNear = (distance) => distance / 4;

export async function makeView(host, notify) {
  const mapArea = host.querySelector(".map");
  const canvas = host.querySelector("canvas"),
    city = await unpack();
  let renderer, world, paper, ctx, tunnels;
  const small = host.clientWidth < 760;
  if (
    canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      stencil: true,
    })
  ) {
    renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: true,
    });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    world = createScene(renderer, city, small);
  } else ctx = canvas.getContext("2d");
  if (!renderer && !ctx) throw Error("No canvas available");
  const camera = new T.PerspectiveCamera(30, 1, 1, 30000);
  let state = {},
    W,
    H,
    cx,
    cy,
    scale,
    safeL,
    mobile,
    night,
    frame = 0,
    want,
    prevTime = 0;
  const start = () => ({
    x: -190,
    z: 360,
    zoom: 1,
    bearing: 18,
    tilt: world ? 49 : 0,
  });
  let view = start();
  const cursor = new T.Vector3(),
    plane = new T.Plane(new T.Vector3(0, 1, 0), 0),
    ray = new T.Raycaster();
  const project = ({ x, z }, y = 0) => {
    cursor.set(x, y, z).project(camera);
    return [((1 + cursor.x) * W) / 2, ((1 - cursor.y) * H) / 2];
  };
  const inverse = (x, y) => {
    ray.setFromCamera({ x: (x / W) * 2 - 1, y: 1 - (y / H) * 2 }, camera);
    const v = ray.ray.intersectPlane(plane, new T.Vector3());
    return v || { x: 0, z: 0 };
  };
  function cameraUpdate() {
    const b = view.bearing * radians,
      t = view.tilt * radians,
      d = scale / view.zoom;
    camera.near = cityNear(d);
    camera.position.set(
      view.x + Math.sin(b) * d * Math.sin(t),
      d * Math.cos(t),
      view.z + Math.cos(b) * d * Math.sin(t),
    );
    camera.up.set(-Math.sin(b), 0, -Math.cos(b));
    camera.lookAt(view.x, 0, view.z);
    camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    camera.updateMatrixWorld();
  }
  function fallback() {
    const [x, y] = project({ x: -4900, z: -4900 });
    const [u, v] = project({ x: 4900, z: -4900 });
    const [a, b] = project({ x: -4900, z: 4900 });
    ctx.fillStyle = night ? "#12223e" : "#f1dfca";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.transform(
      (u - x) / paper.width,
      (v - y) / paper.width,
      (a - x) / paper.width,
      (b - y) / paper.width,
      x,
      y,
    );
    ctx.drawImage(paper, 0, 0);
    ctx.restore();
    if (state.subway && state.rail) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      for (const line of state.rail) {
        ctx.strokeStyle = line.color;
        for (const path of line.paths) {
          ctx.beginPath();
          for (const p of path) ctx.lineTo(...project(p));
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }
  function redraw() {
    cameraUpdate();
    const isFlat = view.tilt < 4;
    if (renderer) {
      world.landmarks.visible = !isFlat;
      world.scene.children[1].scale.y = Math.max(0.005, view.tilt / 49);
      if (state.rail) {
        tunnels ??= underground(T, state.rail, world);
        tunnels.visible = state.subway;
      }
      renderer.render(world.scene, camera);
    } else fallback();
    overlay();
  }
  function resize() {
    W = mapArea.clientWidth;
    H = mapArea.clientHeight;
    if (!W || !H) return;
    mobile = W < 760;
    safeL = mobile
      ? 0
      : (host.querySelector(".homecard")?.offsetWidth || 0) +
        (W >= 1150 ? 44 : 32);
    cx = (safeL + W) / 2;
    cy = H * (mobile ? 0.52 : 0.51);
    scale =
      clamp(
        (H / (W - safeL)) * (mobile ? 4410 : 5320),
        mobile ? 3300 : 3180,
        mobile ? 6640 : 5500,
      ) / 0.5359;
    if (renderer) renderer.setSize(W, H, false);
    else {
      canvas.width = W;
      canvas.height = H;
    }
    if (state.chosen !== undefined) redraw();
  }
  const compass = host.querySelector(".north-arrow");
  function overlay() {
    const isFlat = view.tilt < 4;
    compass.style.transform = "rotate(" + view.bearing + "deg)";
    if (state.zone) {
      const a = view.bearing * radians;
      state.dest.forEach((place, i) => {
        const rad = radius(place.time, place.mode);
        const ring = [];
        for (let j = 0; j < 125; j++) {
          let x = place.x + rad * Math.sin((j * Math.PI * 2) / 125),
            z = place.z + rad * Math.cos((j * Math.PI * 2) / 125);
          const beyond =
            (x - view.x) * Math.sin(a) +
            (z - view.z) * Math.cos(a) -
            (scale / view.zoom) * 0.94;
          if (beyond > 0) {
            x -= beyond * Math.sin(a);
            z -= beyond * Math.cos(a);
          }
          ring.push(project({ x, z }).map(Math.round).join(" "));
        }
        for (const el of host.querySelectorAll(".zone" + i))
          el.setAttribute("d", "M" + ring.join(" L") + "Z");
      });
    }
    for (const area of state.areas) {
      area.contour?.polygons.forEach((rings, j) => {
        const path = polygonPath(rings, project, view, scale / view.zoom);
        for (const el of host.querySelectorAll(".area-" + area.index + "-" + j))
          el.setAttribute("d", path);
      });
    }
    const chosen = state.homes[state.chosen];
    if (chosen?.placed && chosen.uncertainty) {
      const ring = Array.from({ length: 65 }, (_, i) => {
        const angle = (i * Math.PI) / 32;
        return [
          2.19 + (chosen.x + chosen.uncertainty * Math.cos(angle)) / 83500,
          41.395 - (chosen.z + chosen.uncertainty * Math.sin(angle)) / 111200,
        ];
      });
      host
        .querySelector(".origin-area")
        ?.setAttribute(
          "d",
          polygonPath([ring], project, view, scale / view.zoom),
        );
    }
    if (chosen?.placed)
      for (const line of state.lines ?? []) {
        const elements = host.querySelectorAll(".road-" + line.key);
        if (!elements.length) continue;
        // Only draw consecutive visible segments. Never bridge the camera
        // plane or connect anonymized route ends to homes or destinations.
        let path = "",
          connected = false;
        for (const point of line.points) {
          const [x, y] = project(point);
          if (cursor.z < -1 || cursor.z > 1 || !Number.isFinite(x + y)) {
            connected = false;
            continue;
          }
          path += (connected ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
          connected = true;
        }
        for (const el of elements) el.setAttribute("d", path);
      }
    const occupied = [
      [W - 230, 0, W, (host.querySelector(".zones")?.offsetHeight ?? 50) + 28],
      [W - (mobile ? 47 : 66), H - (mobile ? 274 : 296), W, H - 20],
    ];
    function label(el, xy, offset, important = false, landmark = false) {
      if (!el) return;
      const [x, y] = xy,
        bw = el.offsetWidth,
        bh = el.offsetHeight,
        margin = mobile ? 6 : 11;
      let tx = x - bw / 2,
        ty = y - bh - offset;
      const okay = (tx, ty) =>
        tx >= safeL + margin &&
        ty >= margin &&
        ty + bh <= H - margin &&
        tx + bw <= W - margin &&
        !(tx + bw > W - 67 && ty + bh > H - 275) &&
        !(
          Math.abs(tx + bw / 2 - cx) < bw / 2 + (mobile ? 100 : 156) &&
          ty + bh > H - 83
        ) &&
        !occupied.some(
          (o) =>
            o[0] < tx + bw + margin &&
            o[2] + margin > tx &&
            o[1] < ty + bh + margin &&
            o[3] + margin > ty,
        );
      if (!okay(tx, ty) && !important) {
        el.style.visibility = "hidden";
        return;
      }
      if (important && !okay(tx, ty)) {
        const options = [
          [0, bh + 2 * offset],
          [bw * 0.5 + 12, bh * 0.5],
          [-bw * 0.5 - 12, bh * 0.5],
          [0, -bh - 12],
          [-bw * 0.76, 0],
          [bw * 0.76, 0],
          [-bw * 0.8, bh + offset],
          [bw * 0.8, bh + offset],
          [0, bh * 2 + 20],
        ];
        const opt = options.find(([dx, dy]) => okay(tx + dx, ty + dy));
        if (opt) {
          tx += opt[0];
          ty += opt[1];
        } else if (x < safeL + 2 || x > W || y < 0 || y > H || landmark) {
          el.style.visibility = "hidden";
          return;
        } else {
          ty = clamp(ty, 5, H - bh - 5);
          tx = clamp(tx, safeL + 6, W - bw - (ty + bh > H - 275 ? 68 : 6));
          if (
            occupied.some(
              (o) => o[0] < tx + bw && o[2] > tx && o[1] < ty + bh && o[3] > ty,
            )
          ) {
            el.style.visibility = "hidden";
            return;
          }
        }
      }
      occupied.push([tx, ty, tx + bw, ty + bh]);
      el.style.transform =
        "translate3d(" + Math.round(tx) + "px," + Math.round(ty) + "px,0)";
      el.style.visibility = "visible";
    }
    if (chosen?.placed) {
      const pos = project(chosen, 25);
      label(host.querySelector(".marker.active"), pos, 13, true);
      const dot = host.querySelector(".origin");
      if (dot)
        dot.style.transform =
          "translate3d(" + pos[0] + "px," + pos[1] + "px,0)";
      state.dest.forEach((place, i) => {
        if (!place) return;
        const pt = project(place, 23),
          dx = pt[0] - pos[0],
          dy = pt[1] - pos[1];
        const length = Math.hypot(dx, dy),
          bend = Math.min(100, length * 0.23) * (isFlat ? 0.32 : 1);
        const x = pos[0] + dx * 0.5,
          y = pos[1] + dy * 0.5;
        const pts =
          "M " +
          pos.join(" ") +
          " Q " +
          (x + (i === 1 ? bend : -bend * 0.42)) +
          " " +
          (y - bend * 1.65) +
          " " +
          pt.join(" ");
        for (const el of host.querySelectorAll(".route" + i))
          el.setAttribute("d", pts);
        const end = host.querySelector(".endpoint" + i);
        if (end) {
          end.setAttribute("cx", pt[0]);
          end.setAttribute("cy", pt[1]);
        }
        const el = host.querySelector(".poi" + i);
        if (el) label(el, pt, 9, true);
      });
    }
    for (const area of state.areas) {
      if (area.contour)
        label(
          host.querySelector(".network" + area.index),
          project(meters(area.network.destination)),
          9,
          true,
        );
    }
    for (const el of host.querySelectorAll(".marker:not(.active)")) {
      label(el, project(state.homes[Number(el.dataset.id)], 26), 7);
    }
    for (const el of host.querySelectorAll(".district")) {
      const [x, z] = el.dataset.loc.split(",").map(Number);
      label(el, project({ x, z }), 3);
    }
  }
  function update(s) {
    const changed = night !== s.night;
    const toggle = state.subway !== s.subway;
    const hasMoved = state.chosen !== s.chosen && state.chosen !== undefined;
    const hadNoPanel = state.chosen < 0;
    state = s;
    if (changed) {
      night = s.night;
      if (world) world.lighting(night);
      else paper = basemap(city, night, true, true);
    }
    if (changed || hadNoPanel !== s.chosen < 0) resize();
    else if (toggle) redraw();
    else overlay();
    if (hasMoved && s.homes[s.chosen]?.placed) {
      const h = state.homes[s.chosen];
      const [x, y] = project(h, 20);
      if (
        mobile ||
        x < safeL + 90 ||
        x > W - 100 ||
        y < 100 ||
        y > H - 120 ||
        view.zoom > 1.3
      )
        go({ x: h.x, z: h.z });
      else
        go({
          x: start().x * 0.69 + h.x * 0.31,
          z: start().z * 0.69 + h.z * 0.31,
        });
    }
  }
  function tick(t) {
    const f = 1 - Math.exp(-Math.max(t - prevTime, 0) / 100);
    prevTime = t;
    let total = 0;
    for (const k in want) {
      const diff = want[k] - view[k];
      view[k] += diff * f;
      total +=
        Math.abs(diff) *
        (k === "zoom" ? 1300 : k === "tilt" || k === "bearing" ? 15 : 1);
    }
    if (
      total < 0.65 ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      view = { ...want };
      frame = 0;
    } else frame = requestAnimationFrame(tick);
    redraw();
  }
  function go(next) {
    want = { ...(frame ? want : view), ...next };
    want.x = clamp(want.x, -2650, 2100);
    want.z = clamp(want.z, -1900, 1900);
    want.zoom = clamp(want.zoom, 0.83, 4.8);
    if (!frame) {
      prevTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  const pointers = new Map();
  let last,
    travel = 0;
  function gesture() {
    const [a, b] = Array.from(pointers.values());
    if (!b) return { ...a, dist: 0 };
    return {
      x: (a.x + b.x) * 0.5,
      y: (a.y + b.y) * 0.5,
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }
  function pos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.x, y: e.clientY - rect.y };
  }
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
    last = gesture();
    travel = 0;
  };
  canvas.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, pos(e));
    const p = gesture(),
      dx = p.x - last.x,
      dy = p.y - last.y;
    travel += Math.hypot(dx, dy);
    if (e.buttons === 2 || e.shiftKey) {
      view.bearing -= dx * 0.38;
    } else {
      const a = inverse(last.x, last.y),
        b = inverse(p.x, p.y);
      view.x = clamp(view.x + a.x - b.x, -2650, 2100);
      view.z = clamp(view.z + a.z - b.z, -1900, 1900);
      if (p.dist && last.dist)
        view.zoom = clamp((view.zoom * p.dist) / last.dist, 0.83, 4.8);
    }
    last = p;
    redraw();
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size) {
      last = gesture();
      travel = 100;
      return;
    }
    if (travel < 6 && e.type === "pointerup" && state.moving != null) {
      const p = pos(e),
        point = inverse(p.x, p.y);
      notify("point", point);
    }
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    const p = pos(e),
      q = inverse(p.x, p.y),
      k = clamp(
        (frame ? want.zoom : view.zoom) * Math.exp(-e.deltaY * 0.0017),
        0.83,
        4.8,
      );
    const f = 1 - view.zoom / k;
    go({
      zoom: k,
      x: view.x + (q.x - view.x) * f,
      z: view.z + (q.z - view.z) * f,
    });
  };
  const observer = new ResizeObserver(resize);
  observer.observe(mapArea);
  resize();
  notify("ready", !!renderer);
  return {
    update,
    go,
    zoom: (factor) => go({ zoom: (frame ? want : view).zoom * factor }),
    north: () => go({ bearing: 0 }),
    reset: () => go(start()),
    cleanup: () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      tunnels?.children.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      renderer?.dispose();
    },
  };
}
