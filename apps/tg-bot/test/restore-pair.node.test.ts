import { test, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL } from "node:url";
import { backup } from "../src/operations.ts";
import { split } from "../src/checkpoint-parts.ts";
import { fingerprint } from "../src/catalog.ts";
import { checkpoints } from "../scripts/checkpoints.ts";
import { restorePair } from "../scripts/restore-pair.ts";

test("verified segmented restore rejects crossed epochs, original as copy, stale Site and altered receipts", async () => {
  const root = mkdtempSync(join(tmpdir(), "rs-pair-"));
  try {
    const path = join(root, "original"),
      now = Date.now(),
      workspace = "a".repeat(32);
    const data = await backup({ workspace, rows: [], queue: [] }, true);
    const blocks = await split(data.payload);
    const db = new DatabaseSync(path);
    db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
    for (const [key, part] of blocks.unique)
      db.prepare("INSERT INTO rental_backup_parts VALUES(?,?,?)").run(
        workspace,
        key,
        part,
      );
    db.prepare("INSERT INTO rental_backups VALUES(?,?,?,?,?)").run(
      workspace,
      1,
      now,
      data.digest,
      blocks.payload,
    );
    db.exec("INSERT INTO catalog_control VALUES('trial',5,'paused')");
    const policy = await fingerprint(["policy", 4]);
    const current = { epoch: 5, workspace: "trial", siteGeneration: 3, policy };
    const seal = async (epoch: number) => {
      const saved = {
        epoch,
        seq: 0,
        audited: now,
        pending: [],
        ranking: [],
        inventory: 0,
        reviews: 0,
        policy,
      };
      const cursor = await fingerprint(saved);
      db.prepare(
        "INSERT OR REPLACE INTO catalog_cursor VALUES('trial','worker-regular-v1',?,?)",
      ).run(cursor, JSON.stringify(saved));
      const image = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
      const copy = join(root, "restored" + epoch);
      await checkpoints(path, { target: copy, receipt: image });
      const freeze = {
        image,
        frozenAt: now,
        journal: { workspace, digest: data.digest, revision: 1 },
        catalog: {
          workspace: "trial",
          epoch: 5,
          watermark: 0,
          listings: 0,
          reviews: 0,
        },
        cursor,
        policy,
        siteGeneration: 3,
      };
      return { freeze, copy };
    };
    const stale = await seal(3);
    await expect(
      restorePair(path, stale.copy, stale.freeze, current, now),
    ).rejects.toThrow(/Invalid/);
    const { copy, freeze } = await seal(4);
    expect(await restorePair(path, copy, freeze, current, now)).toMatchObject({
      scan: "matched",
      authority: "paused",
    });
    await expect(restorePair(path, path, freeze, current, now)).rejects.toThrow(
      /Invalid/,
    );
    await expect(
      restorePair(path, copy, freeze, { ...current, siteGeneration: 4 }, now),
    ).rejects.toThrow(/Invalid/);
    await expect(
      restorePair(path, copy, freeze, current, now + 900001),
    ).rejects.toThrow(/Invalid/);
    for (const override of [
      { journal: { ...freeze.journal, revision: 2 } },
      { cursor: null },
      { catalog: { ...freeze.catalog, watermark: 10 } },
      { policy: "f".repeat(64) },
    ])
      await expect(
        restorePair(path, copy, { ...freeze, ...override }, current, now),
      ).rejects.toThrow(/Invalid/);
    db.close();
  } finally {
    rmSync(root, { recursive: true });
  }
});
