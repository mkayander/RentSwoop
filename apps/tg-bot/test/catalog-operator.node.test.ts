import { test, expect, vi } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  statSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { operator } from "../scripts/catalog-operator.ts";
import { roles } from "../lib/catalog-api.ts";

test("private operator previews one version, binds confirmation to scope and edit and verifies field readback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "operator-"));
  try {
    const path = join(dir, "profile"),
      out = join(dir, "export");
    const profile = {
      ratingProperty: "My rating",
      origin: "https://trial.example.test",
      token: "rsc1_" + "a".repeat(64),
      role: "operator",
      target: {
        installation: "demo",
        workspace: "trial",
        household: "demo",
        epoch: 1,
      },
    };
    writeFileSync(path, JSON.stringify(profile), { mode: 0o600 });
    const edit = {
      op: "rate",
      rating: 4,
      expected: 1,
      replay: "opaque",
      page: "a".repeat(32),
      listing: "demo:one",
    };
    let queueStamp = 7,
      orphan = false,
      version = 1,
      writes = 0;
    const transport = vi.fn<typeof fetch>(async (_, init) => {
      const { command } = JSON.parse(init?.body as string);
      if (command.op === "capabilities")
        return Response.json({
          role: "operator",
          operations: roles.operator,
          ratingProperty: profile.ratingProperty,
          version: 1,
          projection: false,
          pageSize: 20,
          receipts: true,
        });
      if (command.op === "queue")
        return Response.json({
          watermark: queueStamp,
          after: null,
          total: 1,
          items: [
            {
              ...edit,
              page: "b".repeat(32),
              version,
              fields: { Apartment: orphan ? "c".repeat(32) : edit.page },
            },
          ],
        });
      if (command.op === "read")
        return Response.json({
          watermark: 7,
          after: null,
          total: 1,
          items: [
            {
              ...edit,
              home: edit.page,
              version,
              fields: { "My rating": version === 1 ? 2 : 4 },
            },
          ],
        });
      if (command.op === "rate") {
        version++;
        writes++;
      }
      return Response.json({
        receipt: { page: edit.page, version: 2, replay: edit.replay },
      });
    });
    const run = (mode: string, change = edit, confirmation?: string) =>
      operator(
        [mode, path],
        JSON.stringify({ edit: change, confirmation }),
        transport,
      );
    const ready = () => operator(["readiness", path], "", transport);
    expect(await ready()).toEqual({
      mode: "readiness",
      inventory: 1,
      queue: 1,
      operations: roles.operator,
      projection: false,
    });
    queueStamp = 8;
    await expect(ready()).rejects.toThrow("Catalog drift");
    queueStamp = 7;
    orphan = true;
    await expect(ready()).rejects.toThrow("Unresolved references");
    orphan = false;
    const plan = await run("preview");
    const key = plan.confirmation;
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(plan)).not.toContain(edit.listing);
    await expect(run("apply")).rejects.toThrow("Preview required");
    await expect(run("apply", { ...edit, rating: 3 }, key)).rejects.toThrow(
      "Preview required",
    );
    writeFileSync(
      path,
      JSON.stringify({ ...profile, target: { ...profile.target, epoch: 2 } }),
    );
    await expect(run("apply", edit, key)).rejects.toThrow("Preview required");
    writeFileSync(path, JSON.stringify(profile));
    expect(writes).toBe(0);
    expect(await run("apply", edit, key)).toMatchObject({
      verified: true,
      version: 2,
    });
    await expect(run("confirm")).rejects.toThrow("Preview required");
    expect(await run("confirm", edit, key)).toMatchObject({
      verified: true,
      version: 2,
    });
    expect(writes).toBe(1);
    version++;
    await expect(run("confirm", edit, key)).rejects.toThrow("Reconcile newer");
    expect(writes).toBe(1);
    await expect(run("preview")).rejects.toThrow("Stale");
    expect(await operator(["inventory", path, out], "", transport)).toEqual({
      mode: "inventory",
      count: 1,
    });
    expect(statSync(out).mode & 0o777).toBe(0o600);
    await expect(
      operator(["inventory", path, out], "", transport),
    ).rejects.toThrow("EEXIST");
    chmodSync(path, 0o644);
    const failure = spawnSync(
      process.execPath,
      ["apps/tg-bot/scripts/catalog-operator.ts", "apply", path],
      { input: JSON.stringify({ edit }), encoding: "utf8" },
    );
    expect(failure.status).toBe(1);
    expect(failure.stderr).toContain("Catalog operation held");
    expect(failure.stderr + failure.stdout).not.toContain(profile.token);
    expect(failure.stderr + failure.stdout).not.toContain(edit.listing);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
