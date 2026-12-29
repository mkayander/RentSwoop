import { env } from "cloudflare:workers";
import { expect, vi, test } from "vitest";
import { savedResult, syncOperations } from "../src/operations-sync.ts";
import { latest, backup, unpack, commitOperations } from "../src/operations.ts";
import type { Env } from "../src/transport.ts";
import schema from "../schema.sql?raw";
const db = (env as { DB: D1Database }).DB;
const workspace = "1".repeat(32),
  queue = "2".repeat(32),
  source = "3".repeat(32),
  page = "4".repeat(32),
  anchor = "5".repeat(32);
const e = {
  DB: db,
  NOTION_SOURCE: workspace,
  VERIFICATION_SOURCE: queue,
  NOTION: "test",
} as Env;
const key = "batch:" + page;
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const title = (plain_text: string) => ({ title: [{ plain_text }] });
const select = (name: string) => ({ select: { name } });
const at = "2026-03-01T10:01:00.000Z";
test("opt in, verify every cursor and D1 request, acknowledge after commit and serve a terminal result without replay", async () => {
  await db.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  await db
    .prepare(
      "INSERT INTO verification_requests(batch,page,listing,terminal) VALUES('batch',?,'demo:1','Done')",
    )
    .bind(page)
    .run();
  let reads = 0;
  let enabled = false,
    receipt = "",
    truncated = false,
    lost = true;
  const work = {
    Request: title(key),
    Apartment: rich(page),
    Batch: rich("batch"),
    "Listing ID": rich("demo:1"),
    Attempts: { number: 1 },
    State: select("Done"),
    Result: rich("evidence"),
    "RentSwoop D1": rich("v1:" + source),
  };
  const row = {
    Event: title("H/demo:1/" + at),
    Subject: rich("demo:1"),
    Kind: select("Home"),
    Basis: select("Live"),
    Detail: rich('{"rent":1200}'),
    Observed: rich(at),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("data_sources/" + queue))
      return Response.json({
        properties: enabled
          ? {
              "RentSwoop D1": { type: "rich_text" },
              "D1 receipt": { type: "rich_text" },
            }
          : {},
      });
    if (typeof init.body !== "string") throw Error("Expected JSON");
    const body = JSON.parse(init.body);
    if (url.endsWith("/pages/" + anchor)) {
      if (
        init.method !== "PATCH" ||
        Object.keys(body.properties).join() !== "D1 receipt"
      )
        throw Error("Unexpected write");
      receipt = body.properties["D1 receipt"].rich_text[0].text.content;
      if (lost) {
        lost = false;
        throw Error("lost response");
      }
      return Response.json({
        id: anchor,
        properties: { "D1 receipt": rich(receipt) },
      });
    }
    if (url.includes(queue + "/query?"))
      return Response.json({
        results: [
          {
            created_time: at,
            id: anchor,
            parent: { data_source_id: queue },
            properties: { ...work, "D1 receipt": rich(receipt) },
          },
        ],
        has_more: false,
      });
    reads++;
    expect(url).toContain(source + "/query?");
    if (!body.start_cursor)
      return Response.json({
        has_more: true,
        next_cursor: truncated ? null : "second",
        results: [],
      });
    return Response.json({
      has_more: false,
      results: [
        { id: page, parent: { data_source_id: source }, properties: row },
      ],
    });
  });
  const run = () => syncOperations(e, Date.parse(at));
  expect(await run()).toBeUndefined();
  enabled = true;
  await expect(run()).rejects.toThrow("lost response");
  expect(receipt).toContain("events=1 requests=1 claims=1 added=1");
  expect(await run()).toMatchObject({ revision: 1, added: 0 });
  expect(receipt).toContain("added=0");
  expect(await savedResult(e, key, "demo:1", "Done")).toBe("evidence");
  await expect(savedResult(e, key, "demo:2", "Done")).rejects.toThrow(
    /Invalid/,
  );
  truncated = true;
  await expect(run()).rejects.toThrow("Incomplete operational snapshot");
  expect(receipt).toBe("hold journal");
  truncated = false;
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const client = btoa(
    String.fromCharCode(
      ...new Uint8Array(
        (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
      ),
    ),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  work["RentSwoop D1"] = rich("v2:" + source + ":merge:" + client);
  const old = await latest(db, workspace);
  const data = await unpack(workspace, old!);
  const added = { ...data.rows[0], Event: "H/demo:2/" + at, Subject: "demo:2" };
  await commitOperations(
    db,
    workspace,
    await backup({ ...data, rows: [...data.rows, added] }),
  );
  expect(await run()).toMatchObject({ revision: 2, events: 2, added: 0 });
  expect(receipt).toContain("mode=merge");
  work["RentSwoop D1"] = rich("v2:" + source + ":direct:" + client);
  const count = reads;
  expect(await run()).toMatchObject({ revision: 2, events: 2, added: 0 });
  expect(reads).toBe(count);
  expect(receipt).toContain("mode=direct");
  work.State = select("Manual");
  await expect(run()).rejects.toThrow(/Invalid/);
  expect(receipt).toBe("hold queue");
  expect((await latest(db, workspace))?.revision).toBe(2);
});
