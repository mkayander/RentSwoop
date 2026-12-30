import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import site, { call, outcome } from "../connector/index.js";
import {
  accessSchema,
  direct,
  journalPath,
  provision,
  mergeRows,
} from "../src/direct.ts";
import {
  backup,
  commitOperations,
  latest,
  prepareOperations,
} from "../src/operations.ts";
import type { Env } from "../src/transport.ts";
import auditSchema from "../connector/drizzle/0000_connector_outcomes.sql?raw";
import migration from "../migrations/0009_direct.sql?raw";
const db = (env as { DB: D1Database }).DB;
const origin = "https://test.example.org";
const workspace = "c".repeat(32);
const e = { ATLAS_ORIGIN: origin, NOTION_SOURCE: workspace, DB: db } as Env;
const base64 = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)));
const observed = "2026-03-01T10:01:00.000Z";
const row = {
  Kind: "Home" as const,
  Event: "H/demo:1/" + observed,
  Subject: "demo:1",
  Detail: '{"rent":1200}',
  Basis: "Live" as const,
  Observed: observed,
};
const mail = {
  Kind: "Mail" as const,
  Event: "M/demo_" + Date.parse(observed) + "/0/" + observed,
  Subject: "demo_" + Date.parse(observed),
  Detail: JSON.stringify({
    provider: "demo",
    received: observed,
    id: "1",
    position: 0,
    expectedCards: 1,
    outcome: "imported",
    reason: "read_back",
  }),
  Basis: "Live" as const,
  Observed: observed,
};
async function setup() {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const client = base64(
    (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const cfg = {
    RS_OWNER: "test@example.org",
    RS_ORIGIN: origin,
    RS_KEY: base64(
      (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer,
    ),
    RS_WORKSPACE: workspace,
  };
  await prepareOperations(db);
  await db.exec("DELETE FROM rental_backups;\nDELETE FROM rental_journal;");
  await commitOperations(
    db,
    workspace,
    await backup({ workspace, rows: [row], queue: [] }),
  );
  return { client, cfg };
}
test("private site rejects missing/wrong caller and advertises the three narrow tools", async () => {
  const { cfg } = await setup();
  const invoke = async (method: string, user = "") =>
    (
      await site.fetch(
        new Request("https://example.org/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-id": "id",
            "oai-authenticated-user-email": user,
          },
          body: JSON.stringify({
            method,
            id: 2,
            params: { name: "journal_status" },
          }),
        }),
        { ...cfg, RS_ORIGIN: "" },
      )
    ).json();
  expect(await invoke("server/discover")).toMatchObject({
    result: { supportedVersions: ["2026-07-28"] },
  });
  expect(await invoke("tools/list")).toMatchObject({
    result: {
      tools: [
        { name: "journal_status" },
        { name: "journal_read" },
        { name: "journal_append" },
      ],
    },
  });
  expect(await invoke("tools/call", "someone@example.org")).toMatchObject({
    error: { code: -32001 },
  });
  expect(await invoke("tools/call", cfg.RS_OWNER)).toMatchObject({
    result: { isError: true },
  });
});
test("real client signs scoped requests, limits probes, rejects replay and stale revisions, and reads back after loss", async () => {
  expect(accessSchema).toEqual(
    migration
      .split(";")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean),
  );
  const { client, cfg } = await setup();
  const send = (url: string, init: RequestInit) =>
    direct(new Request(url, init), e);
  const invoke = (name: string, args = {}) =>
    call(cfg, "journal_" + name, args, send);
  expect(await invoke("status")).toMatchObject({ error: 401 });
  await provision(db, workspace, { mode: "probe", client }, Date.now());
  expect(await invoke("status")).toMatchObject({
    mode: "probe",
    revision: 1,
    events: 1,
  });
  expect(await invoke("read", { revision: 1 })).toMatchObject({ error: 403 });
  await provision(db, workspace, { mode: "merge", client }, Date.now());
  const args = { revision: 1, rows: [mail] };
  let repeated = 0;
  const response = await call(
    cfg,
    "journal_append",
    args,
    async (url, init) => {
      const first = await send(url, init);
      repeated = (await send(url, init)).status;
      return first;
    },
  );
  expect(repeated).toBe(409);
  expect(response).toMatchObject({ added: 1, events: 2, revision: 2 });
  expect(await invoke("append", args)).toMatchObject({ error: 409 });
  expect(await invoke("append", { ...args, revision: 2 })).toMatchObject({
    added: 0,
    revision: 2,
  });
  expect(
    (await invoke("read", { subject: mail.Subject, revision: 2 })).rows,
  ).toHaveLength(1);
  expect(
    await invoke("append", {
      revision: 2,
      rows: [{ ...row, Detail: '{"rent":1500}' }],
    }),
  ).toMatchObject({ error: 409 });
  expect(
    await invoke("append", { revision: 2, rows: [{ ...row, Note: "unsafe" }] }),
  ).toMatchObject({ error: 409 });
  expect((await latest(db, workspace))?.revision).toBe(2);
  await provision(db, workspace, null, Date.now());
  expect(await invoke("status")).toMatchObject({ error: 401 });
});
test("auth binds bytes, method, installation, expiry and destination", async () => {
  const { client, cfg } = await setup();
  await provision(db, workspace, { client, mode: "direct" }, Date.now());
  const check = async (delta = 0, body?: string) =>
    call(cfg, "journal_status", {}, (url, init) =>
      direct(
        new Request(url, { ...init, ...(body ? { body } : {}) }),
        e,
        Date.now() + delta,
      ),
    );
  expect(await check(61000)).toMatchObject({ error: 401 });
  expect(await check(0, "{}")).toMatchObject({ error: 401 });
  expect(await check(0, "x".repeat(66000))).toMatchObject({ error: 413 });
  expect(
    await call(
      { ...cfg, RS_WORKSPACE: "a".repeat(32) },
      "journal_status",
      {},
      (url, init) => direct(new Request(url, init), e),
    ),
  ).toMatchObject({ error: 401 });
  expect((await direct(new Request(origin + journalPath), e)).status).toBe(404);
  expect(await check()).toMatchObject({ mode: "direct" });
});
test("semantic retries, collisions and an out of order observation cannot rewrite a decision", () => {
  const later = "2026-03-01T11:01:00.000Z";
  const retry = {
    ...mail,
    Observed: later,
    Event: mail.Event.replace(observed, later),
  };
  const all = [row, mail];
  expect(mergeRows(all, [retry], Date.now())).toHaveLength(2);
  expect(
    mergeRows(
      all,
      [{ ...row, Observed: later, Event: row.Event.replace(observed, later) }],
      Date.now(),
    ),
  ).toHaveLength(2);
  expect(() =>
    mergeRows(
      all,
      [{ ...retry, Detail: retry.Detail.replace('"1"', '"3"') }],
      Date.now(),
    ),
  ).toThrow(/Invalid/);
  expect(() =>
    mergeRows(all, [{ ...retry, Basis: "Baseline" }], Date.now()),
  ).toThrow(/Invalid/);
});

