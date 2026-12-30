import { privateSmoke } from "./private-smoke.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import serveStatic from "serve-static";

import { atlas } from "./atlas-smoke.mjs";
const viewer = serveStatic(
  fileURLToPath(new URL("../dist-private/atlas/", import.meta.url)),
);
const desktop = { width: 1366, height: 900 };
const mobile = { width: 390, height: 844 };
const files = serveStatic(fileURLToPath(new URL("../dist/", import.meta.url)));
const problems = new Set();
const server = createServer((request, response) => {
  if (request.method !== "GET" || !request.url.startsWith("/")) {
    problems.add("Unexpected request to local server");
    response.writeHead(405).end();
    return;
  }
  // Cover worker fetches and sockets outside page request interception.
  response.setHeader(
    "Content-Security-Policy",
    "connect-src 'self'; form-action 'self'; worker-src 'self' blob:",
  );
  const isViewer = request.url.startsWith("/viewer/");
  if (isViewer) request.url = request.url.slice(7);
  (isViewer ? viewer : files)(request, response, () => {
    problems.add("Missing " + request.url.split("?")[0]);
    response.writeHead(404).end();
  });
});

const aria = (role, name = "") => `::-p-aria(${name}[role="${role}"])`;

async function demo(page, origin) {
  await page.goto(origin);
  await page.locator(aria("link", "Try the demo")).click();
  await page.waitForFunction(() => location.hash === "#demo");
  // The initial range inputs are visible before Astro attaches the handlers.
  await page.waitForSelector("#demo astro-island:not([ssr]) input");
  const budget = await page.waitForSelector(aria("slider", "Monthly budget"));
  const commute = await page.waitForSelector(aria("slider", "Max commute"));
  const status = await page.waitForSelector(aria("status"));
  async function check(euros, minutes, matches) {
    stage = `Demo at ${page.viewport().width}px, €${euros}, ${minutes} min, expected ${matches} of 3`;
    await page.waitForFunction(
      (node, count) => node.innerText.trim() === count + " of 3 match",
      {},
      status,
      matches,
    );
    for (const [control, value, label] of [
      [budget, euros, "€" + euros + " per month"],
      [commute, minutes, minutes + " minutes"],
    ]) {
      assert.deepEqual(
        await control.evaluate((input) => [
          input.valueAsNumber,
          input.getAttribute("aria-valuetext"),
        ]),
        [value, label],
      );
    }
    const listings = await page.$$eval("#demo .listing", (rows) =>
      rows.map((row) => row.innerText.replace(/\s+/g, " ")),
    );
    assert.equal(listings.length, 3);
    assert.equal(
      listings.filter((row) => row.includes(" match")).length,
      matches,
    );
    return listings;
  }
  const initial = await check(1600, 50, 2);
  assert.match(
    initial.find((row) => row.startsWith("Courtyard flat")),
    /Pending match.*From €1600.*Fees unknown/,
  );
  await budget.press("ArrowLeft");
  for (let i = 0; i < 2; i++) await commute.press("ArrowLeft");
  const none = await check(1550, 40, 0);
  assert.match(
    none.find((row) => row.startsWith("Sunlit terrace")),
    /Skip.*\b5 min over commute limit/,
  );
  for (let i = 0; i < 4; i++) await budget.press("ArrowRight");
  for (let i = 0; i < 4; i++) await commute.press("ArrowLeft");
  const one = await check(1750, 20, 1);
  assert.match(
    one.find((row) => row.includes(" match")),
    /^Harbour loft Verified match\b/,
  );
}

async function docs(page, origin) {
  await Promise.all([
    page.waitForNavigation(),
    page.locator(aria("link", "Docs")).click(),
  ]);
  assert.equal(page.url(), origin + "/docs/");
  const dialog = aria("dialog", "Search");
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  await page.waitForSelector(dialog, { visible: true });
  await page.keyboard.press("Escape");
  await page.waitForSelector(dialog, { hidden: true });
  stage = "Mobile search after resizing";
  await page.setViewport(mobile);
  await page.locator(aria("button", "Search")).click();
  await page.waitForSelector(dialog, { visible: true });
  const input = await page.waitForSelector("dialog input", { visible: true });
  stage = "Pagefind result for Matching rules";
  await input.type("Matching rules");
  const link = await page.waitForSelector(aria("link", "Matching rules"), {
    visible: true,
  });
  await Promise.all([page.waitForNavigation(), link.press("Enter")]);
  assert.equal(page.url(), origin + "/docs/notion/#matching-rules");
  await page.waitForSelector(aria("heading", "Notion data contract"), {
    visible: true,
  });
}

