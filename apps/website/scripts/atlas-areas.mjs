// Adapt an offline router's single inbound contour per mode/limit. Never call it from the viewer.
import { readFile, writeFile, stat } from "node:fs/promises";
import { parseAreas } from "../atlas/areas.mjs";
const read = async (file) => {
  if ((await stat(file)).size > 1048576) throw Error();
  return JSON.parse(await readFile(file, "utf8"));
};
export function adaptAreas(config, result) {
  if (
    config.direction !== "inbound" ||
    result.type !== "FeatureCollection" ||
    result.crs
  )
    throw Error();
  const features = result.features.map(({ type, geometry, properties }) => {
    const metadata = {};
    for (const key of [
      "direction",
      "destination",
      "mode",
      "generatedAt",
      "source",
      "arriveBy",
    ]) {
      if (
        Object.hasOwn(properties, key) &&
        JSON.stringify(properties[key]) !== JSON.stringify(config[key])
      )
        throw Error();
      if (config[key] !== undefined) metadata[key] = config[key];
    }
    if (geometry.crs) throw Error();
    const minutes = properties.minutes ?? properties.contour;
    if (
      properties.minutes != null &&
      properties.contour != null &&
      properties.minutes !== properties.contour
    )
      throw Error();
    return {
      type,
      geometry: { type: geometry.type, coordinates: geometry.coordinates },
      properties: { ...metadata, minutes },
    };
  });
  const areas = { type: "FeatureCollection", features };
  parseAreas(areas);
  return areas;
}
if (import.meta.main)
  try {
    const [, , manifest, provider, output] = process.argv;
    const text = JSON.stringify(
      adaptAreas(await read(manifest), await read(provider)),
    );
    if (Buffer.byteLength(text) > 1048576) throw Error();
    await writeFile(output, text, { flag: "wx", mode: 0o600 });
  } catch {
    console.error(
      "Could not export. Use atlas-areas.mjs metadata.json inbound.geojson new-output.geojson with valid contours and a new path.",
    );
    process.exitCode = 1;
  }
