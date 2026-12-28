import { test, expect, vi, afterEach } from "vitest";
import { mkdtempSync, statSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { URL } from "node:url";
import { defaultPolicy } from "@rentswoop/housing";
import { rank, shortlist } from "@rentswoop/housing/ranking";
import { parseAtlas, projectAtlas } from "@rentswoop/housing/atlas";
import { atlasLink } from "../src/atlas-link.ts";
import { sendCard } from "../src/send-card.ts";
import { fixtures, snapshot, save } from "../scripts/atlas.ts";
import { launch, atlasServer, mac, encode } from "../scripts/atlas-server.ts";

vi.mock("../scripts/assistant.ts", () => ({
  liveProfile: () => ({
    NOTION_SOURCE: "inventory",
    VERIFICATION_SOURCE: "queue",
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const secret = "a".repeat(32),
  owner = "123",
  token = "demo";
const telegram = { owner, secret, token };
const env = { ATLAS_KEY: secret, ATLAS_BOT: "ExampleBot/atlas" };
const now = Date.now(),
  seconds = Math.floor(now / 1000);
const rows = fixtures(now);
test("projection keeps shortlist order and price floors without source text, identifiers or links", async () => {
  const data = await snapshot(false, secret, now);
  const ranked = rank(rows, defaultPolicy, now);
  expect(data.homes.map((x) => x.price)).toEqual(
    shortlist(ranked).map((x) => x.cost),
  );
  expect(data.homes).toHaveLength(6);
  expect(data.homes.filter((x) => x.precision === "unknown")).toHaveLength(3);
  expect(data.homes.find((x) => x.floor)?.monthly.fees).toBeNull();
  expect(encode(data)).not.toMatch(
    /demo:|example.test|11111111111111111111111111111111/,
  );
  expect(() =>
    projectAtlas(
      rank([...rows, rows[0]], defaultPolicy, now),
      now,
      true,
      () => secret,
    ),
  ).toThrow("Ambiguous");
  const first = data.homes[0];
  for (const patch of [
    { lat: 91 },
    { name: "<script>" },
    { key: "oops" },
    { url: "private" },
    { price: -1 },
    {
      trips: {
        ...first.trips,
        work: { low: 33, high: 32, kind: "stored", at: null },
      },
    },
  ]) {
    expect(() =>
      parseAtlas({ ...data, homes: [{ ...first, ...patch }] }),
    ).toThrow("Invalid Atlas");
  }
  expect(() => parseAtlas({ ...data, version: 2 })).toThrow("Invalid Atlas");
  expect(() => parseAtlas({ ...data, homes: [first, first] })).toThrow(
    "Invalid Atlas",
  );
  first.trips.work = { kind: "estimate", low: 10, high: 20, at: data.asOf };
  first.tier = "visit";
  first.reviewedAt = data.asOf;
  const older = parseAtlas(data, now + 8 * 86400000);
  expect(older.homes[0]).toMatchObject({
    tier: "check",
    trips: { work: null },
  });
  expect(parseAtlas(data, now).homes[0].trips.work?.low).toBe(10);
});
test("private files are exclusive, outside the checkout and permission restricted", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-"));
  try {
    const path = join(dir, "test.json");
    save(path, "{}");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(() => save(path, "{}")).toThrow("EEXIST");
    expect(() => save("local.json", "{}")).toThrow("absolute");
    symlinkSync(process.cwd(), join(dir, "inside"), "dir");
    expect(() => save(join(dir, "inside", "test.json"), "{}")).toThrow(
      "private directory",
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test("partial inventory fails closed, inaccessible evidence demotes the complete inventory", async () => {
  vi.stubEnv("RENTSWOOP_NOTION", "synthetic");
  vi.stubEnv("VERIFICATION_SOURCE", "");
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ results: rows, has_more: true }))
    .mockResolvedValueOnce(Response.json({ results: rows, has_more: false }))
    .mockRejectedValue(Error("private"));
  vi.stubGlobal("fetch", fetcher);
  await expect(snapshot(true, secret, now)).rejects.toThrow("Incomplete");
  const data = await snapshot(true, secret, now);
  expect(data.coverage).toBe("partial");
  expect(data.homes.every((x) => x.tier === "check")).toBe(true);
});
function sign(ref: string, id = owner, at = seconds) {
  const params = new URLSearchParams({
    auth_date: String(at),
    start_param: ref,
    user: JSON.stringify({ id: Number(id) }),
  });
  const data = Array.from(params, ([k, v]) => k + "=" + v).join("\n");
  params.set("hash", mac(Buffer.from(mac("WebAppData", token), "hex"), data));
  return params.toString();
}
async function ref(at = now) {
  return new URL((await atlasLink(env, rows[0], at))!).searchParams.get(
    "startapp",
  )!;
}
test("signed launches require valid identity, membership, freshness, key and reference", async () => {
  const value = await ref();
  expect(value).not.toContain(rows[0].id);
  const data = await snapshot(false, secret, now);
  expect(launch(sign(value), telegram, seconds)).toBe(data.homes[0].key);
  for (const raw of [
    "",
    sign(value) + "&user=123",
    sign(value) + "x",
    sign(value, "321"),
    sign(value, owner, seconds - 301),
    sign(value, owner, seconds + 1),
    sign(await ref(now - 86400000)),
    sign("a" + value.slice(1).replace(/^./, "b")),
    sign("bad"),
  ]) {
    expect(launch(raw, telegram, seconds)).toBeUndefined();
  }
  expect(launch(sign(value), undefined, seconds)).toBeUndefined();
  expect(
    launch(sign(value), { ...telegram, secret: "b".repeat(32) }, seconds),
  ).toBeUndefined();
});
test("card button is optional, bilingual and preserves vote callbacks", async () => {
  const fetcher = vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json({ ok: true, result: { message_id: 1 } })),
  );
  vi.stubGlobal("fetch", fetcher);
  for (const language of ["en", "ru", undefined] as const) {
    await sendCard(
      {
        TOKEN: token,
        CHAT: "1",
        ...(language ? env : {}),
        SEARCH_POLICY: { ...defaultPolicy, language: language ?? "en" },
      },
      rows[0],
      { text: "demo", url: rows[0].url },
    );
    const [, init] = fetcher.mock.lastCall as unknown as [string, RequestInit];
    const keys = JSON.parse(init.body as string).reply_markup.inline_keyboard;
    expect(keys[1]).toHaveLength(5);
    const urlPattern = expect.stringMatching(
      /^https:\/\/t.me\/ExampleBot\/atlas\?startapp=/,
    );
    expect(keys.slice(2)).toEqual(
      language
        ? [
            [
              {
                text: language === "en" ? "Open on map" : "На карте",
                url: urlPattern,
              },
            ],
          ]
        : [],
    );
  }
});
test("household server checks before reads, never caches, rejects replay and missing homes", async () => {
  const access = {
    origin: "http://127.0.0.1:4180",
    user: "reader",
    password: "p".repeat(32),
    telegram,
  };
  const data = await snapshot(false, secret, now);
  const load = vi.fn<() => Promise<typeof data>>(async () => data);
  const server = atlasServer(access, load);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const url = "http://127.0.0.1:" + addr.port;
    // The actual listening port is selected by the OS.
    const headers = {
      authorization:
        "Basic " + Buffer.from("reader:" + access.password).toString("base64"),
    };
    const request = async (
      path: string,
      options: { authorization?: string; body?: string } = {},
    ) => {
      const { request } = await import("node:http");
      return new Promise<number>((resolve, reject) => {
        const req = request(
          url + path,
          {
            method: options.body ? "POST" : "GET",
            headers: {
              host: "127.0.0.1:4180",
              authorization: options.authorization ?? "",
            },
          },
          (res) => {
            expect(res.headers["cache-control"]).toContain("no-store");
            res.resume();
            resolve(res.statusCode!);
          },
        );
        req.on("error", reject);
        req.end(options.body);
      });
    };
    const api = "/api/atlas",
      mini = api + "/launch";
    expect(await request("/atlas-launch.js")).toBe(200);
    expect(await request(api + "?source=x", headers)).toBe(404);
    expect(await request(api)).toBe(401);
    expect(await request(api, { authorization: "Basic bad" })).toBe(401);
    expect(await request(mini, { body: sign(await ref(), "321") })).toBe(403);
    expect(load).not.toHaveBeenCalled();
    expect(await request(api, headers)).toBe(200);
    load.mockRejectedValueOnce(Error("private"));
    expect(await request(api, headers)).toBe(503);
    data.homes.reverse();
    const body = sign(await ref());
    expect(await request(mini, { body })).toBe(200);
    expect(await request(mini, { body })).toBe(403);
    data.homes = [];
    expect(await request(mini, { body: sign(await ref(now - 1000)) })).toBe(
      404,
    );
    for (let i = 0; i < 30; i++) await request(api);
    expect(await request(api, headers)).toBe(429);
  } finally {
    server.close();
  }
});
