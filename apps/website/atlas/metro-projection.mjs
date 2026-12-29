// The same world coordinates and illustrative depth as the WebGL tunnels.
// Skip segments with both ends outside a common edge. A null projection
// interrupts a track behind the camera rather than joining unrelated ends.
export function railPath(paths, project, width, height) {
  let d = "";
  const point = ([x, y]) => x.toFixed(1) + " " + y.toFixed(1);
  for (const path of paths) {
    let previous,
      connected = false;
    for (const station of path) {
      const xy = project(station, -18);
      if (
        !xy ||
        !previous ||
        Math.max(previous[0], xy[0]) < -5 ||
        Math.min(previous[0], xy[0]) > width + 5 ||
        Math.max(previous[1], xy[1]) < -5 ||
        Math.min(previous[1], xy[1]) > height + 5
      ) {
        connected = false;
      } else {
        if (!connected) d += "M" + point(previous);
        d += "L" + point(xy);
        connected = true;
      }
      previous = xy;
    }
  }
  return d;
}

// React owns line and station selections. Only camera-dependent attributes
// change during gestures, using the same projected space as prices and routes.
export function projectMetro(
  host,
  project,
  { detail, subway, exploring, rail, width, height, safeL, occupied },
) {
  const svg = host.querySelector(".metro-overlay");
  if (!svg) return;
  const opacity = subway ? (exploring ? 1 : 0.68 * (1 - detail)) : 0;
  svg.style.visibility = opacity > 0 ? "visible" : "hidden";
  if (opacity <= 0) return;
  svg.style.opacity = String(opacity);
  const tracks = svg.querySelector(".metro-tracks").children;
  const stops = svg.querySelector(".metro-stations").children;
  const names = new Set();
  for (const [i, line] of rail.entries()) {
    const d = railPath(line.paths, project, width, height);
    for (const path of tracks[i].children) {
      if (path.getAttribute("d") !== d) path.setAttribute("d", d);
    }
    const group = stops[i];
    if (group.getAttribute("display") === "none") {
      // A focused line can replace an interchange label from another line.
      for (const label of group.querySelectorAll(".station-label"))
        label.removeAttribute("class");
      continue;
    }
    for (const [index, s] of line.stations.entries()) {
      const node = group.children[index];
      const label = node.lastElementChild;
      const xy = project(s, -18);
      if (
        !xy ||
        xy[0] < -10 ||
        xy[0] > width + 10 ||
        xy[1] < -10 ||
        xy[1] > height + 10
      ) {
        node.style.display = "none";
        label.removeAttribute("class");
        continue;
      }
      const [x, y] = xy;
      node.style.display = "";
      const transform = "translate(" + x.toFixed(1) + " " + y.toFixed(1) + ")";
      if (node.getAttribute("transform") !== transform)
        node.setAttribute("transform", transform);
      // One label per transfer station, retaining each line's stop target.
      const half = s.name.length * 3.2 + 8;
      const a = x - half,
        b = y - 24,
        c = x + half,
        f = y - 4;
      if (
        !exploring ||
        names.has(s.name) ||
        a < safeL + 5 ||
        b < 5 ||
        c > width - 5 ||
        f > height - 5 ||
        occupied.some(
          ([l, t, r, bottom]) => a < r && c > l && b < bottom && f > t,
        )
      ) {
        label.style.display = "none";
        label.removeAttribute("class");
      } else {
        names.add(s.name);
        occupied.push([a, b, c, f]);
        label.style.display = "";
        if (!label.hasAttribute("class"))
          label.setAttribute("class", "station-label");
      }
    }
  }
}
