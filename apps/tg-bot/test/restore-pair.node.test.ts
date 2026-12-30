import { test, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL } from "node:url";
import { backup } from "../src/operations.ts";
import { split } from "../src/checkpoint-parts.ts";
import { sample } from "./catalog-capacity.ts";
import { request } from "../src/operations-sync.ts";
import { fingerprint, identity } from "../src/catalog.ts";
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

test("a trusted image must also match the catalog, queue, ledgers and indexes", async () => {
  const root = mkdtempSync(join(tmpdir(), "rs-full-"));
  const path = join(root, "original"),
    db = new DatabaseSync(path);
  try {
    const now = Date.now(),
      workspace = "b".repeat(32);
    db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
    db.exec("INSERT INTO catalog_control VALUES('trial',5,'paused')");
    const { inventory, reviews } = sample(2000, now);
    const queue = reviews.map(request);
    const { payload, digest } = await backup({ workspace, rows: [], queue });
    db.prepare("INSERT INTO rental_backups VALUES(?,?,?,?,?)").run(
      workspace,
      1,
      now,
      digest,
      payload,
    );
    db.exec("BEGIN");
    const add = db.prepare(
      "INSERT INTO catalog_listings VALUES('trial',?,?,?,1,?,?,?)",
    );
    const review = db.prepare(
      "INSERT INTO catalog_reviews VALUES('trial',?,?,?,1,NULL,?,?)",
    );
    const event = db.prepare(
      "INSERT INTO catalog_events(workspace,epoch,actor,replay,command,page,version,home,ingested,snapshot) VALUES('trial',4,'seed',?,'seed',?,1,?,?,?)",
    );
    for (const row of inventory) {
      const { page, listing } = identity(row, false);
      const body = JSON.stringify(row);
      add.run(
        listing,
        page,
        page,
        row.properties.Stage.select!.name,
        row.properties["First seen"].date?.start ?? null,
        body,
      );
      event.run(page, page, page, now, body);
    }
    for (const row of reviews) {
      const { page, listing, request, state, target } = identity(row, true);
      const body = JSON.stringify(row);
      review.run(request!, page, listing, state!, body);
      event.run(page, page, target!, now, body);
    }
    const first = inventory[0].id;
    db.prepare(
      "INSERT INTO alerts VALUES('idealista:1000',?,'sending',?,NULL)",
    ).run(first, now);
    db.prepare("INSERT INTO verification_batches VALUES('batch',?,?,1)").run(
      now,
      now,
    );
    db.prepare(
      "INSERT INTO verification_requests VALUES('batch',?,'idealista:1000',?,?,'Manual')",
    ).run(first, now, now);
    db.exec("COMMIT");
    const policy = await fingerprint(["policy", 4]);
    const current = { epoch: 5, workspace: "trial", siteGeneration: 3, policy };
    let count = 0;
    async function check() {
      const image = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
      const copy = join(root, "copy" + ++count);
      await checkpoints(path, { target: copy, receipt: image });
      return restorePair(
        path,
        copy,
        {
          frozenAt: now,
          image,
          policy,
          siteGeneration: 3,
          cursor: null,
          journal: { workspace, digest, revision: 1 },
          catalog: {
            workspace: "trial",
            epoch: 5,
            watermark: 2500,
            listings: 2000,
            reviews: 500,
          },
        },
        current,
        now,
      );
    }
    expect(await check()).toMatchObject({
      scan: "full capture required",
      authority: "paused",
      requests: 500,
    });
    for (const [change, repair] of [
      [
        "CREATE UNIQUE INDEX unexpected_claim ON alerts(state)",
        "DROP INDEX unexpected_claim",
      ],
      [
        "INSERT INTO votes VALUES(1,'unknown','operator',2,1)",
        "DELETE FROM votes",
      ],
      [
        "UPDATE catalog_listings SET home='orphan' WHERE listing='idealista:1000'; UPDATE catalog_events SET home='orphan' WHERE seq=1",
        "UPDATE catalog_listings SET home=page WHERE listing='idealista:1000'; UPDATE catalog_events SET home=page WHERE seq=1",
      ],
      [
        "DROP INDEX catalog_watermark; CREATE INDEX catalog_watermark ON catalog_events(seq)",
        "DROP INDEX catalog_watermark; CREATE INDEX catalog_watermark ON catalog_events(workspace,seq)",
      ],
      [
        "INSERT INTO catalog_versions VALUES(2)",
        "DELETE FROM catalog_versions WHERE version=2",
      ],
      [
        "UPDATE catalog_events SET snapshot='{}' WHERE seq=1",
        "UPDATE catalog_events SET snapshot=(SELECT payload FROM catalog_listings WHERE listing='idealista:1000') WHERE seq=1",
      ],
      [
        "UPDATE alerts SET listing='idealista:2000'",
        "UPDATE alerts SET listing='idealista:1000'",
      ],
      [
        "INSERT INTO votes VALUES(1,'unknown','operator',2,0)",
        "DELETE FROM votes",
      ],
      [
        "UPDATE verification_requests SET terminal='Done'",
        "UPDATE verification_requests SET terminal='Manual'",
      ],
      [
        "UPDATE verification_batches SET completed=NULL",
        "UPDATE verification_batches SET completed=1",
      ],
    ]) {
      db.exec(change);
      await expect(check()).rejects.toThrow(/Invalid/);
      db.exec(repair);
    }
    expect(await check()).toMatchObject({ paired: true });
    const altered = structuredClone(reviews[0]);
    altered.properties.Result.rich_text![0].plain_text = "Altered";
    db.prepare("UPDATE catalog_reviews SET payload=? WHERE page=?").run(
      JSON.stringify(altered),
      altered.id,
    );
    db.prepare("UPDATE catalog_events SET snapshot=? WHERE page=?").run(
      JSON.stringify(altered),
      altered.id,
    );
    await expect(check()).rejects.toThrow(/Invalid/);
  } finally {
    db.close();
    rmSync(root, { recursive: true });
  }
}, 30000);
