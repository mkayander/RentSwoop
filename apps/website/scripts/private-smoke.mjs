import { historySmoke } from "./history-smoke.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { atlasServer, mac } from "../../tg-bot/scripts/atlas-server.ts";
import { snapshot, fixtures } from "../../tg-bot/scripts/atlas.ts";
import { atlasLink } from "../../tg-bot/src/atlas-link.ts";

export async function privateSmoke(browser) {
  const origin = "http://127.0.0.1:4180",
    user = "reader",
    password = randomBytes(32).toString("hex");
  const telegram = {
    secret: randomBytes(32).toString("hex"),
    owner: "123",
    token: "fixture",
  };
  const now = Date.now();
  const data = await snapshot(false, telegram.secret, now);
  const selected = data.homes[0];
  Object.assign(selected, { precision: "area", lat: null, lon: null });
  selected.trips.gym = {
    low: 4,
    high: 11,
    kind: "estimate",
    at: data.asOf,
    place: {
      id: "gym-001",
      name: "Test Fitness",
      latitude: 41.396,
      longitude: 2.193,
      source: "Test source",
      km: 0.27,
    },
  };
  const extras = {
    expose: () => ({
      [selected.key]: {
        enrichment: {
          center: { longitude: 2.19, latitude: 41.395, radius: 420 },
          garage: { low: 68, high: 100, samples: 4 },
          method: "Local road graph",
          beachName: "Test Cove",
          beachKm: 1.75,
          routes: {
            gym: [
              [2.19, 41.395],
              [2.193, 41.396],
            ],
            work: [
              [2.19, 41.395],
              [2.192, 41.394],
              [2.199, 41.396],
            ],
          },
        },
      },
    }),
  };
  const server = atlasServer(
    { origin, user, password, telegram, extras },
    async () => data,
  );
  server.listen(4180, "127.0.0.1");
  await once(server, "listening");
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(30000);
    await page.setViewport({ width: 390, height: 844 });
    await page.authenticate({ username: user, password });
    await page.goto(origin + "/atlas/?private=1");
    const match = (name) =>
      page.waitForFunction(
        (t) => document.body.innerText.includes(t),
        {},
        name,
      );
    await match(data.homes[0].name);
    await page.waitForFunction(
      () =>
        document
          .querySelector(".road-work.flow")
          ?.getAttribute("d")
          ?.includes("L") &&
        document
          .querySelector(".origin-area")
          ?.getAttribute("d")
          ?.endsWith("Z"),
    );
    await page.waitForSelector(".road-gym.flow[d]");
    await match("Test Fitness");
    assert.equal(await page.$(".origin"), null);
    assert.equal(await page.$(".road-beach"), null);
    await page.setViewport({ width: 1200, height: 840 });
    await page.emulateMediaFeatures([
      { name: "prefers-reduced-motion", value: "reduce" },
    ]);
    assert.equal(
      await page.$eval(
        ".road-work.flow",
        (el) => getComputedStyle(el).animationName,
      ),
      "none",
    );
    await page
      .locator('::-p-aria(Disable Work connection[role="button"])')
      .click();
    await page.waitForFunction(() => !document.querySelector(".road-work"));
    await page
      .locator('::-p-aria(Enable Work connection[role="button"])')
      .click();
    await page.locator('::-p-aria(View home details[role="button"])').click();
    await match("Test Cove · 1.75 km");
    await match("Test Fitness · 0.27 km");
    await match("Parking across the catalog");
    await match("Local road graph");
    await page.locator('::-p-aria(Close[role="button"])').click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    await page.setViewport({ width: 390, height: 844 });
    const press = async (name) =>
      page.locator("::-p-aria(" + name + '[role="button"])').click();
    await press("Metro layer");
    await press("Metro layer");
    await press("Region");
    await page.waitForSelector(".station-dot");
    assert.ok(
      await page.$eval(
        ".region-map",
        (el) => el.clientWidth >= 380 && el.clientHeight > 300,
      ),
    );
    assert.equal(await page.$$eval(".rail-chips button", (a) => a.length), 15);
    await press("L1");
    await page.waitForSelector(".rail-summary select");
    await page.select(
      ".rail-summary select",
      await page.$eval(".rail-summary option:nth-child(2)", (o) => o.value),
    );
    await press("Metro layer");
    await page.waitForSelector(".rail-info", { hidden: true });
    await page.waitForSelector(".region-map");
    await press("Metro layer");
    assert.ok(await page.$eval(".rail-summary select", (el) => el.value));
    await press("Fit region");
    await page.waitForSelector(".region-price");
    await press("City");
    await historySmoke(page);
    const link = await atlasLink(
      { ATLAS_KEY: telegram.secret, ATLAS_BOT: "ExampleBot/atlas" },
      fixtures(now)[2],
      now,
    );
    const ref = new URL(link).searchParams.get("startapp");
    const params = new URLSearchParams({
      auth_date: String(Math.floor(now / 1000)),
      start_param: ref,
      user: '{"id":123}',
    });
    params.set(
      "hash",
      mac(
        Buffer.from(mac("WebAppData", telegram.token), "hex"),
        Array.from(params, ([k, v]) => k + "=" + v).join("\n"),
      ),
    );
    const url =
      origin +
      "/atlas/?tgWebAppStartParam=" +
      ref +
      "#tgWebAppData=" +
      encodeURIComponent(params.toString());
    await page.goto(url);
    await match(data.homes[2].name);
    assert.equal(page.url(), origin + "/atlas/");
    await page.goto("about:blank");
    await page.goto(url);
    await match("Unable to open");
  } finally {
    await page.close();
    server.close();
  }
}
