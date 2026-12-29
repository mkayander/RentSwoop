// Local metres east and south of 2.19 E, 41.395 N, shared by both renderers.
export const extent = {
  left: -30000,
  right: 15000,
  top: -15000,
  bottom: 25000,
  step: 5000,
};

// Leave room for surrounding streets when the camera focuses an edge home.
const margin = 1800;
export function inCity(x, z) {
  return (
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    x >= extent.left + margin &&
    x <= extent.right - margin &&
    z >= extent.top + margin &&
    z <= extent.bottom - margin
  );
}

export function constrain(view, minZoom) {
  view.x = Math.min(
    extent.right - margin,
    Math.max(extent.left + margin, view.x),
  );
  view.z = Math.min(
    extent.bottom - margin,
    Math.max(extent.top + margin, view.z),
  );
  view.zoom = Math.max(minZoom, Math.min(4.8, view.zoom));
}

// At zero pitch the visible ground height is 2 * distance * tan(FOV/2).
// The usable width excludes the desktop card. Reserve space for price labels
// and map controls, including on narrow portrait screens.
export function framing(width, height, scale) {
  const groundHeight = 2 * scale * Math.tan(Math.PI / 12);
  const xRoom = (Math.max(width - 256, width * 0.54) * groundHeight) / height;
  const zRoom = (Math.max(height - 288, height * 0.54) * groundHeight) / height;
  const zoomFor = (w, h) => Math.min(1.25, xRoom / w, zRoom / h);
  return {
    minZoom: zoomFor(extent.right - extent.left, extent.bottom - extent.top),
    fit(homes) {
      const points = homes.filter((h) => h.placed);
      if (!points.length) return;
      const xs = points.map((h) => h.x),
        zs = points.map((h) => h.z);
      const left = Math.min(...xs),
        right = Math.max(...xs);
      const top = Math.min(...zs),
        bottom = Math.max(...zs);
      return {
        x: (left + right) / 2,
        z: (top + bottom) / 2,
        zoom: zoomFor(right - left, bottom - top),
        bearing: 0,
        tilt: 0,
      };
    },
  };
}

// Public OSM place nodes for navigation only. Never infer a listing from these.
export const cities = [
  ["Badalona", 4864, -6044],
  ["Castelldefels", -17333, 12109],
  ["Sant Adrià de Besòs", 2361, -3946],
  ["Santa Coloma de Gramenet", 1510, -6332],
  ["Montgat", 7430, -7991],
  ["El Masnou", 10173, -9418],
  ["L’Hospitalet de Llobregat", -7546, 3946],
  ["Cornellà de Llobregat", -9968, 4367],
  ["El Prat de Llobregat", -8093, 7162],
  ["Sant Boi de Llobregat", -12411, 5460],
  ["Viladecans", -14562, 8751],
  ["Gavà", -15338, 9998],
  ["Sant Cugat del Vallès", -8777, -8428],
];
