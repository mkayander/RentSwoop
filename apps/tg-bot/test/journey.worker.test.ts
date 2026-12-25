import { assert, expect, vi, test } from "vitest";
import { env as bindings } from "cloudflare:workers";
import {
  defaultPolicy,
  rentalDetail,
  type Apartment,
} from "@rentswoop/housing";
import { parkingScenario } from "@rentswoop/housing/parking";
import { rank, rankingText, shortlist } from "@rentswoop/housing/ranking";
import schema from "../schema.sql?raw";
import worker, { scan } from "../src/worker.ts";
import { enqueue, reconcile, results } from "../src/verification.ts";
import { rankedInventory } from "../src/evidence.ts";
import { listingMedia, reviewSources } from "../src/listing-media.ts";

const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const current = "2026-03-02T12:00:00Z";
const link = "https://yaencontre.com/alquiler/piso/inmueble-111-222";
const copy =
  "https://habitaclia.com/alquiler/piso/centro/example/aaaaaaaa-1111-4111-8111-111111111111/d";
const listing = rentalDetail(link)!.listing;
const page = "a".repeat(32);
const apartment = (id: string, url: string): Apartment => ({
  id,
  url: "https://notion.so/" + id,
  properties: {
    Apartment: { title: [{ plain_text: "Example block" }] },
    Stage: { select: { name: "New" } },
    Check: { select: { name: "Verified" } },
    "First seen": { date: { start: "2026-03-01" } },
    "Listing ID": rich(rentalDetail(url)!.listing),
    URL: { url },
    Rent: { number: 1200 },
    Beds: { number: 2 },
    "Photo URL": {
      url: "https://static.fotocasa.es/images/ads/aaaaaaaa-1111-4111-8111-111111111111?rule=f_640x480_jpg_70",
    },
  },
});

