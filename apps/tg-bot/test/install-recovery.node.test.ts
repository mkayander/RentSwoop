import { recoverSource, type Api } from "../scripts/install-workspace.ts";
import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { example, hash, schemas } from "../scripts/installation.ts";
import { recoverDatabase } from "../scripts/install-recovery.ts";

const p = { ...example, mode: "base" as const, rights: true };
const id = "01234567-aaaa-4444-8888-0123456789ab";
const state = {
  target: hash([p.account, p.bot, p.installation]),
  sources: { inventory: "1".repeat(32) },
  pending: "database",
  databaseRequest: {
    plan: "b".repeat(64),
    profile: hash([p, { inventory: "1".repeat(32) }]),
    attempt: "11111111-2222-4333-8444-555555555555",
  },
};
const db = { uuid: id, name: "rentswoop-" + p.bot };
const mock =
  (database: unknown = db, worker: unknown = null): Api =>
  async <T>(path: string, method?: string) => {
    expect(method).toBeUndefined();
    if (path === "d1/database/" + id) return database as T;
    expect(path).toBe("workers/scripts/" + db.name + "/settings");
    return worker as T;
  };
test("lost D1 create requires an unchanged pending attempt, exact identity and no existing worker", async () => {
  const { approval } = await recoverDatabase(p, state, id, mock());
  expect(approval).toBeTruthy();
  for (const patch of [
    { target: "other" },
    { pending: "inventory" },
    { db: id },
    { worker: true },
    { databaseRequest: undefined },
    { databaseRequest: { ...state.databaseRequest, attempt: id } },
    { sources: { inventory: "2".repeat(32) } },
  ]) {
    await expect(
      recoverDatabase(p, { ...state, ...patch }, id, mock(), approval),
    ).rejects.toThrow(
      /No matching|Unexpected resource|denied|Approval changed/,
    );
  }
  for (const cloud of [
    mock({ ...db, uuid: "other" }),
    mock({ ...db, name: "other" }),
    mock(db, {}),
    async () => {
      throw Error("denied");
    },
  ])
    await expect(
      recoverDatabase(p, state, id, cloud, approval),
    ).rejects.toThrow(
      /No matching|Unexpected resource|denied|Approval changed/,
    );
  await expect(
    recoverDatabase(
      { ...p, zone: "Europe/Madrid" },
      state,
      id,
      mock(),
      approval,
    ),
  ).rejects.toThrow(/No matching|Unexpected resource|denied|Approval changed/);
  await expect(
    recoverDatabase(p, state, "../database", mock(), approval),
  ).rejects.toThrow(/No matching|Unexpected resource|denied|Approval changed/);
  expect(state).not.toHaveProperty("db");
});
test("private resume CLI only checkpoints an approved readback and cannot replay it", () => {
  const root = mkdtempSync(join(tmpdir(), "rs-recovery-"));
  try {
    const cwd = join(root, "apps", "tg-bot"),
      dir = join(cwd, ".rentswoop");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const save = (path: string, data: string) =>
      writeFileSync(join(dir, path), data, { mode: 0o600 });
    save("profile.json", JSON.stringify(p));
    save("state.json", JSON.stringify(state));
    save("database-id", id + "\n");
    writeFileSync(join(root, ".nvmrc"), process.versions.node);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ packageManager: "pnpm@12.30.1" }),
    );
    const stub = join(root, "mock.mjs");
    writeFileSync(
      stub,
      `globalThis.fetch=async (url,options)=>{
      if(options.method!=="GET") throw Error("unexpected write");
      const base="https://api.cloudflare.com/client/v4/accounts/${p.account}/";
      if(url===base+"d1/database/${id}") return Response.json({success:true,result:${JSON.stringify(db)}});
      if(url===base+"workers/scripts/${db.name}/settings") return Response.json({errors:[{code:10007}]},{status:404});
      throw Error("unrecognized");
    }`,
    );
    const run = (...args: string[]) => {
      const r = spawnSync(
        process.execPath,
        [
          "--import",
          stub,
          fileURLToPath(new URL("../scripts/install.ts", import.meta.url)),
          "setup",
          ...args,
          "--recover-db",
        ],
        {
          cwd,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            npm_config_user_agent: "pnpm/12.30.1",
            CLOUDFLARE_API_TOKEN: "sentinel",
            CLOUDFLARE_ACCOUNT_ID: p.account,
          },
        },
      );
      expect(r.stdout + r.stderr).not.toContain(id);
      expect(r.stdout + r.stderr).not.toContain("sentinel");
      return JSON.parse(r.stdout);
    };
    const read = () =>
      JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
    const { approval } = run("plan");
    expect(approval).toBeTruthy();
    expect(run("resume", "--approve", "wrong").exit).toBe(1);
    expect(run("apply", "--approve", approval).exit).toBe(1);
    expect(read()).toEqual(state);
    expect(run("resume", "--approve", approval)).toEqual({
      version: 1,
      exit: 2,
      next: "plan",
    });
    expect(read()).toEqual({
      target: state.target,
      sources: state.sources,
      db: id,
      verified: ["database"],
    });
    expect(run("resume", "--approve", approval).exit).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an interrupted source create only binds the audited parent, role and original attempt", async () => {
  const dbId = "a".repeat(32),
    id = "b".repeat(32);
  const db = {
    id: dbId,
    parent: { type: "page_id", page_id: p.parent },
    in_trash: false,
    data_sources: [{ id }],
  };
  const source = {
    id,
    parent: { type: "database_id", database_id: dbId },
    in_trash: false,
    properties: Object.fromEntries(
      Object.entries(schemas.inventory).map(([field, type]) => [
        field,
        { type },
      ]),
    ),
  };
  const lost = {
    target: state.target,
    pending: "inventory",
    sources: {},
    sourceRequest: {
      role: "inventory" as const,
      profile: hash([p, {}]),
      attempt: state.databaseRequest.attempt,
    },
  };
  const api =
    (database: unknown = db, row: unknown = source): Api =>
    async <T>(path: string, method?: string) => {
      expect(method).toBeUndefined();
      if (path === "databases/" + dbId) return database as T;
      expect(path).toBe("data_sources/" + id);
      return row as T;
    };
  const { approval } = await recoverSource(p, lost, dbId, api());
  expect(approval).toBeTruthy();
  const result = await recoverSource(p, lost, dbId, api(), approval);
  expect(result.checkpoint).toEqual({
    target: state.target,
    sources: { inventory: id },
    verified: ["inventory"],
  });
  expect(lost.sources).toEqual({});
  expect(
    JSON.stringify(await recoverSource(p, lost, dbId, api())),
  ).not.toContain(id);
  for (const changed of [
    result.checkpoint!,
    { ...lost, worker: true },
    { ...lost, target: "other" },
    { ...lost, sourceRequest: undefined },
    {
      ...lost,
      sourceRequest: {
        ...lost.sourceRequest,
        attempt: "01234567-aaaa-4444-8888-0123456789ab",
      },
    },
  ]) {
    await expect(
      recoverSource(p, changed, dbId, api(), approval),
    ).rejects.toThrow(/No matching|Approval changed/);
  }
  for (const changed of [
    api({ ...db, in_trash: true }),
    api({ ...db, parent: { type: "page_id", page_id: id } }),
    api({ ...db, data_sources: [{ id }, { id }] }),
    api(db, { ...source, in_trash: true }),
    api(db, { ...source, parent: { type: "database_id", database_id: id } }),
    api(db, { ...source, properties: {} }),
    async () => {
      throw Error("denied");
    },
  ]) {
    await expect(
      recoverSource(p, lost, dbId, changed, approval),
    ).rejects.toThrow(/Unexpected|denied/);
  }
});
