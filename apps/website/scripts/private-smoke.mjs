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
  const server = atlasServer(
    { origin, user, password, telegram },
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
