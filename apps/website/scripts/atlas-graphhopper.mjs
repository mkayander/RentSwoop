import { get } from "node:http";
import { once } from "node:events";
import { readFile, stat, writeFile } from "node:fs/promises";
import { adaptAreas } from "./atlas-areas.mjs";
const profiles = { walk: "foot", cycle: "bike", drive: "car" };
const limit = 1048576;

// Use a numeric loopback address, a fresh agent and no redirect handler.
export async function graphHopper(config) {
  const { server, destination, mode, minutes } = config;
  if (
    typeof server !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(server) ||
    !Array.isArray(destination) ||
    destination.length !== 2 ||
    !destination.every(Number.isFinite) ||
    Math.abs(destination[0]) > 180 ||
    Math.abs(destination[1]) > 90 ||
    typeof mode !== "string" ||
    !Object.hasOwn(profiles, mode) ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 180 ||
    Object.keys(config).length !== 4
  )
    throw Error("Invalid routing configuration");
  const url = new URL("/isochrone", server);
  url.search = new URLSearchParams({
    point: destination[1] + "," + destination[0],
    profile: profiles[mode],
    time_limit: String(minutes * 60),
    buckets: "1",
    reverse_flow: "true",
  }).toString();
  const request = get(url, {
    agent: false,
    signal: AbortSignal.timeout(15000),
  });
  try {
    const [response] = await once(request, "response");
    // Forward a timeout after headers to the body reader as well.
    request.on("error", (error) => response.destroy(error));
    if (response.statusCode !== 200) throw Error("Router unavailable");
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > limit) throw Error("Area too large");
      chunks.push(chunk);
    }
    const { polygons } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(polygons) || polygons.length !== 1)
      throw Error("Expected one contour");
    const [feature] = polygons;
    if (
      feature.properties?.minutes !== undefined &&
      feature.properties.minutes !== minutes
    )
      throw Error("Conflicting limit");
    return adaptAreas(
      {
        mode,
        destination,
        direction: "inbound",
        source: "GraphHopper",
        generatedAt: new Date().toISOString(),
      },
      {
        type: "FeatureCollection",
        features: [
          { ...feature, properties: { ...feature.properties, minutes } },
        ],
      },
    );
  } finally {
    request.destroy();
  }
}
if (import.meta.main)
  try {
    const [, , input, output] = process.argv;
    if (!output || process.argv.length !== 4 || (await stat(input)).size > 4096)
      throw Error();
    const text = JSON.stringify(
      await graphHopper(JSON.parse(await readFile(input, "utf8"))),
    );
    if (Buffer.byteLength(text) > limit) throw Error();
    await writeFile(output, text, { flag: "wx", mode: 0o600 });
  } catch {
    console.error(
      "Could not generate an area. Check the loopback server, profile, configuration and unused output path.",
    );
    process.exitCode = 1;
  }
