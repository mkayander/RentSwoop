import { env } from "cloudflare:workers";
import { test, expect } from "vitest";
import schema from "../schema.sql?raw";
import { clients, type WriterFence } from "../scripts/writer-fence.ts";
import { hold, restore, rollbackPosition } from "../scripts/catalog-handoff.ts";
import { blockers, control, persist, transition } from "../src/catalog.ts";

const db = (env as { DB: D1Database }).DB;
const checks = Object.fromEntries(blockers({}).map((key) => [key, true]));

async function paused(count: number) {
  await db.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await db.exec(
    "DELETE FROM catalog_events;\nDELETE FROM catalog_listings;\nDELETE FROM catalog_cursor;\nDELETE FROM catalog_control",
  );
  await db.exec(
    "INSERT INTO catalog_control(workspace,mode) VALUES('race','d1');\nINSERT INTO catalog_cursor VALUES('race','handoff','0','1')",
  );
  const c = { db, workspace: "race", epoch: 1 };
  const stamp = "2026-03-02T10:00:00.000Z";
  for (let i = 0; i < count; i++) {
    await persist(
      c,
      {
        expected: i,
        actor: "operator",
        replay: "edit" + i,
        row: {
          id: "a".repeat(32),
          url: "https://example.test/flat",
          created_time: stamp,
          last_edited_time: stamp,
          properties: {
            URL: { url: "https://example.test/flat" },
            "Listing ID": { rich_text: [{ plain_text: "demo:1" }] },
            Notes: { rich_text: [{ plain_text: String(i) }] },
          },
        },
      },
      false,
      "d1",
    );
  }
  return transition(c, "d1", "paused");
}

test.each([17, 218, 991])(
  "late rollback cannot overwrite a restarted writer's progress (seed %i)",
  async (seed) => {
    // The fixed seeds vary the timeout, overlap point and length of the final chunk.
    const next = (limit: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % limit;
    };
    const count = 41 + next(17);
    const lost = 1 + next(20);
    const overlap = 1 + next(20);
    const c = await paused(count);
    const effects = new Set<number>();
    const arrivals = new Set<string>();
    const apply = async ({ seq }: { seq: number }) => {
      effects.add(seq);
      return true;
    };
    const drain = async (id: string) => {
      arrivals.add(id);
      return true;
    };
    await hold(c, "first");
    await expect(
      restore(c, 0, checks, {
        apply: async (event) => {
          await apply(event);
          if (event.seq === lost) throw Error("Lost response");
          return true;
        },
        drain,
      }),
    ).rejects.toThrow("Lost response");
    expect(await rollbackPosition(c, true)).toBe(0);
    const batches: Awaited<ReturnType<typeof restore>>[] = [];
    // A second process recovers two full batches while the old one is awaiting
    // a reply. Neither a stale save nor a retry may rewind the checkpoint.
    await expect(
      restore(c, 0, checks, {
        apply: async (event) => {
          await apply(event);
          if (event.seq === overlap) {
            for (const start of [0, 20]) {
              const batch = await restore({ ...c }, start, checks, {
                apply,
                drain,
              });
              batches.push(batch);
            }
          }
          return true;
        },
        drain,
      }),
    ).rejects.toThrow("Fenced");
    expect(batches).toEqual([
      { status: "more", last: 20 },
      { status: "more", last: 40 },
    ]);
    expect(await rollbackPosition(c, true)).toBe(40);
    expect(arrivals.size).toBe(0);
    await expect(
      restore(c, 40, checks, {
        apply,
        drain: async (id) => {
          await drain(id);
          await hold(c, "late");
          return false;
        },
      }),
    ).rejects.toThrow("Unconfirmed intake");
    expect((await control(c))?.mode).toBe("paused");
    expect(await rollbackPosition(c, true)).toBe(40);
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM catalog_cursor WHERE stream LIKE 'hold:%'",
        )
        .first("n"),
    ).toBe(2);
    const complete = await restore({ ...c }, 40, checks, { apply, drain });
    expect(complete.status).toBe("restored");
    expect([...effects]).toEqual(
      Array.from({ length: count }, (_, i) => i + 1),
    );
    expect(arrivals).toEqual(new Set(["first", "late"]));
    await expect(restore(c, 40, checks, { apply, drain })).rejects.toThrow(
      "Fenced",
    );
  },
);

test("coordinated restart cannot recreate a missing zero checkpoint after replay", async () => {
  const c = await paused(21);
  const scope = { workspace: c.workspace, epoch: c.epoch, generation: 1 };
  const cohort = clients.map((client, i) => ({
    client,
    position: i.toString(16).padStart(64, "0"),
    status: "paused" as const,
    denied: true,
    inFlight: 0,
  }));
  const fence: WriterFence = {
    ...scope,
    frozenAt: Date.now(),
    positions: Object.fromEntries(
      cohort.map((r) => [r.client, r.position]),
    ) as WriterFence["positions"],
    inspect: async () => ({
      ...scope,
      complete: true,
      observedAt: Date.now(),
      clients: cohort,
    }),
  };
  await expect(
    restore(
      c,
      0,
      checks,
      {
        apply: async ({ seq }) => {
          if (seq === 20)
            await db
              .prepare("DELETE FROM catalog_cursor WHERE stream='handoff'")
              .run();
          return true;
        },
        drain: async () => true,
      },
      fence,
    ),
  ).rejects.toThrow("Fenced");
  await expect(rollbackPosition(c, true)).rejects.toThrow("Invalid checkpoint");
  expect((await control(c))?.mode).toBe("paused");
});
