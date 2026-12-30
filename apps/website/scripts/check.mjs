import { unzipSync, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import { setupSkill } from "../src/setup-skill.ts";
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
const site = new URL(process.env.SITE_URL || "https://rentswoop.example");
const read = (path) => readFileSync("dist" + path, "utf8");
const sitemap = read("/sitemap-0.xml");
const routes = [
  "/",
  "/start/",
  "/docs/",
  "/docs/setup/",
  "/docs/notion/",
  "/docs/operations/",
];
assert(read("/robots.txt").includes(new URL("/sitemap-index.xml", site).href));
assert(
  read("/sitemap-index.xml").includes(new URL("/sitemap-0.xml", site).href),
);
assert(existsSync("dist/pagefind/pagefind-entry.json"));
assert(existsSync("dist/404.html"));
for (const path of routes) {
  const html = read(path + "index.html");
  const url = new URL(path, site);
  assert(sitemap.includes("<loc>" + url.href + "</loc>"), path);
  assert(html.includes('rel="canonical" href="' + url.href + '"'), path);
  assert.match(html, /<meta name="description" content="[^"]+"/);
  assert.match(html, /<h1[ >]/);
  assert(!html.includes("noindex"), path);
  for (const [, href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const target = new URL(href, url);
    assert(
      target.hostname !== "example.com",
      path + " links to a fictional listing",
    );
    if (target.origin !== site.origin) continue;
    const local = target.pathname;
    assert(
      existsSync("dist" + local + (local.endsWith("/") ? "index.html" : "")),
      path + " missing " + local,
    );
  }
}
const home = read("/index.html");
const intro =
  home.match(/<div class="intro">([\s\S]*?)<div class="scene">/)?.[1] ?? "";
for (const href of ["/docs/notion/", "/docs/", "#demo"]) {
  assert(intro.includes(`href="${href}"`), "Missing introduction link " + href);
}
assert(home.includes('id="demo"'));
assert(home.includes('id="copy-setup"'));
assert(home.includes("RentSwoop setup v1"));
assert(home.includes(new URL("/start/", site).href));
assert(!home.includes("pnpm rentswoop"));
assert(!home.includes("{{PREVIEW}}"));
const archive = readFileSync("dist/rentswoop-setup-v1.zip");
const files = unzipSync(archive);
assert.deepEqual(Object.keys(files), ["rentswoop-setup/SKILL.md"]);
const skill = strFromU8(files["rentswoop-setup/SKILL.md"]);
assert(skill.endsWith(setupSkill(site).prompt + "\n"));
assert(skill.startsWith("---\nname: rentswoop-setup\n"));
assert(!/pnpm|github|AGENTS\.md|Operator handoff|\{\{PREVIEW/i.test(skill));
assert(home.includes(createHash("sha256").update(archive).digest("hex")));
assert.throws(
  () => setupSkill(new URL("https://example.org/?private=1")),
  /origin/,
);
const disclosure = intro.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
assert.match(
  disclosure,
  /you supply listings, travel times and scores in Notion/i,
);
assert.match(disclosure, /every five minutes/i);
assert.match(disclosure, /only the paired owner can rate/i);
const guide = read("/docs/index.html");
for (const href of ["/#demo", "/docs/notion/", "/docs/setup/"]) {
  assert(guide.includes(`href="${href}"`), "Missing quickstart link " + href);
}
const setup = read("/docs/setup/index.html");
for (const href of ["/docs/notion/", "/docs/", "/docs/operations/"]) {
  assert(setup.includes(`href="${href}"`), "Missing setup link " + href);
}
for (const html of [guide, setup]) {
  assert.match(html, /local checkout of the source repository/);
  assert(
    !html.includes('href="https://github.com/'),
    "Public setup must work without GitHub access",
  );
}

console.log(
  "Verified static pages, links, metadata, sitemap and search index.",
);

const mapFiles = unzipSync(readFileSync("dist/atlas/data/barcelona.zip"));
assert.equal(Object.keys(mapFiles).length, 72 * 3 + 6);
assert.match(
  strFromU8(mapFiles["NOTICE.txt"]),
  /opendatacommons.org\/licenses\/odbl\/1-0/,
);
assert.doesNotMatch(
  read("/atlas/credits.txt"),
  /github.com\/mkayander\/RentSwoop/,
);
for (const name of [
  "beaches.json",
  "gyms.json",
  "metro.json",
  "transit.json",
]) {
  assert.equal(strFromU8(mapFiles[name]), read("/atlas/data/" + name));
  assert.ok(read("/atlas/data/index.html").includes(name));
}
assert.ok(read("/atlas/data/index.html").includes("barcelona.zip"));
