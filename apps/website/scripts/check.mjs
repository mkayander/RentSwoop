import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
const site = new URL(process.env.SITE_URL || "https://rentswoop.example");
const read = (path) => readFileSync("dist" + path, "utf8");
const sitemap = read("/sitemap-0.xml");
const routes = [
  "/",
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
console.log(
  "Verified static pages, links, metadata, sitemap and search index.",
);
