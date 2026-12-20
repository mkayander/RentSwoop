import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
const site = new URL(process.env.SITE_URL || "");
if (
  site.protocol !== "https:" ||
  site.href !== site.origin + "/" ||
  site.port ||
  site.hostname.endsWith(".example") ||
  site.hostname.endsWith(".workers.dev")
)
  throw Error("Set SITE_URL to the custom HTTPS origin.");
if (
  !readFileSync("dist/index.html", "utf8").includes(
    'rel="canonical" href="' + site.href + '"',
  )
)
  throw Error("Rebuild for the intended domain.");
const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
config.routes = [{ pattern: site.hostname, custom_domain: true }];
const path = "wrangler.live.json";
writeFileSync(path, JSON.stringify(config), { flag: "wx", mode: 0o600 });
try {
  const args = [
    "node_modules/wrangler/bin/wrangler.js",
    "deploy",
    "--config",
    path,
  ];
  execFileSync(process.execPath, [...args, "--dry-run"], { stdio: "ignore" });
  if (process.argv[2] === "--publish") {
    execFileSync(process.execPath, args, { stdio: "ignore" });
    console.log("Published website at", site.origin);
  }
} finally {
  rmSync(path, { force: true });
}
