import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  statSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL, fileURLToPath } from "node:url";
import { prepareProfile } from "../scripts/install-prepare.ts";

const draft = {
  version: 1,
  language: "ru",
  mode: "automated",
  areas: ["Sample district"],
  budget: 1200,
  requirePets: true,
  officeMinutes: null,
  beachMinutes: 15,
  zone: "Europe/Madrid",
};
const binding = {
  version: 1,
  issuedAt: Date.now(),
  account: "a".repeat(32),
  installation: "trial",
  bot: "1234567",
  parent: "b".repeat(32),
  operators: ["example.org"],
  schedule: "09:00",
  mailFilter: "label:Private",
  reviewer: "primary",
  rights: true,
};
test("preparation separates host consent and draft data", () => {
  const plan = prepareProfile(draft, binding, binding.account);
  expect(plan.profile.policy).toMatchObject({ budget: 1200, language: "ru" });
  for (const bad of [
    { version: 2 },
    { account: "c".repeat(32) },
    { issuedAt: Date.now() - 901000 },
    { issuedAt: Date.now() + 60000 },
    { directJournal: true },
    { archiveProcessedMail: true },
    { token: "secret" },
    { parent: "" },
  ])
    expect(() =>
      prepareProfile(draft, { ...binding, ...bad }, binding.account),
    ).toThrow(/binding|source/);
  expect(() =>
    prepareProfile({ ...draft, rights: true }, binding, binding.account),
  ).toThrow(/draft/);
  expect(
    prepareProfile(
      draft,
      { ...binding, installation: "another" },
      binding.account,
    ).approval,
  ).not.toEqual(plan.approval);
});
test("an agent can save one confirmed profile without a TTY, credential or network", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-prepare-"));
  try {
    const cwd = join(root, "apps", "tg-bot"),
      dir = join(cwd, ".rentswoop");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(root, ".nvmrc"), process.versions.node);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ packageManager: "pnpm@12.30.1" }),
    );
    const save = (file: string, value: unknown) =>
      writeFileSync(join(dir, file + ".json"), JSON.stringify(value), {
        mode: 0o600,
      });
    const run = (...args: string[]) => {
      const r = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../scripts/install.ts", import.meta.url)),
          "setup",
          "prepare",
          ...args,
        ],
        {
          cwd,
          env: {
            PATH: process.env.PATH,
            npm_config_user_agent: "pnpm/12.30.1",
            CLOUDFLARE_ACCOUNT_ID: binding.account,
          },
          encoding: "utf8",
        },
      );
      for (const value of [
        binding.account,
        binding.mailFilter,
        binding.parent,
        draft.areas[0],
      ])
        expect(r.stdout + r.stderr).not.toContain(value);
      return JSON.parse(r.stdout);
    };
    const path = join(dir, "profile.json");
    save("draft", draft);
    save("binding", { ...binding, rights: false });
    expect(run().status).toBe("pending consent");
    save("binding", binding);
    const { approval } = run();
    expect(approval).toMatch(/^[a-f0-9]{64}$/);
    save("draft", { ...draft, budget: 900 });
    expect(run("--approve", approval).exit).toBe(1);
    save("draft", draft);
    expect(run("--approve", approval, "--activate").exit).toBe(1);
    expect(existsSync(path)).toBe(false);
    expect(run("--approve", approval)).toMatchObject({
      status: "prepared",
      activation: false,
      next: "plan",
    });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const before = readFileSync(path, "utf8");
    expect(JSON.parse(before)).toEqual(
      prepareProfile(draft, binding, binding.account).profile,
    );
    expect(run("--approve", approval).status).toBe("prepared");
    save("binding", { ...binding, bot: "222" });
    expect(run().exit).toBe(1);
    save("binding", binding);
    save("state", {});
    expect(run().exit).toBe(1);
    expect(readFileSync(path, "utf8")).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
