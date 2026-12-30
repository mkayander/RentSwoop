import { mkdir, readFile, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";
import { tiles } from "../atlas/tiles.mjs";

// Explicit public inputs only. Never traverse the viewer or catalog directories.
export async function publishMapData(outdir) {
  const dir = outdir + "/data";
  await mkdir(dir, { recursive: true });
  const notice = await readFile("atlas/assets/credits.txt", "utf8");
  const files = {
    "NOTICE.txt": Buffer.from(
      notice +
        "\nThe OSM-derived data in this archive is available under ODbL 1.0. Local coordinates are metres east and south of 2.19 E, 41.395 N. Tile indices are in units of 5 km. JSON layers contain buildings, water, roads, green spaces and land. The lod files contain grouped simplified buildings.\n",
    ),
  };
  const datasets = {
    "gyms.json": "../../packages/housing/src/sites/gyms.json",
    "beaches.json": "../../packages/housing/src/sites/beaches.json",
    "transit.json": "atlas/assets/transit.json",
    "metro.json": "atlas/assets/metro.json",
  };
  for (const [name, path] of Object.entries(datasets)) {
    files[name] = await readFile(path);
    await writeFile(dir + "/" + name, files[name]);
  }
  files["city.json.gz"] = await readFile(outdir + "/assets/city.json.gz");
  for (const { file } of tiles) {
    files["source/" + file] = await readFile("atlas/assets/metro-city/" + file);
    for (const name of [file, "lod-" + file])
      files["tiles/" + name] = await readFile(outdir + "/assets/" + name);
  }
  const archive = zipSync(files, { level: 0, mtime: new Date(2026, 0, 1) });
  await writeFile(dir + "/barcelona.zip", archive);
  await writeFile(
    dir + "/index.html",
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Barcelona map data · RentSwoop</title>
<style>body{margin:8vh auto;padding:0 6vw;max-width:42rem;font:1rem/1.6 system-ui;color:#142744;background:#f6f9ff}h1{line-height:1.15;font-size:clamp(2rem,6vw,3rem)}a{color:#1548c3}nav{display:flex;flex-wrap:wrap;gap:1rem}strong a{display:inline-block;background:#174bdb;color:white;border-radius:12px;padding:12px 18px;text-decoration:none}</style>
<main><a href="../">RentSwoop Atlas</a><h1>Barcelona map data</h1>
<p>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, via <a href="https://download.geofabrik.de/europe/spain/cataluna.html">Geofabrik</a>, 28 December 2026. The derived databases are available under the <a href="https://opendatacommons.org/licenses/odbl/1-0/">Open Database License 1.0</a>. Keep the attribution and license notices when sharing the data.</p>
<p>The free archive includes 72 source tiles, detailed and simplified building tiles, the overview, regional geometry, Metro lines and stations, gyms, beaches and source notices. Tile files use gzip-compressed JSON.</p>
<strong><a href="barcelona.zip" download>Download ZIP · ${(archive.length / 1048576).toFixed(1)} MiB</a></strong>
<h2>Individual datasets</h2><nav><a download href="transit.json">Metro</a><a download href="metro.json">Region</a><a download href="gyms.json">Gyms</a><a download href="beaches.json">Beaches</a></nav>
<p>Beach selection uses the <a href="https://aca.gencat.cat/web/.content/10_ACA/J_Publicacions/07-estudis-informes/2026-qualitat-anual-bany.pdf">Catalan Water Agency’s 2026 report</a>. Check current access and swimming conditions locally.</p>
<a href="../credits.txt">Sources and licenses</a></main></html>`,
  );
}
