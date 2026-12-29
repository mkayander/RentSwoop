import beachData from "./sites/beaches.json" with { type: "json" };
import gymData from "./sites/gyms.json" with { type: "json" };

export type Coordinates = { latitude: number; longitude: number };
export const gyms = gymData;
export const beaches = beachData;

// Same spherical Earth model as the offline road planner. Round only for display.
export function kmBetween(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
