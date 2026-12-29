import { URL } from "node:url";
import { split } from "../src/checkpoint-parts.ts";
import { test, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoints, portable } from "../scripts/checkpoints.ts";
import { backup, schema } from "../src/operations.ts";
test("frozen receipt, bounded rehearsal and independent full restores", async () => {
  const dir = mkdtempSync(join(tmpdir(), "checkpoint-"));
  try {
    const path = join(dir, "frozen"),
      target = join(dir, "copy");
    const hash = (f = path) =>
      createHash("sha256").update(readFileSync(f)).digest("hex");
    await expect(checkpoints(path)).rejects.toThrow(
      /unable to open database file/,
    );
    const db = new DatabaseSync(path);
    db.exec(
      schema.join(";") +
        ";CREATE TABLE votes(id TEXT);INSERT INTO votes VALUES ('uncertain')",
    );
    const workspace = "a".repeat(32),
      Observed = "2026-03-01T10:01:00.000Z";
    const row = {
      Kind: "Home" as const,
      Event: "H/demo:1/" + Observed,
      Subject: "demo:1",
      Detail: '{"rent":1200}',
      Basis: "Live" as const,
      Observed,
    };
    db.prepare("INSERT INTO rental_journal VALUES(?,?,?,?,?,?,?)").run(
      workspace,
      row.Event,
      row.Kind,
      row.Subject,
      Observed,
      row.Basis,
      row.Detail,
    );
    db.exec(
      readFileSync(
        new URL("../migrations/0011_checkpoint_parts.sql", import.meta.url),
        "utf8",
      ),
    );
    for (let i = 1; i <= 4; i++) {
      const b = await backup({
        workspace,
        rows: [row],
        queue: [
          {
            request: "batch:" + "f".repeat(32),
            listing: row.Subject,
            result: "",
            state: "Working",
            attempts: i,
            requested: Observed,
          },
        ],
      });
      if (i >= 3) {
        const blocks = await split(b.payload);
        for (const [key, part] of blocks.unique)
          db.prepare("INSERT INTO rental_backup_parts VALUES(?,?,?)").run(
            workspace,
            key,
            part,
          );
        b.payload = blocks.payload;
      }
      db.prepare("INSERT INTO rental_backups VALUES(?,?,?,?,?)").run(
        workspace,
        i,
        i * 86400000,
        b.digest,
        b.payload,
      );
    }
    db.close();
    const receipt = hash();
    expect(await portable(path, receipt)).toMatchObject({ chunked: true });
    expect(await checkpoints(path)).toMatchObject({
      perDay: 1,
      count: 4,
      warning: false,
      payloadDays: null,
    });
    for (const options of [
      { receipt, keep: 1 },
      { receipt: "corrupt", keep: 2 },
    ]) {
      await expect(checkpoints(path, { target, ...options })).rejects.toThrow(
        /Invalid/,
      );
      expect(existsSync(target)).toBe(false);
    }
    await checkpoints(path, { target, receipt, keep: 2 });
    expect(await checkpoints(target)).toMatchObject({
      count: 2,
      deliveryBytes: expect.any(Number),
    });
    const copy = new DatabaseSync(target);
    expect(copy.prepare("SELECT id FROM votes").get()?.id).toBe("uncertain");
    expect(
      copy.prepare("SELECT min(revision) AS n FROM rental_backups").get()?.n,
    ).toBe(3);
    copy.close();
    await expect(checkpoints(path, { target, receipt })).rejects.toThrow(
      /Invalid/,
    );
    for (const suffix of ["a", "b"]) {
      await checkpoints(path, { target: target + suffix, receipt });
      expect(hash(target + suffix)).toBe(receipt);
    }
    expect(hash()).toBe(receipt);
    const late = new DatabaseSync(path);
    late.exec("UPDATE rental_backups SET digest='bad' WHERE revision=2");
    late.close();
    for (const value of [receipt, hash()])
      await expect(
        checkpoints(path, { target: target + "c", receipt: value, keep: 2 }),
      ).rejects.toThrow(/Invalid/);
    expect(existsSync(target + "c")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
