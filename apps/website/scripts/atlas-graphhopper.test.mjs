import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { graphHopper } from "./atlas-graphhopper.mjs";
import { parseAreas } from "../atlas/areas.mjs";

await test("GraphHopper inbound contours use only the selected local server", async () => {
  const urls = [];
  const polygon = {
    type: "Feature",
    properties: { bucket: 0 },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [2, 41],
          [3, 41],
          [3, 42],
          [2, 41],
        ],
      ],
    },
  };
  let status = 200;
  let body = JSON.stringify({ polygons: [polygon] });
  const router = createServer((req, res) => {
    urls.push(req.url);
    res.writeHead(status, { Location: "/redirect" }).end(body);
  });
  router.listen(0, "127.0.0.1");
  await once(router, "listening");
  try {
    const config = {
      server: "http://127.0.0.1:" + router.address().port,
      destination: [2.18, 41.395],
      mode: "walk",
      minutes: 20,
    };
    for (const [mode, profile] of [
      ["walk", "foot"],
      ["cycle", "bike"],
      ["drive", "car"],
    ]) {
      const result = await graphHopper({ ...config, mode });
      const url = new URL(urls.at(-1), config.server);
      assert.equal(url.pathname, "/isochrone");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        point: "41.395,2.18",
        profile,
        time_limit: "1200",
        buckets: "1",
        reverse_flow: "true",
      });
      const [contour] = parseAreas(result).contours;
      assert.equal(contour.mode, mode);
      assert.equal(contour.time, 20);
    }
    for (const change of [
      { server: "https://router.invalid" },
      { server: config.server + "@router.invalid" },
      { server: config.server + "/path" },
      { mode: "transit" },
      { destination: [180, 100] },
      { minutes: 0 },
      { minutes: 1.2 },
      { port: 90 },
    ]) {
      await assert.rejects(graphHopper({ ...config, ...change }));
    }
    assert.equal(urls.length, 3);
    status = 302;
    await assert.rejects(graphHopper(config));
    assert.equal(urls.length, 4);
    status = 200;
    for (const invalid of [
      "invalid",
      "{}",
      "x".repeat(1048577),
      JSON.stringify({ polygons: [polygon, polygon] }),
      JSON.stringify({
        polygons: [{ ...polygon, properties: { direction: "outbound" } }],
      }),
    ]) {
      body = invalid;
      await assert.rejects(graphHopper(config));
    }
  } finally {
    router.close();
  }
});