test("connector telemetry exposes fixed outcome labels only", () => {
  const receipt = {
    revision: 1,
    mode: "merge",
    digest: "b".repeat(64),
    private: mail,
  };
  const append = "journal_append";
  expect(outcome("journal_status", receipt)).toBe("journal_status merge");
  expect(
    outcome("journal_read", { ...receipt, rows: [mail], next: null }),
  ).toBe("journal_read last");
  expect(outcome("journal_read", { ...receipt, rows: [mail], next: 50 })).toBe(
    "journal_read more",
  );
  expect(outcome(append, { ...receipt, added: 0 })).toBe(
    "journal_append unchanged",
  );
  expect(outcome(append, { ...receipt, added: 1 })).toBe(
    "journal_append committed",
  );
  for (const invalid of [
    undefined,
    { error: 409 },
    { ...receipt, added: -1 },
    { ...receipt, added: 0, mode: mail.Subject },
    { paired: false },
  ])
    expect(outcome(append, invalid)).toBe("journal_append unconfirmed");
  expect(outcome(mail.Subject, receipt)).toBe("invalid");
});
test("offline actor audit consumes signed local D1 read and replay receipts without changing ownership", async () => {
  const { auditActors } = await import("../scripts/actor-audit.ts");
  const { client, cfg } = await setup();
  await provision(db, workspace, { mode: "merge", client }, Date.now());
  const invoke = (name: string, args = {}) =>
    call(cfg, "journal_" + name, args, (url, init) =>
      direct(new Request(url, init), e),
    );
  await invoke("append", { revision: 1, rows: [mail] });
  const expected = {
    target: "d".repeat(64),
    mail: "a".repeat(64),
    review: "b".repeat(64),
  };
  const captures = [];
  for (const role of ["mail", "review"] as const) {
    const reference = role === "mail" ? mail : row;
    const status = await invoke("status");
    const query = { revision: status.revision, subject: reference.Subject };
    const before = [await invoke("read", query)];
    const request = { revision: status.revision, rows: [reference] };
    const replay = await invoke("append", request);
    const after = [await invoke("read", query)];
    captures.push({
      role,
      trigger: role === "mail" ? "gmail" : "clock",
      time: Date.now(),
      original: true,
      target: expected.target,
      task: expected[role],
      run: String(captures.length).repeat(64),
      reference,
      status,
      before,
      request,
      replay,
      after,
    });
  }
  const result = auditActors({ version: 1, expected, captures } as Parameters<
    typeof auditActors
  >[0]);
  expect(result.observations).toHaveLength(2);
  expect((await latest(db, workspace))?.revision).toBe(2);
  await provision(db, workspace, null, Date.now());
});

