import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
export async function atlas(page, origin, mobile, desktop) {
  // SwiftShader can take several seconds to produce a stable frame on hosted runners.
  page.setDefaultTimeout(30000);
  const dir = "lighthouse-reports/atlas";
  await mkdir(dir, { recursive: true });
  const screenshot = (name) =>
    page.screenshot({ path: dir + "/" + name + ".jpg", quality: 86 });
  const click = async (sel) => {
    try {
      await page.locator(sel).click();
    } catch (error) {
      throw new Error("Atlas control " + sel + " failed", { cause: error });
    }
  };
  const expect = (text) =>
    page.waitForFunction((t) => document.body.innerText.includes(t), {}, text);
  const close = () => page.keyboard.press("Escape");
  const storage = () =>
    page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  const before = await storage();
  await page.setViewport(desktop);
  await page.goto(origin + "/atlas/?private=1#tgWebAppData=ignored");
  await expect("Marina loft");
  assert.equal(await page.$("input[type=file]"), null);
  await page.waitForSelector(".loader", { hidden: true, timeout: 30000 });
  await page.waitForFunction(() =>
    performance
      .getEntriesByType("resource")
      .some((r) => r.name.includes("/assets/lod-") && r.decodedBodySize > 0),
  );
  await screenshot("day");
  assert.equal(
    await page.$eval(".credit a", (el) => el.href),
    "https://www.openstreetmap.org/copyright",
  );
  await click(".credit button");
  await page.waitForSelector('dialog a[href="./data/"]');
  await close();
  await page.waitForSelector("dialog", { hidden: true });
  await click(".homecard .trips-head .link");
  await expect("Eurofitness Estació del Nord");
  await close();
  await page.waitForSelector("dialog", { hidden: true });
  await click('[aria-label="Metro layer"]');
  assert.equal(
    await page.$eval(".tunnel-toggle", (el) => el.getAttribute("aria-pressed")),
    "false",
  );
  await click('[aria-label="Metro layer"]');
  assert.equal(await page.$(".map-switch"), null);
  const surface = await page.$(".map canvas");
  await page.emulateMediaFeatures([
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
  const checkFrame = async () => {
    await page.waitForFunction(() => {
      const rect = (selector) =>
        document.querySelector(selector)?.getBoundingClientRect();
      const svg = rect(".metro-overlay"),
        map = rect(".map"),
        card = rect(".homecard"),
        price = rect(".marker.active"),
        rail = rect(".rail-info"),
        tools = rect(".map-tools"),
        actions = rect(".map-actions"),
        zones = rect(".zones"),
        canvas = rect(".map canvas");
      return (
        svg?.left === 0 &&
        svg.width === innerWidth &&
        svg.height === map.height &&
        canvas.left === 0 &&
        canvas.width === innerWidth &&
        canvas.height === map.height &&
        actions.right < zones.left &&
        document.querySelector(".marker.active")?.style.visibility ===
          "visible" &&
        price.left > (innerWidth >= 760 ? card.right : 0) &&
        price.right < map.right &&
        price.top > map.top &&
        price.bottom < map.bottom &&
        (!rail ||
          (rail.left >= (innerWidth >= 760 ? card.right : 0) &&
            (rail.right <= tools.left || rail.top >= tools.bottom)))
      );
    });
  };
  const zoomState = async (level) =>
    page.waitForFunction(
      (level) => {
        const { detail, pitch } = document.querySelector(".map canvas").dataset;
        if (level === "street") return +detail === 1 && +pitch === 49;
        if (level === "transition")
          return +detail > 0 && +detail < 1 && +pitch > 0 && +pitch < 49;
        return +detail === 0 && +pitch === 0;
      },
      {},
      level,
    );
  for (const viewport of [
    { width: 1111, height: 1252 },
    { width: 1536, height: 1080 },
    { width: 768, height: 900 },
    mobile,
    desktop,
  ]) {
    await page.setViewport(viewport);
    await click(".map-actions button:first-child");
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await zoomState("overview");
    await checkFrame();
    const transform = () => page.$eval(".origin", (el) => el.style.transform);
    const before = await transform();
    await click('[aria-label="Metro lines"]');
    await page.waitForSelector(".rail-chips button:nth-child(2)");
    await checkFrame();
    assert.equal(await transform(), before);
    if (viewport === desktop) {
      const names = await page.$$eval(".station-label", (labels) =>
        labels.map((el) => el.textContent),
      );
      assert.ok(names.length > 0);
      assert.equal(new Set(names).size, names.length);
      await screenshot("metro");
    }
    await click(".rail-close");
    assert.equal(await transform(), before);
  }
  await screenshot("region");
  await click('[aria-label="Zoom in"]');
  await zoomState("transition");
  await screenshot("transition");
  await click('[aria-label="Zoom in"]');
  await click('[aria-label="Zoom in"]');
  await zoomState("street");
  await click('[aria-label="Keep map in 2D"]');
  await page.waitForFunction(
    () => +document.querySelector("canvas").dataset.pitch === 0,
  );
  await click('[aria-label="Enable automatic 3D"]');
  await zoomState("street");
  assert.ok(
    await surface.evaluate(
      (el) => el === document.querySelector(".map canvas"),
    ),
  );
  await expect("Marina loft");
  await page.emulateMediaFeatures([]);
  await click('[aria-label="Night mode"]');
  await screenshot("night");
  await click('[aria-label="Barcelona landmarks"]');
  const detail = page.waitForResponse(
    (r) => r.url().endsWith("/assets/1_-2.json.gz") && r.ok(),
  );
  await click("dialog ::-p-text(Badalona)");
  await detail;
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".district")).some(
      (el) =>
        el.textContent === "BADALONA" && el.style.visibility === "visible",
    ),
  );
  await screenshot("badalona");
  await click('[aria-label="Barcelona landmarks"]');
  await click("dialog .cta");
  await page.keyboard.press("ArrowRight");
  await expect("Rambla apartment");
  await click(".homecard .trips-head .link");
  await expect("énergie Fitness Poblenou");
  await close();
  await page.waitForSelector("dialog", { hidden: true });
  await click('[aria-label="Filters"]');
  const bedrooms = await page.$("dialog input:last-of-type");
  await bedrooms.press("Home");
  await (await page.$$("dialog input")).at(-1).press("End");
  await click("dialog .cta");
  await expect("No homes match");
  await click(".empty .cta");
  await page.setViewport(mobile);
  await page.emulateMediaFeatures([
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
  await page.evaluateOnNewDocument(() => {
    const native = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      "getContext",
    ).value;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === "webgl2" ? null : native.call(this, type, ...args);
    };
  });
  await page.goto(origin + "/atlas/");
  await page.waitForSelector(".homecard");
  await page.waitForSelector(".loader", { hidden: true, timeout: 30000 });
  await screenshot("mobile");
  await click(".zonetoggle");
  await expect("3 of 9 homes in reach");
  await click(".zonepane .link");
  await expect("7 of 9 homes in reach");
  await click(".zonecount");
  await expect("4 gained");
  for (const name of [
    "Balcony on Girona",
    "Mercat studio",
    "Seafront flat",
    "Provença penthouse",
  ])
    await expect("New · " + name);
  await click("dialog .actions .link");
  await expect("0 gained");
  await close();
  await click(".zonepane .link");
  await click(".zonecount");
  await click("dialog .actions .cta");
  await expect("Read the self-hosting guide");
  assert.equal((await page.$$(".comparegrid section")).length, 2);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );

  const noCanvas = await page.evaluateOnNewDocument(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.emulateMediaFeatures([
    { name: "prefers-color-scheme", value: "dark" },
  ]);
  await page.goto(origin + "/viewer/");
  await page.waitForSelector("input[type=file]");
  const upload = async (data, selector = "input[type=file]") =>
    page.$eval(
      selector,
      (input, json) => {
        const dt = new DataTransfer();
        dt.items.add(
          new File([json], "catalog.json", { type: "application/json" }),
        );
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      JSON.stringify(data),
    );
  await upload({});
  await expect("Unable to open");
  const homes = Array.from({ length: 150 }, (_, i) => ({
    key: i.toString(16).padStart(32, "0"),
    name: "Private home " + i,
    area: "El Born",
    precision: i === 0 ? "unknown" : i === 1 ? "area" : "building",
    lat: i < 2 ? null : 41.395,
    lon: i < 2 ? null : 2.19,
    price: null,
    floor: true,
    monthly: { rent: null, fees: null, parking: null },
    fit: 70,
    beds: 2,
    size: 65,
    tier: "check",
    next: "Confirm rent",
    risks: [],
    confidence: "low",
    reviewedAt: null,
    trips: { work: null, beach: null, gym: null },
  }));
  const catalog = {
    version: 1,
    asOf: new Date().toISOString(),
    coverage: "complete",
    homes,
  };
  await upload(catalog);
  await expect("150 homes");
  await expect("The map could not start");
  await click(".gridlink");
  assert.equal((await page.$$(".listitem")).length, 150);
  await expect("1 unplaced");
  assert.ok(await page.$(".atlas.night"));
  await page.goBack();
  await page.waitForSelector("dialog", { hidden: true });
  await page.keyboard.press("ArrowRight");
  await expect("Private home 1 ");
  await click('[aria-label="Catalog"]');
  await upload({ ...catalog, homes: homes.reverse() });
  await expect("149 / 150");
  await click('[aria-label="Catalog"]');
  await click("dialog .link");
  await expect("Private viewer");
  await page.removeScriptToEvaluateOnNewDocument(noCanvas.identifier);
  await page.goto(origin + "/viewer/");
  await page.waitForSelector("input[type=file]");
  const located = homes.filter((h) => h.precision === "building").slice(0, 2);
  located[1].lon = 2.21;
  await upload({ ...catalog, homes: located });
  await page.waitForSelector(".homecard");
  await page.waitForSelector(".loader", { hidden: true });
  await click(".zonetoggle");
  await click(".zonepane div button.zonecount");
  await click('[aria-label="Toggle Work"]');
  await click('[aria-label="Toggle Beach"]');
  assert.equal(
    await page.$eval('[aria-label="Gym priority"]', (el) => el.value),
    "preferred",
  );
  await click('[aria-label="Toggle Gym"]');
  const area = (east, mode) => ({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          mode,
          source: "Local fixture",
          destination: mode === "walk" ? [2.18, 41.395] : [2.195, 41.383],
          direction: "inbound",
          generatedAt: catalog.asOf,
          minutes: 20,
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [2.17, 41.38],
              [east, 41.38],
              [east, 41.4],
              [2.17, 41.4],
              [2.17, 41.38],
            ],
          ],
        },
      },
    ],
  });
  await click(".add-place");
  await upload({}, ".personal input[type=file]");
  await expect("Cannot read those areas");
  await upload(area(2.22, "walk"), ".personal input[type=file]");
  await expect("walk · 20 min");
  await click(".add-place");
  await upload(area(2.2, "drive"), ".personal:last-of-type input[type=file]");
  await expect("drive · 20 min");
  await expect("1 in reach");
  assert.equal(
    await page.$eval(".zonepane strong", (el) => el.textContent),
    "20 min",
  );
  await page.waitForSelector('path.area-3-0[d^="M"]');
  await page.waitForSelector('g[clip-path="url(#limit-4)"]');
  await close();
  await page.waitForFunction(
    () => !history.state?.atlasSheet && !document.querySelector("dialog[open]"),
  );
  await screenshot("personal-areas");
  await click(".zonepane div button.zonecount");
  await click('[aria-label="Toggle Gym"]');
  await page.select('[aria-label="Place 2 priority"]', "preferred");
  await expect("2 in reach");
  await click("dialog .actions .cta");
  await expect("1/2 preferred");
  assert.equal((await page.$$(".listitem")).length, 2);
  assert.equal(await storage(), before);
}
