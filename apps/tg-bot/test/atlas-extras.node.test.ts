import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { fixtures, snapshot } from "../scripts/atlas.ts";
import { AtlasExtras } from "../scripts/atlas-extras.ts";
import { atlasServer, encode } from "../scripts/atlas-server.ts";

const now = Date.now(),
  secret = "a".repeat(32);
const photo = "https://img3.idealista.com/blur/WEB_DETAIL/0/id.jpg";
afterEach(() => vi.unstubAllGlobals());
function listing() {
  const row = fixtures(now)[0];
  row.properties.URL = { url: "https://www.idealista.com/inmueble/123/" };
  row.properties["Listing ID"] = {
    rich_text: [{ plain_text: "idealista:123" }],
  };
  row.properties["Photo URL"] = { url: photo };
  return row;
}
test("private surveys require current identity and coordinates, expire and never enter the export", async () => {
  const data = await snapshot(false, secret, now);
  const dir = mkdtempSync(join(tmpdir(), "atlas-survey-"));
  const file = join(dir, "local.json");
  const building = data.homes.find((h) => h.precision === "building")!;
  const area = data.homes.find((h) => h.precision === "area")!;
  const record = {
    key: building.key,
    lat: building.lat,
    lon: building.lon,
    radius: 800,
    observed: new Date(now).toISOString(),
    source: "Walking survey",
    shops: 3,
    gyms: 0,
    parks: -3,
    noise: "low",
    notes: "secret",
  };
  const survey = {
    key: area.key,
    area: area.area,
    source: "Civic survey",
    observed: record.observed,
    shops: 7,
    noise: "unknown",
  };
  const get = async (records: object[]) => {
    writeFileSync(file, JSON.stringify({ version: 1, records }));
    const extras = new AtlasExtras(false, file);
    const observed = await snapshot(false, secret, now, extras);
    return extras.expose(observed, false, now);
  };
  try {
    const result = await get([record, survey]);
    expect(result[building.key].insights).toEqual({
      source: record.source,
      scope: "building",
      observed: record.observed,
      shops: 3,
      gyms: 0,
      parks: null,
      transit: null,
      noise: "low",
    });
    expect(result[area.key].insights).toMatchObject({
      scope: "area",
      noise: null,
      shops: 7,
    });
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(
      encode(await snapshot(false, secret, now, new AtlasExtras(false, file))),
    ).toEqual(encode(data));
    for (const patch of [
      { lat: 0 },
      { key: area.key },
      { observed: new Date(now - 31 * 86400000).toISOString() },
      { observed: new Date(now + 1).toISOString() },
      { radius: 300 },
      { source: "<script>" },
    ])
      expect(await get([{ ...record, ...patch }])).toEqual({});
    expect(
      await get([record, record, { ...survey, area: "Different" }]),
    ).toEqual({});
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("private photo endpoint requires authenticated refresh, exact opaque key and an approved portal image", async () => {
  const data = await snapshot(false, secret, now);
  const { key } = data.homes[0];
  const row = listing();
  const extras = new AtlasExtras(true);
  const rows = new Map([[key, row]]);
  extras.prepare(data, rows, now);
  expect(extras.expose(data, true, now)).toEqual({});
  const user = "reader",
    password = "p".repeat(32);
  const source = {
    check: vi.fn<() => void>(),
    authorizePhoto: vi.fn<() => Promise<void>>(async () => {}),
  };
  const server = atlasServer(
    { origin: "http://127.0.0.1:4180", user, password, extras, source },
    async () => data,
  );
  const upstream = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", upstream);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const get = (path: string, auth = true) =>
      new Promise<{ status: number; type?: string; body: Buffer }>(
        (resolve, reject) => {
          const req = request(
            "http://127.0.0.1:" + addr.port + path,
            {
              headers: {
                host: "127.0.0.1:4180",
                authorization: auth
                  ? "Basic " +
                    Buffer.from(user + ":" + password).toString("base64")
                  : "",
              },
            },
            (res) => {
              const body: Buffer[] = [];
              res.on("data", (chunk) => body.push(chunk));
              res.on("end", () =>
                resolve({
                  status: res.statusCode!,
                  type: res.headers["content-type"],
                  body: Buffer.concat(body),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        },
      );
    const path = "/api/atlas/photo/" + key;
    expect((await get(path)).status).toBe(404);
    const loaded = await get("/api/atlas");
    expect(JSON.parse(loaded.body.toString()).extras).toEqual({
      [key]: { photo: true },
    });
    expect(loaded.body.toString()).not.toContain("idealista");
    expect((await get(path, false)).status).toBe(401);
    expect((await get(path + "?url=x")).status).toBe(404);
    expect((await get("/api/atlas/photo/" + "b".repeat(32))).status).toBe(404);
    expect(await extras.photo(key, now + 600000)).toBeUndefined();
    expect(upstream).not.toHaveBeenCalled();
    const headers = { "Content-Type": "image/jpeg" };
    const bytes = Uint8Array.of(255, 216, 255, 1, 255, 217);
    upstream.mockResolvedValueOnce(new Response(bytes, { headers }));
    const response = await get(path);
    expect(response.status).toBe(200);
    expect(response.type).toBe("image/jpeg");
    expect(response.body).toEqual(Buffer.from(bytes));
    expect(upstream).toHaveBeenCalledWith(
      photo,
      expect.objectContaining({
        redirect: "manual",
        headers: { Accept: "image/jpeg" },
      }),
    );
    for (const bad of [
      new Response(bytes, { status: 302, headers }),
      new Response(bytes),
      new Response("<html>", { headers }),
      new Response(new Uint8Array(2097153), { headers }),
    ]) {
      upstream.mockResolvedValueOnce(bad);
      expect((await get(path)).status).toBe(404);
    }
    source.authorizePhoto.mockRejectedValueOnce(Error("revoked"));
    expect((await get(path)).status).toBe(503);
    expect((await get(path)).status).toBe(404);
    await get("/api/atlas");
    upstream.mockImplementationOnce(async () => {
      source.check.mockImplementationOnce(() => {
        throw Error("drift");
      });
      return new Response(bytes, { headers });
    });
    const stopped = await get(path);
    expect(stopped.status).toBe(503);
    expect(stopped.body).toHaveLength(0);
    expect((await get(path)).status).toBe(404);
    for (const url of [
      "https://127.0.0.1/img.jpg",
      photo + "?id=private",
      "https://img3.idealista.com/blur/../bad.jpg",
    ]) {
      row.properties["Photo URL"] = { url };
      extras.prepare(data, rows, now);
      expect(extras.expose(data, false, now)).toEqual({});
      expect((await get(path)).status).toBe(404);
    }
  } finally {
    server.close();
  }
});

import { eligiblePhoto, atlasPhoto } from "../src/atlas-photo.ts";
test("portable media helper rejects missing identity or mismatched listing and only returns approved JPEG bytes", async () => {
  const row = listing();
  const bytes = Uint8Array.of(255, 216, 255, 1, 255, 217);
  const upstream = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(bytes, { headers: { "Content-Type": "image/jpeg" } }),
    );
  vi.stubGlobal("fetch", upstream);
  expect(eligiblePhoto(row)).toBe(true);
  expect(await atlasPhoto(row)).toEqual(bytes);
  row.properties.URL = { url: "https://www.idealista.com/inmueble/124/" };
  expect(await atlasPhoto(row)).toBeUndefined();
  delete row.properties["Listing ID"];
  expect(eligiblePhoto(row)).toBe(false);
  expect(upstream).toHaveBeenCalledTimes(1);
});
