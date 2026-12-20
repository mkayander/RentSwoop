import { test, assert } from "vitest";
import { URL, fileURLToPath } from "node:url";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { credentialStore } from "../scripts/credentials.ts";

test(
  "Windows cache survives setup failures and clears only a rejected token",
  { skip: process.platform !== "win32" },
  () => {
    const root = mkdtempSync(join(tmpdir(), "bcn-credentials-"));
    const dir = join(root, "BarcelonaHousingBot");
    const store = credentialStore(dir);
    const telegram = "1234:dummy-test";
    const notion = "test-dummy-notion";
    const run = (stage: string, inputs = {}) => {
      const mock = `globalThis.fetch = async (url, opts) => {
      if (url.includes("api.notion.com")) {
        if (opts.headers.Authorization !== "Bearer test-dummy-notion") throw Error("wrong notion");
        if (process.env.STAGE==="notion") return Response.json({}, {status:401});
        return Response.json({properties:{Max:{type:"number"},Score:{type:"number"}}});
      }
      if (!url.includes("bot1234:dummy-test/")) throw Error("wrong telegram");
      if(process.env.STAGE==="telegram")return Response.json({}, {status:401});
      return Response.json({ok:true,result:{url:"existing"}});
    }`;
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        NOTION_SOURCE: "test",
        LOCALAPPDATA: root,
        STAGE: stage,
      };
      delete env.BCN_TELEGRAM;
      delete env.BCN_NOTION;
      const r = spawnSync(
        process.execPath,
        [
          "--import",
          "data:text/javascript," + encodeURIComponent(mock),
          fileURLToPath(new URL("../scripts/setup.ts", import.meta.url)),
        ],
        {
          cwd: fileURLToPath(new URL("../", import.meta.url)),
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
        run("first", { BCN_TELEGRAM: telegram, BCN_NOTION: notion }),
        /Existing webhook/,
      );
      for (const [key, value] of [
        ["telegram", telegram],
        ["notion", notion],
      ]) {
        assert.equal(
          readFileSync(join(dir, key + ".dpapi")).includes(value),
          false,
        );
      }
      assert.match(run("retry"), /Existing webhook/);
      assert.match(run("telegram"), /HTTP 401/);
      assert.equal(store.has("telegram"), false);
      assert.equal(store.has("notion"), true);
      assert.match(
        run("notion", { BCN_TELEGRAM: telegram }),
        /rejected the API token/,
      );
      assert.equal(store.has("telegram"), true);
      assert.equal(store.has("notion"), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
