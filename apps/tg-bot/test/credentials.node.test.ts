import { test, assert } from "vitest";
import { URL, fileURLToPath } from "node:url";
import {
  existsSync,
  readdirSync,
  statSync,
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

const native = canCache();
if (process.env.CI && !native)
  console.info(
    "Skipped the native encryption test because systemd-creds --user is unavailable.",
  );

test(
  "native systemd-creds --user encrypts and recovers a dummy value",
  { skip: !native },
  () => {
    const root = mkdtempSync(join(tmpdir(), "rentswoop-native-"));
    try {
      const store = credentialStore(root);
      const value = "dummy-native-token";
      store.save("notion", value);
      const file = join(root, "notion.cred");
      assert.equal(readFileSync(file).includes(value), false);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(store.load("notion"), value);
      if (process.env.CI)
        console.info(
          "The native systemd-creds --user encryption round trip passed.",
        );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("portable setup recovers cached credentials and preserves failed replacements", () => {
  const root = mkdtempSync(join(tmpdir(), "rentswoop-credentials-"));
  const dir = join(root, "rentswoop");
  const telegram = "1234:dummy-test";
  const notion = "test-dummy-notion";
  const temporary = {
    RENTSWOOP_TELEGRAM: "5678:temporary",
    RENTSWOOP_NOTION: "temporary-notion",
  };
  const run = (stage: string, inputs: NodeJS.ProcessEnv = {}) => {
    const mock = `import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const {STAGE, RENTSWOOP_NOTION, RENTSWOOP_TELEGRAM} = process.env;
      if (STAGE === "replace") {
        fs.renameSync = () => {throw Error("simulated rename failure")};
        syncBuiltinESMExports();
      }
      globalThis.fetch = async (url, opts) => {
        if (["users/me", "data_sources/test"].some(p => url === "https://api.notion.com/v1/"+p)) {
          if (opts.headers.Authorization !== "Bearer " + (RENTSWOOP_NOTION || "${notion}")) throw Error("wrong notion");
          if (STAGE==="notion") return Response.json({}, {status:401});
          if (STAGE==="schema") return Response.json({properties:{}});
          return Response.json(${validSchema});
        }
        if (!["getMe","getWebhookInfo"].some(p => url === "https://api.telegram.org/bot"+(RENTSWOOP_TELEGRAM || "${telegram}")+"/"+p)) throw Error("unexpected request");
        if (STAGE==="telegram") return Response.json({}, {status:401});
        return Response.json({ok:true,result:{url:"existing"}});
      }`;
    const r = spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(mock),
        fileURLToPath(new URL("../scripts/setup.ts", import.meta.url)),
      ],
      {
        cwd: root,
        env: {
          PATH: root,
          HOME: root,
          NOTION_SOURCE: "test",
          RATING_PROPERTY: "Rating",
          XDG_CONFIG_HOME: root,
          RENTSWOOP_SAVE_TELEGRAM: "1",
          RENTSWOOP_SAVE_NOTION: "1",
          STAGE: stage,
          ...inputs,
        },
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 1);
    for (const secret of [telegram, notion, ...Object.values(temporary)])
      assert.ok(!r.stdout.includes(secret) && !r.stderr.includes(secret));
    return r.stderr;
  };
  const files = () => readdirSync(dir).sort();
  const snapshot = () => files().map((name) => readFileSync(join(dir, name)));
  try {
    writeFileSync(join(root, "wrangler.json"), "{}");
    // Isolated PATH. This reversible test encoding exercises pipes and name
    // binding only. It never reads native credentials.
    writeFileSync(
      join(root, "systemd-creds"),
      `#!${process.execPath}
const [action, user, name, ...pipes] = process.argv.slice(2);
if (user !== "--user" || !/^--name=rentswoop-(notion|telegram)$/.test(name) || pipes.join() !== "-,-") process.exit(1);
const input = require("node:fs").readFileSync(0);
if (action === "encrypt") process.stdout.write(name + ":" + input.toString("base64"));
else if (action === "decrypt" && input.toString().startsWith(name + ":"))
  process.stdout.write(Buffer.from(input.toString().slice(name.length + 1), "base64"));
else process.exit(1);
`,
      { mode: 0o700 },
    );
    assert.match(
      run("first", { RENTSWOOP_TELEGRAM: telegram, RENTSWOOP_NOTION: notion }),
      /Existing webhook/,
    );
    assert.deepEqual(files(), ["notion.cred", "telegram.cred"]);
    const initial = snapshot();
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const name of files())
      assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
    assert.match(run("schema"), /Apartment missing[\s\S]*Rating missing/);
    assert.match(run("retry"), /Existing webhook/);
    assert.match(
      run("notion", {
        RENTSWOOP_NOTION: temporary.RENTSWOOP_NOTION,
        RENTSWOOP_SAVE_NOTION: "0",
      }),
      /rejected the API token/,
    );
    assert.match(
      run("telegram", {
        RENTSWOOP_TELEGRAM: temporary.RENTSWOOP_TELEGRAM,
        RENTSWOOP_SAVE_TELEGRAM: "0",
      }),
      /HTTP 401/,
    );
    assert.deepEqual(snapshot(), initial);
    assert.match(
      run("replace", { RENTSWOOP_NOTION: temporary.RENTSWOOP_NOTION }),
      /simulated rename failure/,
    );
    assert.deepEqual(files(), ["notion.cred", "telegram.cred"]);
    assert.deepEqual(snapshot(), initial);
    assert.match(run("retry"), /Existing webhook/);
    assert.match(run("telegram"), /HTTP 401/);
    assert.deepEqual(files(), ["notion.cred"]);
    assert.deepEqual(snapshot(), [initial[0]]);
    assert.match(
      run("notion", { RENTSWOOP_TELEGRAM: telegram }),
      /rejected the API token/,
    );
    assert.deepEqual(files(), ["telegram.cred"]);
    assert.deepEqual(snapshot(), [initial[1]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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
            HOME: cwd,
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
