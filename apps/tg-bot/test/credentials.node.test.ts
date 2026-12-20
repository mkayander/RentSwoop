import { test, assert } from "vitest";
import { URL, fileURLToPath } from "node:url";
import {
  existsSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { canCache, credentialStore } from "../scripts/credentials.ts";

import { scanProperties } from "../src/notion-schema.ts";

const validSchema = JSON.stringify({
  properties: {
    ...Object.fromEntries(
      Object.entries(scanProperties).map(([name, type]) => [name, { type }]),
    ),
    Rating: { type: "number" },
  },
});

test(
  "Encrypted cache survives setup failures and clears only a rejected token",
  { skip: !canCache() },
  () => {
    const root = mkdtempSync(join(tmpdir(), "rentswoop-credentials-"));
    writeFileSync(join(root, "wrangler.json"), "{}");
    const dir = join(root, "rentswoop");
    const store = credentialStore(dir);
    const telegram = "1234:dummy-test";
    const notion = "test-dummy-notion";
    const run = (stage: string, inputs = {}) => {
      const mock = `globalThis.fetch = async (url, opts) => {
      if (url.includes("api.notion.com")) {
        if (opts.headers.Authorization !== "Bearer test-dummy-notion") throw Error("wrong notion");
        if (process.env.STAGE==="notion") return Response.json({}, {status:401});
        if(process.env.STAGE==="schema")return Response.json({properties:{}});
        return Response.json(${validSchema});
      }
      if (!url.includes("bot1234:dummy-test/")) throw Error("wrong telegram");
      if(process.env.STAGE==="telegram")return Response.json({}, {status:401});
      return Response.json({ok:true,result:{url:"existing"}});
    }`;
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        NOTION_SOURCE: "test",
        RATING_PROPERTY: "Rating",
        XDG_CONFIG_HOME: root,
        RENTSWOOP_SAVE_TELEGRAM: "1",
        RENTSWOOP_SAVE_NOTION: "1",
        STAGE: stage,
      };
      delete env.RENTSWOOP_TELEGRAM;
      delete env.RENTSWOOP_NOTION;
      const r = spawnSync(
        process.execPath,
        [
          "--import",
          "data:text/javascript," + encodeURIComponent(mock),
          fileURLToPath(new URL("../scripts/setup.ts", import.meta.url)),
        ],
        {
          cwd: root,
          env: { ...env, ...inputs },
          encoding: "utf8",
        },
      );
      assert.equal(r.status, 1);
      assert.ok(
        ![telegram, notion].some((secret) =>
          (r.stdout + r.stderr).includes(secret),
        ),
      );
      return r.stderr;
    };
    try {
      assert.match(
        run("first", {
          RENTSWOOP_TELEGRAM: telegram,
          RENTSWOOP_NOTION: notion,
        }),
        /Existing webhook/,
      );
      for (const [key, value] of [
        ["telegram", telegram],
        ["notion", notion],
      ]) {
        assert.equal(
          readFileSync(join(dir, key + ".cred")).includes(value),
          false,
        );
      }
      assert.match(
        run("notion", { RENTSWOOP_NOTION: notion, RENTSWOOP_SAVE_NOTION: "0" }),
        /rejected the API token/,
      );
      assert.equal(store.has("notion"), true);
      assert.match(run("schema"), /Apartment missing[\s\S]*Rating missing/);
      assert.match(run("retry"), /Existing webhook/);
      assert.match(run("telegram"), /HTTP 401/);
      assert.equal(store.has("telegram"), false);
      assert.equal(store.has("notion"), true);
      assert.match(
        run("notion", { RENTSWOOP_TELEGRAM: telegram }),
        /rejected the API token/,
      );
      assert.equal(store.has("telegram"), true);
      assert.equal(store.has("notion"), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("fresh setup accepts the default Rating column without a live configuration", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rentswoop-bootstrap-"));
  try {
    writeFileSync(join(cwd, "wrangler.json"), "{}");
    const mock = `globalThis.fetch=async()=>Response.json(${validSchema})`;
    const run = () =>
      spawnSync(
        process.execPath,
        [
          "--import",
          "data:text/javascript," + encodeURIComponent(mock),
          fileURLToPath(new URL("../scripts/setup.ts", import.meta.url)),
          "check-notion",
        ],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            XDG_CONFIG_HOME: cwd,
            RENTSWOOP_SAVE_NOTION: "0",
            NOTION_SOURCE: "fake",
            RATING_PROPERTY: "",
            RENTSWOOP_NOTION: "dummy",
          },
        },
      );
    writeFileSync(
      join(cwd, "policy.local.json"),
      JSON.stringify({ beachMinutes: null, language: "en" }),
    );
    const valid = run();
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(existsSync(join(cwd, "rentswoop")), false);
    assert.match(valid.stdout, /schema readable/);
    writeFileSync(
      join(cwd, "policy.local.json"),
      JSON.stringify({ budget: "oops" }),
    );
    const invalid = run();
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Invalid search policy setting/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
