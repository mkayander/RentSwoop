import metro from "./assets/metro.json" with { type: "json" };
import { region } from "./extent.mjs";

// The regional vectors and detailed tiles use the same local metres. Keep
// the coarser map underneath at every zoom, including when a tile fails.
export function regionalMap(night, mobile) {
  const canvas = document.createElement("canvas");
  const width = region.right - region.left,
    height = region.bottom - region.top;
  canvas.width = mobile ? 2048 : 3072;
  canvas.height = Math.round((canvas.width * height) / width);
  const c = canvas.getContext("2d");
  c.scale(canvas.width / width, canvas.height / height);
  c.translate(-region.left, -region.top);
  c.fillStyle = seaColor(c, night);
  c.fillRect(region.left, region.top, width, height);
  const land = new Path2D(metro.land);
  c.fillStyle = night ? "#263247" : "#ead9bd";
  c.fill(land);
  c.lineWidth = 38;
  c.lineJoin = "round";
  c.strokeStyle = night ? "#394563" : "#d9c8b3";
  c.stroke(land);
  c.lineWidth = 88;
  c.lineCap = "round";
  c.strokeStyle = night ? "#bd8958" : "#fff5db";
  c.stroke(new Path2D(metro.roads));
  feather(c, region);
  return canvas;
}

export function seaColor(c, night) {
  const sea = c.createLinearGradient(-400, -800, 4200, 4900);
  for (const [a, day, n] of [
    [0, "#83decd", "#15435a"],
    [0.25, "#58cbd1", "#114062"],
    [0.58, "#47b8cd", "#0c304b"],
    [1, "#3197be", "#0c233c"],
  ])
    sea.addColorStop(a, night ? n : day);
  return sea;
}

// Paint the coverage feather once in texture space. Both renderers use
// exactly the same mask, with a transparent edge in each direction.
export function feather(c, bounds) {
  const { left, top, right, bottom } = bounds;
  const width = right - left,
    height = bottom - top;
  c.save();
  c.globalCompositeOperation = "destination-in";
  for (const [x, z, length] of [
    [right, top, width],
    [left, bottom, height],
  ]) {
    const mask = c.createLinearGradient(left, top, x, z);
    mask.addColorStop(0, "transparent");
    mask.addColorStop(2400 / length, "black");
    mask.addColorStop(1 - 2400 / length, "black");
    mask.addColorStop(1, "transparent");
    c.fillStyle = mask;
    c.fillRect(left, top, width, height);
  }
  c.restore();
}

// Let the coast's palette continue beyond the surveyed area, without
// drawing imaginary roads or a hard shoreline outside its bounds.
export const backdrop = {
  left: -500000,
  top: -500000,
  right: 500000,
  bottom: 500000,
};
export function haze(night) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const c = canvas.getContext("2d");
  c.scale(canvas.width / 1e6, canvas.height / 1e6);
  c.translate(5e5, 5e5);
  c.fillStyle = seaColor(c, night);
  c.fillRect(-5e5, -5e5, 1e6, 1e6);
  const wash = c.createLinearGradient(-3500, -12000, 3500, 2000);
  const land = night ? "#263247" : "#ead9bd";
  wash.addColorStop(0, land);
  wash.addColorStop(1, land + "00");
  c.fillStyle = wash;
  c.fillRect(-5e5, -5e5, 1e6, 1e6);
  return canvas;
}
