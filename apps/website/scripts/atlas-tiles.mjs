import { skyline } from "../atlas/skyline-data.mjs";
import { gunzipSync, gzipSync } from "node:zlib";
import { readFile, writeFile } from "node:fs/promises";
import { buildingFaces } from "./atlas-buildings.mjs";
import { tiles } from "../atlas/tiles.mjs";

export async function readTile(tile) {
  return JSON.parse(
    gunzipSync(
      await readFile(
        new URL("../atlas/assets/metro-city/" + tile.file, import.meta.url),
      ),
    ),
  );
}

// Round regional vectors to approximately one overview pixel. Retain the
// detailed coast, parks and streets separately in the full resolution tiles.
function simplify(line, min) {
  const out = [];
  for (let i = 0; i < line.length; i += 2) {
    const x = Math.round(line[i] / 10) * 10,
      z = Math.round(line[i + 1] / 10) * 10;
    if (out.at(-2) !== x || out.at(-1) !== z) out.push(x, z);
  }
  if (out.length < min) return;
  return out;
}
function overview(tile, map) {
  for (let i = 1; i <= 4; i++) {
    for (const [kind, outer, ...holes] of tile[i]) {
      if (
        i === 2 &&
        ![
          "rail",
          "primary",
          "secondary",
          "tertiary",
          "motorway",
          "trunk",
          "minor",
        ].includes(kind)
      )
        continue;
      const ring = simplify(outer, i === 2 ? 4 : 6);
      if (!ring) continue;
      if (
        i === 2 &&
        kind === "minor" &&
        ring.length === 4 &&
        Math.hypot(ring[0] - ring[2], ring[1] - ring[3]) < 60
      )
        continue;
      map[i].push([
        kind,
        ring,
        ...holes.map((h) => simplify(h, 6)).filter(Boolean),
      ]);
    }
  }
}

export async function buildCity(directory) {
  const write = (file, data) =>
    writeFile(directory + "/" + file, gzipSync(JSON.stringify(data)));
  const map = [[], [], [], [], []];
  const houses = [];
  // Compile the continuous mesh before splitting it back into delivery
  // tiles. Buildings on opposite sides of a boundary share party walls.
  for (const tile of tiles) {
    const data = await readTile(tile);
    for (const h of data[0]) houses.push(h);
    overview(data, map);
  }
  await write("city.json.gz", map);
  const { tops, walls } = buildingFaces(houses);
  let start = 0;
  for (const tile of tiles) {
    const data = await readTile(tile);
    const end = start + data[0].length;
    data.push({ tops: tops.slice(start, end), walls: walls.slice(start, end) });
    await write(tile.file, data);
    await write("lod-" + tile.file, skyline(data[0], data[5].tops, tile));
    start = end;
  }
}
