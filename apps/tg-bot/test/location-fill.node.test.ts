import { afterEach, test, expect, vi } from "vitest";
import { fillLocations } from "../scripts/location-fill.ts";
import type { Apartment } from "@rentswoop/housing";
import { listingOrigin } from "@rentswoop/housing/location";

afterEach(() => vi.unstubAllGlobals());
const source = { NOTION: "private-token", NOTION_SOURCE: "inventory" };
const now = Date.parse("2026-04-04T00:00:00.000Z");
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const key = "Location evidence";
const uuid = "aaaaaaa1-bbbb-cccc-dddd-eeeeeeeeeeee";
function home(i = 1): Apartment & { parent: { data_source_id: string } } {
  const id = uuid.replace("1", i.toString(16));
  return {
    id: i.toString(16).repeat(32),
    url: "https://example.test",
    parent: { data_source_id: source.NOTION_SOURCE },
    properties: {
      Apartment: { title: [{ plain_text: "Poblenou" }] },
      "Listing ID": rich("habitaclia:" + id),
      URL: {
        url:
          "https://habitaclia.com/alquiler/piso/carrer-exemple/sant-marti/barcelona-capital/" +
          id +
          "/d",
      },
      Notes: rich("private-notes"),
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Pending" } },
      "First seen": { date: { start: "2026-04-01" } },
      "Housing facts": { rich_text: [] },
      [key]: { rich_text: [] },
    },
  };
}

test("plan never reads external listings or emits private content and fills only empty matching locations", async () => {
  const row = home();
  const writes: unknown[] = [];
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url.includes("/query"))
      return Response.json({ results: [row], has_more: false });
    if (init.method === "PATCH") {
      const data = JSON.parse(init.body as string);
      writes.push(Object.keys(data.properties));
      row.properties[key] = rich(
        data.properties[key].rich_text[0].text.content,
      );
    }
    return Response.json(row);
  });
  const report = await fillLocations(source, now);
  expect(report).toMatchObject({
    mode: "dry_run",
    eligible: 1,
    verified: 0,
    counts: { habitaclia_district: 1 },
  });
  expect(JSON.stringify(report)).not.toMatch(/private|martí|aaaaaaa1|carrer/i);
  expect(calls).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(await fillLocations(source, now, true)).toMatchObject({
    eligible: 1,
    verified: 1,
    changed: 0,
  });
  expect(listingOrigin(row, now)).toMatchObject({
    precision: "district",
    reason: "approximate",
    name: "Sant Martí",
    observed: "2026-04-01T00:00:00.000Z",
  });
  expect(await fillLocations(source, now, true)).toMatchObject({
    eligible: 0,
    verified: 0,
  });
  expect(writes).toEqual([[key]]);
  expect(
    calls.every((url) => url.startsWith("https://api.notion.com/v1/")),
  ).toBe(true);
});
test("rejects title inference, amenity slugs, conflicts, duplicates, existing and stale evidence", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => home(i + 1));
  rows[0].properties.URL.url =
    "https://habitaclia.com/alquiler/piso/barcelona-capital/" + uuid + "/d";
  const p = rows[1].properties;
  p.URL.url =
    "https://www.fotocasa.es/es/alquiler/vivienda/barcelona-capital/poblenou/222/d";
  p["Listing ID"] = rich("fotocasa:222");
  rows[2].properties["First seen"].date = { start: "2025-01-01" };
  rows[3].properties[key] = rich("manual");
  rows[4].properties.Notes = rich("district: Gràcia");
  rows[5].properties.Check = { select: { name: "Blocked" } };
  rows[6].properties["Listing ID"] = rows[7].properties["Listing ID"];
  rows[8].properties["Housing facts"] = rich("operator");
  rows[9].properties.URL.url = rows[0].properties.URL.url;
  vi.stubGlobal("fetch", async () =>
    Response.json({ results: rows, has_more: false }),
  );
  expect((await fillLocations(source, now)).counts).toEqual({
    unsupported: 2,
    stale: 1,
    existing_or_missing_property: 2,
    conflict_or_unsupported_label: 1,
    inactive_or_held: 1,
    duplicate: 2,
    identity: 1,
  });
  p.Notes = rich("Barrio: Poblenou, Barcelona");
  expect((await fillLocations(source, now)).counts.explicit_neighborhood).toBe(
    1,
  );
});
test("a concurrent edit prevents the patch and failed readback prevents success", async () => {
  const row = home();
  let edited = true;
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/query"))
      return Response.json({ results: [row], has_more: false });
    if (init.method === "PATCH") writes.push(url);
    return Response.json(
      edited
        ? { ...row, properties: { ...row.properties, [key]: rich("manual") } }
        : row,
    );
  });
  expect(await fillLocations(source, now, true)).toMatchObject({
    changed: 1,
    verified: 0,
  });
  expect(writes).toHaveLength(0);
  edited = false;
  await expect(fillLocations(source, now, true)).rejects.toThrow(
    "Unconfirmed evidence",
  );
  expect(writes).toHaveLength(1);
});
