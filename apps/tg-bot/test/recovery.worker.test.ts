import { env as bindings } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vitest";
import {
  eligibilityBlockers,
  type Apartment,
  type SkipReason,
} from "@rentswoop/housing";
import schema from "../schema.sql?raw";
import { scan } from "../src/worker.ts";
import { scanCutoff } from "../src/scan-query.ts";

const deadline = Date.parse("2026-01-09T00:00:00Z");
afterEach(() => {
  vi.restoreAllMocks();
});

async function fixture() {
  const clock = vi.spyOn(Date, "now").mockReturnValue(deadline - 86400000);
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  // Local D1 persists across cases in this file. Reset only this fixture.
  await DB.prepare("DELETE FROM alerts WHERE listing=?")
    .bind("example:42")
    .run();
  const env = {
    DB,
    START: "2026-01-01",
    CHAT: "-4",
    TOKEN: "dummy",
    GROUP_SIZE: "2",
    HOOK: "dummy",
    NOTION: "dummy",
    NOTION_SOURCE: "fake",
  };
  const row: Apartment = {
    id: "a".repeat(32),
    url: "https://example.com/page",
    properties: {
      Apartment: { title: [{ plain_text: "Example flat" }] },
      URL: { url: "https://example.com/flat" },
      "Listing ID": { rich_text: [{ plain_text: "example:42" }] },
      "First seen": { date: { start: "2026-01-02" } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Blocked" } },
      Rent: { number: 1500 },
      Beds: { number: 2 },
    },
  };
  const routes = {
    "Office car": { number: 50 },
    "Beach transit": { number: 15 },
  };
  const send = vi.fn<() => Response>(() =>
    Response.json({ ok: true, result: { message_id: 7 } }),
  );
  const query = vi.fn<() => Response>(() =>
    Response.json({ results: [row], next_cursor: null }),
  );
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/query?")) return query();
    if (url.endsWith("/getChatMemberCount"))
      return Response.json({ ok: true, result: 2 });
    if (url.endsWith("/getChat"))
      return Response.json({ ok: true, result: { id: -4, type: "group" } });
    if (url.endsWith("/sendMessage")) return send();
    throw Error("Unexpected request");
  });
  async function check(...reasons: SkipReason[]) {
    expect(eligibilityBlockers(row, scanCutoff(env.START))).toEqual(reasons);
    await scan(env);
  }
  const claims = async () =>
    (await DB.prepare("SELECT page,listing,state,message FROM alerts").all())
      .results;
  return { row, routes, send, query, clock, check, claims };
}

test("unclaimed lead recovers once even after edits and duplicate imports", async () => {
  const { row, routes, send, query, check, claims } = await fixture();
  const p = row.properties;
  await check("office_missing", "beach_missing", "ineligible_check");
  Object.assign(p, routes);
  await check("ineligible_check");
  p.Check = { select: { name: "Pending" } };
  p["Office car"] = {};
  p["Beach transit"] = {};
  await check("office_missing", "beach_missing", "early_beach_missing");
  Object.assign(p, routes);
  p.Check = { select: { name: "Verified" } };
  await check("score_missing");
  expect(send).not.toHaveBeenCalled();
  expect(await claims()).toEqual([]);
  p.Score = { number: 88 };
  await check();
  expect(send).toHaveBeenCalledTimes(1);
  const delivered = [
    { page: row.id, listing: "example:42", state: "sent", message: 7 },
  ];
  expect(await claims()).toEqual(delivered);
  await check();
  p.Rent = { number: 1450 };
  await check();
  row.id = "b".repeat(32);
  await check();
  expect(send).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(8);
  expect(await claims()).toEqual(delivered);
});

test.each([0, 1])("Pending recovery at deadline plus %i ms", async (offset) => {
  const { row, routes, clock, check, send, claims } = await fixture();
  Object.assign(row.properties, routes);
  await check("ineligible_check");
  clock.mockReturnValue(deadline + offset);
  row.properties.Check = { select: { name: "Pending" } };
  const expected = offset === 0 ? [{ state: "sent", message: 7 }] : [];
  await check(...(offset === 0 ? [] : (["too_old"] as const)));
  expect(send).toHaveBeenCalledTimes(expected.length);
  expect(await claims()).toMatchObject(expected);
});

test("unknown delivery after recovery stays under review", async () => {
  const { row, routes, check, send, claims } = await fixture();
  Object.assign(row.properties, routes);
  await check("ineligible_check");
  row.properties.Check = { select: { name: "Pending" } };
  send.mockImplementationOnce(() => {
    throw Error("Timeout");
  });
  await expect(check()).rejects.toThrow("Delivery needs review");
  await check();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await claims()).toMatchObject([{ state: "review", message: null }]);
});
