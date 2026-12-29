import { buildingFaces } from "./atlas-buildings.mjs";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const publicDemo = process.argv.includes("--demo");
const root = publicDemo
  ? "dist"
  : process.argv[2] === "--release"
    ? process.argv[3]
    : "dist-private";
if (!root) throw Error("Missing release directory");
const outdir = root + "/atlas";
await mkdir(outdir + "/assets", { recursive: true });
await build({
  entryPoints: ["atlas/app.jsx"],
  bundle: true,
  splitting: true,
  format: "esm",
  minify: true,
  legalComments: "inline",
  outdir,
  define: { __PRIVATE__: String(!publicDemo) },
});
const bundle = await readFile(outdir + "/app.js", "utf8");
if (publicDemo)
  assert.doesNotMatch(
    bundle,
    /api\/atlas|atlas-launch|tgWebAppData|Invalid Atlas snapshot/,
  );
const city = JSON.parse(
  gunzipSync(await readFile("atlas/assets/city.json.gz")),
);
city.push(buildingFaces(city[0]));
await writeFile(
  outdir + "/assets/city.json.gz",
  gzipSync(JSON.stringify(city)),
);
if (publicDemo)
  for (let i = 0; i < 9; i++) {
    const file = "home" + i + ".jpg";
    await copyFile("atlas/assets/" + file, outdir + "/assets/" + file);
  }
for (const face of ["manrope", "inter"])
  await copyFile(
    "node_modules/@fontsource-variable/" +
      face +
      "/files/" +
      face +
      "-latin-wght-normal.woff2",
    outdir + "/" + face + ".woff2",
  );
let credits = await readFile("atlas/assets/credits.txt", "utf8");
for (const name of [
  "react",
  "react-dom",
  "three",
  "lucide-react",
  "earcut",
  "@fontsource-variable/inter",
  "@fontsource-variable/manrope",
])
  credits +=
    "\n" +
    name +
    "\n" +
    (await readFile("node_modules/" + name + "/LICENSE", "utf8"));
await writeFile(outdir + "/credits.txt", credits);
await copyFile("atlas/app.css", outdir + "/app.css");
await writeFile(
  outdir + "/index.html",
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>Barcelona · RentSwoop Atlas</title><link rel="icon" href="data:,"><link rel="stylesheet" href="./app.css"></head><body><div id="root"></div><script type="module" src="./app.js"></script></body></html>',
);

if (!publicDemo) {
  await copyFile(
    "../tg-bot/scripts/atlas-launch.js",
    root + "/atlas-launch.js",
  );
  await writeFile(
    root + "/_headers",
    [
      "/*",
      "  Cache-Control: private, no-store",
      "  Referrer-Policy: no-referrer",
      "  X-Content-Type-Options: nosniff",
      "  Permissions-Policy: geolocation=(), microphone=(), camera=()",
      "  Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://web.telegram.org",
      "",
    ].join("\n"),
  );
}