test("owner MCP calls leave only bounded labels and a broken audit cannot fail an append", async () => {
  const { cfg, client } = await setup();
  await provision(db, workspace, { mode: "direct", client }, Date.now());
  await db.prepare(auditSchema).run();
  await db
    .prepare(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<256) INSERT INTO connector_outcomes SELECT i,'invalid' FROM n",
    )
    .run();
  const send = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => direct(new Request(input, init), e));
  const invoke = async (name: string, args = {}, owner = cfg.RS_OWNER) =>
    (
      await site.fetch(
        new Request("https://example.org/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-id": "synthetic",
            "oai-authenticated-user-email": owner,
          },
          body: JSON.stringify({
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
        { ...cfg, DB: db },
      )
    ).json();
  try {
    await invoke("journal_status", {}, "denied@example.org");
    await invoke("journal_status");
    await invoke("journal_read", { revision: 1, subject: row.Subject });
    await invoke("journal_append", { revision: 1, rows: [mail] });
    await invoke("journal_append", { revision: 2, rows: [mail] });
    await invoke("journal_read", { revision: 1 });
    await invoke("private input");
    const { results } = await db
      .prepare("SELECT * FROM connector_outcomes ORDER BY rowid")
      .all();
    expect(results).toHaveLength(256);
    expect(results[0].recorded_ms).toBe(7);
    expect(results.slice(-6)).toEqual(
      [
        "journal_status direct",
        "journal_read last",
        "journal_append committed",
        "journal_append unchanged",
        "journal_read unconfirmed",
        "invalid",
      ].map((label) => ({ label, recorded_ms: expect.any(Number) })),
    );
    await db.exec("DROP TABLE connector_outcomes");
    expect(
      await invoke("journal_append", {
        revision: 2,
        rows: [{ ...row, Subject: "demo:2", Event: "H/demo:2/" + observed }],
      }),
    ).toMatchObject({ result: { isError: false } });
    expect((await latest(db, workspace))?.revision).toBe(3);
  } finally {
    send.mockRestore();
  }
});
test("trial only replays one exact Live event and is pinned to the original writer", async () => {
  const primary = await setup(),
    trial = await setup();
  const config = { ...e, JOURNAL_TRIAL: primary.client + ":" + trial.client };
  const invoke = (name: string, args = {}) =>
    call(trial.cfg, "journal_" + name, args, (url, init) =>
      direct(new Request(url, init), config),
    );
  const grant = { mode: "direct" as const, client: primary.client };
  await provision(db, workspace, { ...grant, mode: "merge" }, Date.now());
  expect(await invoke("status")).toMatchObject({ error: 401 });
  await provision(db, workspace, grant, Date.now());
  const status = await invoke("status");
  expect(await invoke("read", { revision: 1 })).toMatchObject({
    ...status,
    rows: [row],
  });
  for (const rows of [
    [row, row],
    [mail],
    [{ ...row, Detail: row.Detail + " " }],
    [{ ...row, extra: true }],
    [{ ...row, Basis: "Review" }],
  ])
    expect(await invoke("append", { revision: 1, rows })).toMatchObject({
      error: 403,
    });
  expect(await invoke("append", { revision: 2, rows: [row] })).toMatchObject({
    error: 409,
  });
  expect(await invoke("append", { revision: 1, rows: [row] })).toEqual({
    ...status,
    added: 0,
  });
  expect(await invoke("status")).toEqual(status);
  await provision(
    db,
    workspace,
    { ...grant, client: (await setup()).client },
    Date.now(),
  );
  expect(await invoke("status")).toMatchObject({ error: 401 });
  await expect(
    commitOperations(
      db,
      workspace,
      await backup({ workspace, rows: [row, mail], queue: [] }),
      false,
      1,
      grant,
    ),
  ).rejects.toThrow(/NOT NULL/);
  expect((await latest(db, workspace))?.revision).toBe(1);
});
