import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function githubRepo(remote: string) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?$/i.exec(
      remote,
    );
  if (!match) throw Error("Expected a GitHub origin over HTTPS or SSH.");
  return match[1];
}
const run = (bin: string, ...args: string[]) =>
  execFileSync(bin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

type Candidate = {
  headSha: string;
  event: string;
  conclusion: string;
  databaseId: number;
  status: string;
};

export function selectRun(runs: Candidate[], sha: string) {
  const latest = runs.find(
    (r) => r.headSha === sha && ["push", "workflow_dispatch"].includes(r.event),
  );
  if (
    !latest ||
    latest.status !== "completed" ||
    latest.conclusion !== "success"
  )
    throw Error("Wait for a successful main CI run for this commit.");
  return String(latest.databaseId);
}
export function verifyBundle(name: string, bytes: Buffer) {
  if (
    !bytes.length ||
    name !== "worker-" + createHash("sha256").update(bytes).digest("hex")
  )
    throw Error("Worker checksum mismatch");
}

function checkHead(repo: string) {
  const sha = run("git", "rev-parse", "HEAD");
  if (
    run("git", "branch", "--show-current") !== "main" ||
    run("git", "status", "--porcelain") ||
    run("gh", "api", "repos/" + repo + "/commits/main", "--jq", ".sha") !== sha
  )
    throw Error(
      "Release requires a clean checkout of the current GitHub main commit.",
    );
  return sha;
}

function release() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--deploy"))
    throw Error(
      "Expected no arguments for preview or --deploy for production.",
    );
  const live = args[0] === "--deploy";
  const repo = githubRepo(run("git", "remote", "get-url", "origin"));
  const gh = (...args: string[]) => run("gh", ...args, "--repo", repo);
  const sha = checkHead(repo);
  const runs: Candidate[] = JSON.parse(
    gh(
      "run",
      "list",
      "--workflow",
      "ci.yml",
      "--branch",
      "main",
      "--commit",
      sha,
      "--json",
      "headSha,event,conclusion,databaseId,status",
    ),
  );
  const id = selectRun(runs, sha);
  const name = run(
    "gh",
    "api",
    `repos/${repo}/actions/runs/${id}/artifacts`,
    "--jq",
    '.artifacts[] | select(.expired == false and (.name | startswith("worker-"))) | .name',
  );
  if (!/^worker-[a-f0-9]{64}$/.test(name))
    throw Error("No unique release bundle. Rerun CI on main.");
  const config = "wrangler.live.json";
  const production = JSON.parse(readFileSync(config, "utf8"));
  const template = JSON.parse(readFileSync("wrangler.json", "utf8"));
  if (
    !production.vars?.NOTION_SOURCE ||
    !production.d1_databases?.[0]?.database_id ||
    production.d1_databases[0].database_id ===
      template.d1_databases[0].database_id ||
    !production.name ||
    production.name === template.name
  )
    throw Error("Missing live Worker bindings.");
  mkdirSync("dist", { recursive: true });
  const dir = mkdtempSync("dist/release-");
  try {
    gh("run", "download", id, "--name", name, "--dir", dir);
    const file = join(dir, "worker.mjs");
    renameSync(join(dir, "worker.js"), file);
    verifyBundle(name, readFileSync(file));
    console.log(
      `Verified ${name} from CI run ${id} for ${sha}. Target: ${production.name}`,
    );
    const assets = resolve(dir, "viewer");
    execFileSync(process.execPath, ["scripts/atlas.mjs", "--release", assets], {
      cwd: "../website",
    });
    const deploy = (...flags: string[]) =>
      execFileSync(
        process.execPath,
        [
          "node_modules/wrangler/bin/wrangler.js",
          "deploy",
          file,
          "--assets",
          assets,
          "--no-bundle",
          "--config",
          config,
          "--keep-vars",
          "--message",
          "RentSwoop " + sha,
          ...flags,
        ],
        { stdio: "inherit" },
      );
    deploy("--dry-run");
    if (live) {
      if (checkHead(repo) !== sha) throw Error("main changed during release");
      verifyBundle(name, readFileSync(file));
      deploy();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  release();
