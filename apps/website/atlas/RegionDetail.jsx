import React, { memo, useEffect, useState } from "react";
import { loadOverview } from "./map-data.mjs";

// Group nearby features once. A single SVG path for all 50,000 roads
// forces a full redraw on every drag, even at neighborhood zoom.
const step = 2000;
function paths([, water, roads, green]) {
  const groups = new Map();
  function add(name, rings, closed = true) {
    const [x, z] = rings[0];
    const key = [name, Math.floor(x / step), Math.floor(z / step)].join("/");
    if (!groups.has(key))
      groups.set(key, {
        name,
        parts: [],
        left: x,
        right: x,
        top: z,
        bottom: z,
      });
    const group = groups.get(key);
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        group.left = Math.min(group.left, ring[i]);
        group.right = Math.max(group.right, ring[i]);
        group.top = Math.min(group.top, ring[i + 1]);
        group.bottom = Math.max(group.bottom, ring[i + 1]);
      }
      group.parts.push("M" + ring.join(" ") + (closed ? "Z" : ""));
    }
  }
  for (const [kind, ...rings] of green)
    add(kind === "sand" ? "region-sand" : "region-parks", rings);
  for (const [kind, ...rings] of water)
    if (kind === "lake") add("region-lakes", rings);
  for (const [kind, line] of roads) {
    if (kind === "rail") continue;
    add(
      kind === "minor" ? "region-streets" : "region-streets major",
      [line],
      false,
    );
  }
  return Array.from(groups, ([key, { name, parts, ...bounds }]) => ({
    ...bounds,
    minor: name === "region-streets",
    element: (
      <path key={key} className={name} d={parts.join("")} fillRule="evenodd" />
    ),
  }));
}
export const RegionDetail = memo(function RegionDetail({ tx, ty, k, w, h }) {
  const [detail, setDetail] = useState([]);
  useEffect(() => {
    let active = true;
    loadOverview()
      .then((data) => {
        if (active) setDetail(paths(data));
      })
      .catch(() => {
        // The bundled regional boundaries and main roads still work offline.
      });
    return () => {
      active = false;
    };
  }, []);
  // At region scale, retain the broad network and avoid drawing
  // thousands of subpixel residential streets across the whole province.
  if (k < 0.02) return null;
  return detail.map(({ left, right, top, bottom, minor, element }) =>
    (!minor || k >= 0.045) &&
    right * k + tx >= -8 &&
    left * k + tx <= w + 8 &&
    bottom * k + ty >= -8 &&
    top * k + ty <= h + 8
      ? element
      : null,
  );
});
