import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import { test, expect } from "vitest";
import { notionSnapshot } from "../scripts/operations.ts";
import { backup } from "../src/operations.ts";
test("connector field order and millisecond creation dates map to the Worker receipt without altering the input", async () => {
  const Observed = "2026-03-01T10:01:04.345Z",
    Subject = "demo:12",
    Event = "H/" + Subject + "/" + Observed,
    Kind = "Home" as const,
    Basis = "Live" as const,
    Detail = '{"rent":1200}';
  const workspace = "a".repeat(32);
  const q = {
    request: "batch:" + "f".repeat(32),
    listing: Subject,
    state: "Done",
    result: "review",
    attempts: 1,
    requested: Observed,
  };
  const fromView = {
    workspace,
    rows: [{ Subject, Observed, Detail, Kind, Basis, Event }],
    queue: [q],
  };
  const fromWorker = {
    workspace,
    rows: [{ Event, Kind, Basis, Observed, Subject, Detail }],
    queue: [{ ...q, requested: "2026-03-01T10:01:00.000Z" }],
  };
  expect(await backup(notionSnapshot(fromView))).toEqual(
    await backup(fromWorker),
  );
  expect(q.requested).toBe(Observed);
  const extra = { ...fromView.rows[0], unexpected: "private" };
  expect(() =>
    notionSnapshot({
      ...fromView,
      rows: [extra],
    }),
  ).toThrow(/Invalid/);
});

test("a large piped export waits for every chunk and rejects damaged UTF-8 privately", () => {
  const file = fileURLToPath(
    new URL("../scripts/operations.ts", import.meta.url),
  );
  const run = (input: Buffer) =>
    spawnSync(process.execPath, [file, "export"], {
      input,
      encoding: "utf8",
      timeout: 10000,
    });
  const data = Buffer.from(
    JSON.stringify({
      workspace: "a".repeat(32),
      rows: [],
      queue: [],
      journalComplete: true,
      queueComplete: true,
      padding: "x".repeat(512 * 1024),
    }),
  );
  const ok = run(data);
  expect(ok.status).toBe(0);
  expect(JSON.parse(ok.stdout).digest).toMatch(/^[a-f0-9]{64}$/);
  data[data.length - 4] = 0xff;
  const bad = run(data);
  expect(bad.status).toBe(1);
  expect(bad.stdout).toBe("");
  expect(bad.stderr.trim()).toBe(
    "Private operational backup or restore failed.",
  );
});
