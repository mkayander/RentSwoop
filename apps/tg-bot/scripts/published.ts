import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { selectRun, verifyBundle } from "./release.ts";

export function targetConfig(
  template: Record<string, unknown>,
  target: {
    name: string;
    d1_databases: {
      binding: string;
      database_id: string;
      database_name: string;
    }[];
  },
) {
  const db = target.d1_databases?.[0];
  if (
    !target.name ||
    db?.binding !== "DB" ||
    !db.database_id ||
    !db.database_name
  )
    throw Error("Missing Worker target or D1 binding");
  const config = { ...template };
  delete config.vars;
  return {
    ...config,
    name: target.name,
    d1_databases: [
      {
        binding: "DB",
        database_id: db.database_id,
        database_name: db.database_name,
      },
    ],
  };
}

export function checkPublication(
  tag: string,
  release: { tag_name: string; draft: boolean },
  sha: string,
) {
  if (
    !/^v[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?$/.test(tag) ||
    release.draft ||
    release.tag_name !== tag ||
    !/^[a-f0-9]{40}$/.test(sha)
  )
    throw Error("Expected a published version tag and commit");
}

function download() {
  const tag = process.env.TAG!;
  const gh = (...args: string[]) =>
    execFileSync("gh", args, { encoding: "utf8" }).trim();
  const api = (path: string) =>
    JSON.parse(gh("api", "repos/{owner}/{repo}/" + path));
  const ref = encodeURIComponent(tag);
  const sha = api("commits/tags/" + ref).sha;
  checkPublication(tag, api("releases/tags/" + ref), sha);
  const runs = JSON.parse(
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
  // Release Please calls this workflow after the build, while CI is still running.
  const id =
    process.env.GITHUB_WORKFLOW === "CI" && process.env.GITHUB_SHA === sha
      ? process.env.GITHUB_RUN_ID!
      : selectRun(runs, sha);
  const artifacts = api("actions/runs/" + id + "/artifacts").artifacts.filter(
    (a: { expired: boolean; name: string }) =>
      !a.expired && /^worker-[a-f0-9]{64}$/.test(a.name),
  );
  if (artifacts.length !== 1)
    throw Error("Expected one unexpired Worker bundle");
  const name = artifacts[0].name;
  gh("run", "download", id, "--name", name, "--dir", "dist/published");
  verifyBundle(name, readFileSync("dist/published/worker.js"));
  if (api("commits/tags/" + ref).sha !== sha) throw Error("Release tag moved");
  renameSync("dist/published/worker.js", "dist/published/worker.mjs");
  console.log("Verified", tag, sha, name);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === "config")
    writeFileSync(
      "wrangler.live.json",
      JSON.stringify(
        targetConfig(
          JSON.parse(readFileSync("wrangler.json", "utf8")),
          JSON.parse(process.env.WORKER_TARGET!),
        ),
      ),
      { flag: "wx", mode: 0o600 },
    );
  else download();
}