test("discovery, digest, RS2, overlapping reconciliation, confirmed fields and a single voted delivery", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(current));
  const DB = (bindings as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  const e = {
    DB,
    TOKEN: "fake",
    NOTION: "fake",
    NOTION_SOURCE: "homes",
    VERIFICATION_SOURCE: "queue",
    OWNER_ID: "10",
    CHAT: "-4",
    GROUP_SIZE: "2",
    HOOK: "abc",
    START: "2020-01-01",
    RATING_PROPERTY: "My rating",
    WITHDRAWAL_GUARD: "on",
  };
  const row = apartment(page, link),
    other = apartment("b".repeat(32), link.replace("222", "223"));
  const inventory = new Map([[listing, row]]);
  const digest = () => {
    const repeated = apartment("c".repeat(32), link);
    repeated.properties["First seen"] = { date: { start: current } };
    for (const r of [repeated, other]) {
      const key = rentalDetail(r.properties.URL.url!)!.listing;
      if (!inventory.has(key)) inventory.set(key, r);
    }
  };
  digest();
  expect(inventory.size).toBe(2);
  expect(inventory.get(listing)).toBe(row);
  expect(row.properties["First seen"].date?.start).toBe("2026-03-01");
  expect(listingMedia(row, page, listing)).toMatchObject({
    listing: link,
    photo: undefined,
  });
  expect(listingMedia(other, other.id, listing).listing).toBeUndefined();
  expect(
    reviewSources(
      "Source: " + copy + "\nSource: " + other.properties.URL.url,
      listing,
    ).sources,
  ).toEqual([{ text: "🔗 Habitaclia", url: copy }]);
  let submitted = 0,
    done = false;
  const sends: string[] = [],
    patches: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (url: string, opts: { body: string; method: string }) => {
      if (url.includes("/homes/query?"))
        return Response.json({
          results: [...inventory.values()],
          has_more: false,
        });
      if (url.endsWith("/pages")) {
        assert.equal(
          JSON.parse(opts.body).properties.Request.title[0].text.content,
          "batch:" + page,
        );
        submitted++;
        return Response.json({});
      }
      if (url.includes("/queue/query?"))
        return Response.json({
          has_more: false,
          results: submitted
            ? [
                {
                  created_time: current,
                  properties: {
                    Request: { title: [{ plain_text: "batch:" + page }] },
                    Batch: rich("batch"),
                    Apartment: rich(page),
                    "Listing ID": rich(listing),
                    State: { select: { name: done ? "Done" : "Queued" } },
                    Result: rich(
                      done
                        ? 'Published\nRS2:{"o":[15,20],"b":[10,15],"r":["availability"],"original":{"rent":1200}}\nSource: ' +
                            copy
                        : "",
                    ),
                  },
                },
              ]
            : [],
        });
      if (opts.method === "PATCH") {
        assert.ok(url.endsWith(page));
        patches.push(JSON.parse(opts.body).properties);
        return Response.json(JSON.parse(opts.body));
      }
      if (url.includes("/pages/"))
        return Response.json({ ...row, parent: { data_source_id: "homes" } });
      if (url.endsWith("/getChatMemberCount"))
        return Response.json({ ok: true, result: 2 });
      if (url.endsWith("/getChat"))
        return Response.json({ ok: true, result: { type: "group", id: -4 } });
      if (url.endsWith("/sendMessage")) {
        sends.push(opts.body);
        return Response.json({
          ok: true,
          result: { message_id: sends.length },
        });
      }
      if (url.endsWith("/answerCallbackQuery"))
        return Response.json({ ok: true });
      throw Error("Unexpected request");
    },
  );
  const before = structuredClone(row);
  expect(await enqueue(e, [{ page, listing }], "batch")).toBe(1);
  await reconcile(e);
  expect(await enqueue(e, [{ page, listing }], "again")).toBe(0);
  await scan(e);
  expect(sends).toHaveLength(0);
  done = true;
  await Promise.all([reconcile(e), reconcile(e)]);
  expect(submitted).toBe(1);
  expect(sends).toHaveLength(1);
  expect(sends[0]).toContain("r:batch:0");
  expect((await results(e, "batch", 0)).text).not.toContain("RS2");
  const homes = [...inventory.values()];
  const ranked = await rankedInventory(e, homes, defaultPolicy, Date.now());
  const picks = shortlist(ranked);
  expect(picks[0]).toMatchObject({
    id: listing,
    pursue: true,
    action: "verify",
    office: 20,
    beach: 15,
    partial: true,
    available: false,
  });
  const unreviewed = rank(
    [row],
    defaultPolicy,
    Date.now(),
    e.RATING_PROPERTY,
  )[0];
  expect(picks[0].score).toBeGreaterThan(unreviewed.score);
  expect(picks[0].gaps).not.toContain("office");
  expect(picks[0].gaps).not.toContain("beach");
  const card = rankingText(picks, "recommend", 0, "en");
  expect(card).toContain("≈ 15–20 min");
  expect(card).toContain("≈ 10–15 min");
  expect(card).toContain("Worth pursuing");
  expect(card).toContain("Check availability and total monthly cost");
  expect(card).not.toContain("RS2:");
  expect(card.split("🔎 Confirm").at(-1)).not.toMatch(
    /office trip|beach trip/i,
  );
  await scan(e);
  expect(row).toEqual(before);
  expect(sends).toHaveLength(1);
  expect(await DB.prepare("SELECT COUNT(*) AS n FROM alerts").first("n")).toBe(
    0,
  );
  expect(patches).toEqual([]);
  Object.assign(row.properties, {
    Score: { number: 90 },
    "Office car": { number: 19 },
    "Beach car": { number: 13 },
  });
  const confirmed = await rankedInventory(e, homes, defaultPolicy, Date.now());
  const confirmedHome = confirmed.find((x) => x.id === listing);
  expect(confirmedHome).toMatchObject({
    office: 19,
    beach: 13,
  });
  expect(confirmedHome?.estimates).toEqual({});
  await scan(e);
  const receipts = async () =>
    (await DB.prepare("SELECT * FROM alerts").all()).results;
  const delivered = await receipts();
  expect(delivered).toHaveLength(1);
  const snapshot = structuredClone(row);
  const baseline = parkingScenario(
    confirmedHome!,
    defaultPolicy.budget,
    Date.now(),
  );
  const scenario = parkingScenario(
    confirmedHome!,
    defaultPolicy.budget,
    Date.now(),
    {
      source: "https://example.test/garage/14",
      observed: new Date(current).toISOString(),
      monthly: 100,
      tax: "included",
      available: true,
      vehicleFits: true,
      access: "full",
      overnightRequired: true,
    },
  );
  expect(scenario).toMatchObject({ separate: { quotedTotal: 100 } });
  expect(
    parkingScenario(confirmedHome!, defaultPolicy.budget, Date.now()),
  ).toEqual(baseline);
  await scan(e);
  expect(row).toEqual(snapshot);
  expect(await receipts()).toEqual(delivered);
  expect(sends).toHaveLength(2);
  expect(sends[1]).toContain(page + ":4");
  expect(sends[1]).toContain(link);
  expect(sends.join("")).not.toContain("RS2:");
  for (const message_id of [1, 2]) {
    const response = await worker.fetch(
      new Request("https://example.test/telegram", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": e.HOOK },
        body: JSON.stringify({
          update_id: message_id,
          callback_query: {
            id: "example",
            data: page + ":4",
            message: { message_id, chat: { id: -4 } },
            from: { id: 10 },
          },
        }),
      }),
      e,
    );
    expect(response.status).toBe(200);
    expect(patches).toHaveLength(message_id - 1);
  }
  expect(patches).toEqual([{ "My rating": { number: 4 } }]);
  row.properties.Rent.number = 1210;
  digest();
  await scan(e);
  expect(sends).toHaveLength(2);
  expect(
    await DB.prepare("SELECT page,listing,state FROM alerts")
      .all()
      .then((r) => r.results),
  ).toEqual([{ page, listing, state: "sent" }]);
});