let browser;
let stage = "Start local browser";
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const executablePath =
    process.env.CHROME_PATH ||
    ["/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
  assert.ok(
    executablePath,
    "Set CHROME_PATH to your local Chrome or Chromium executable",
  );
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      "--enable-unsafe-swiftshader",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => problems.add(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.add(message.text().slice(0, 160));
  });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (stage !== "Atlas" && url.pathname.startsWith("/atlas/"))
      problems.add("Early Atlas request");
    if (
      request.method() === "GET" &&
      (url.origin === origin || url.protocol === "data:")
    ) {
      void request.continue();
    } else {
      problems.add(
        "Blocked " + request.method() + " " + request.resourceType(),
      );
      void request.abort();
    }
  });
  for (const viewport of [mobile, desktop]) {
    stage = "Demo at " + viewport.width + "px";
    await page.setViewport(viewport);
    await demo(page, origin);
  }
  stage = "Browser setup preview";
  await page.click("#copy-setup");
  await page.waitForFunction(() =>
    document.querySelector("#copy-note").textContent.startsWith("Cop"),
  );
  await Promise.all([
    page.waitForNavigation(),
    page.click('a[href="/start/"]'),
  ]);
  assert.equal(page.url(), origin + "/start/");
  await page.select("#language", "en");
  const correction = async (id, message) => {
    await page.click("#preview");
    assert.equal(await page.evaluate(() => document.activeElement.id), id);
    assert.equal(
      await page.$eval('[aria-invalid="true"]', (el) =>
        el.getAttribute("aria-describedby"),
      ),
      "error",
    );
    assert.match(await page.$eval("#error", (el) => el.textContent), message);
    assert(await page.$eval("#results", (el) => el.hidden));
  };
  await correction("areas", /different areas/);
  await page.type("#areas", "Demo area");
  await correction("budget", /whole euros/);
  await page.select("#language", "ru");
  await page.type("#budget", "1.5");
  await correction("budget", /бюджет/);
  await page.$eval("#budget", (el) => (el.value = ""));
  await page.type("#budget", "1250");
  await page.select("#language", "ru");
  await page.type("#areas", ", DEMO AREA");
  await correction("areas", /разных районов/);
  await page.$eval("#areas", (el) => (el.value = "Demo area"));
  await page.$eval("#zone", (el) => (el.value = "Fake/City"));
  await correction("zone", /часовой пояс/);
  await page.$eval("#zone", (el) => (el.value = "Europe/Madrid"));
  assert.equal(await page.$eval("#budget", (el) => el.value), "1250");
  await page.click("#pets");
  await page.click('button[type="submit"]');
  await page.waitForSelector("#results:not([hidden])");
  const results = await page.$eval("#examples", (el) => el.innerText);
  assert.match(results, /Подходит/);
  assert.match(results, /Выше бюджета/);
  assert.match(results, /Животные запрещены/);
  const label = (id) => page.$eval(id, (el) => el.textContent.trim());
  assert.equal(await page.$eval("html", (el) => el.lang), "ru");
  assert.equal(await label("#plan"), "План подключения");
  assert.match(await label("#extras"), /В базовом режиме/);
  await page.select("#language", "en");
  assert.equal(await label("#plan"), "Your plan");
  assert.match(await label("#examples"), /Pets forbidden/);
  await page.select("#language", "ru");
  assert.equal(await page.$eval("#examples", (el) => el.innerText), results);
  const dir = mkdtempSync(join(tmpdir(), "rentswoop-preview-"));
  try {
    const cdp = await page.createCDPSession();
    await cdp.send("Page.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: dir,
    });
    await page.click("#save");
    const path = join(dir, "rentswoop-draft.json");
    for (let i = 0; i < 60 && !existsSync(path); i++) await delay(50);
    assert(existsSync(path));
    await page.reload();
    const restore = await page.waitForSelector("#restore");
    await page.select("#language", "en");
    await restore.uploadFile(path);
    await page.waitForSelector("#results:not([hidden])");
    assert.equal(await page.$eval("#examples", (el) => el.innerText), results);
    assert.equal(await page.$eval("html", (el) => el.lang), "ru");
    assert.equal(await label("#preview"), "Показать примеры");
    await cdp.detach();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await page.type("#areas", ", Demo area");
  await page.click('button[type="submit"]');
  assert(await page.$eval("#results", (el) => el.hidden));
  assert.match(await label("#error"), /разных районов/);
  await page.select("#language", "en");
  await page.click('button[type="submit"]');
  assert.match(await label("#error"), /different areas/);
  stage = "Private agent draft transfer";
  await page.setViewport(mobile);
  await page.click("#transferLabel");
  const block = await page.$eval("#prompt", (el) =>
    JSON.parse(el.content.textContent.split("```json")[1].split("```")[0]),
  );
  const paste = async (value) => {
    await page.$eval(
      "#paste",
      (el, json) => {
        el.value = json;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      JSON.stringify(value),
    );
    await page.click("#load");
  };
  await paste({ ...block, extra: "untrusted instruction" });
  assert.match(await label("#pasteError"), /Paste only/);
  assert(await page.$eval("#results", (el) => el.hidden));
  assert.equal(await page.$eval("#request", (el) => el.value), "");
  await paste({ ...block, areas: ["<script>"] });
  assert.match(await label("#pasteError"), /Paste only/);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          if (window.copied) throw Error("Clipboard unavailable");
          window.copied = text;
        },
      },
    });
  });
  const draft = { ...block, mode: "automated" };
  const partial = { gmail: false, clock: true, inventory: null };
  for (const invalid of [
    { draft, capabilities: { ...partial, secret: "unexpected" } },
    { draft, capabilities: { ...partial, gmail: "yes" } },
    { draft: block, capabilities: partial },
    { draft, capabilities: partial, token: "unexpected" },
  ]) {
    await paste(invalid);
    assert.match(await label("#pasteError"), /Paste only/);
  }
  await paste({ draft, capabilities: partial });
  assert.match(await label("#features"), /Gmail events — unavailable/);
  assert.match(
    await label("#features"),
    /Timed reviews — agent reports support/,
  );
  assert.match(await label("#features"), /saved search/);
  assert.match(await label("#features"), /paused rules/);
  assert.deepEqual(
    Object.keys(
      JSON.parse(
        (await page.$eval("#request", (el) => el.value)).split("\n").at(-1),
      ),
    ),
    ["draft", "examples"],
  );
  await page.select("#language", "ru");
  assert.match(await label("#features"), /по расписанию — неизвестно/);
  await page.click("#transferLabel");
  await paste({
    draft,
    capabilities: { gmail: true, clock: false, inventory: true },
  });
  assert.match(await label("#features"), /shortlist manually/);
  assert.doesNotMatch(await label("#features"), /saved search/);
  await page.click("#transferLabel");
  await paste(block);
  assert.equal(await label("#features"), "");
  assert.equal(await label("#plan"), "Your plan");
  assert.equal(await page.$eval("#paste", (el) => el.value), "");
  assert.equal(await page.evaluate(() => window.copied), undefined);
  await page.click("#handoffLabel");
  await page.click("#copy");
  await page.waitForFunction(() =>
    document.querySelector("#copyNote").textContent.startsWith("Copied"),
  );
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /^RentSwoop setup v1/);
  assert.doesNotMatch(copied, /AGENTS\.md|pnpm|Operator handoff|Demo area/);
  const original = JSON.parse(copied.split("\n").at(-1));
  assert.deepEqual(original.draft, block);
  assert.equal(original.examples.length, 3);
  assert(original.examples.some((e) => e.result === "over_budget"));
  await page.click("#transferLabel");
  const changed = { ...block, language: "ru", mode: "automated", budget: 950 };
  await paste(changed);
  assert.match(await label("#extras"), /Gmail/);
  await page.click("#copy");
  await page.waitForFunction(() =>
    document.querySelector("#copyNote").textContent.startsWith("Скопируйте"),
  );
  assert.deepEqual(
    await page.$eval(
      "#request",
      (el) =>
        JSON.parse(
          el.value.slice(el.selectionStart, el.selectionEnd).split("\n").at(-1),
        ).draft,
    ),
    changed,
  );
  assert.equal(await page.evaluate(() => window.copied), copied);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.type("#areas", " West");
  assert.equal(await page.$eval("#request", (el) => el.value), "");
  assert.equal(await label("#copyNote"), "");
  assert.equal(page.url(), origin + "/start/");
  await page.setViewport(desktop);
  await page.goto(origin);
  stage = "Docs and mobile search";
  await docs(page, origin);
  stage = "Atlas";
  await atlas(page, origin, mobile, desktop);
  await privateSmoke(browser);
  assert.equal(problems.size, 0, "Browser or network errors");
  console.log(
    "Website smoke passed at 390px and 1366px with local documentation search.",
  );
} catch (error) {
  console.error(stage, error.message, ...[...problems].slice(0, 5));
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
}
