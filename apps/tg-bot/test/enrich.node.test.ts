import { afterEach, test, expect, vi } from "vitest";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import {
  enrichedExtras,
  rental,
  rentalColumn as column,
  day,
} from "@rentswoop/housing/enrichment";
import { rank, rankingText } from "@rentswoop/housing/ranking";
import { beaches, gyms, kmBetween } from "@rentswoop/housing/sites";
import { parseAtlas, projectAtlas } from "@rentswoop/housing/atlas";
import { apartments } from "../src/scan-query.ts";
import {
  officeDestination,
  publish,
  resolvePlace,
  update,
} from "../scripts/enrich.ts";
import { fixtures } from "../scripts/atlas.ts";

const now = Date.parse("2026-03-08T12:00Z");
const key = Buffer.alloc(32, 7);
const place = {
  precision: "building" as const,
  latitude: 41.39,
  longitude: 2.16,
  name: "Prova 12",
  source: "Municipal",
  input: "provider_display",
  radius: 0,
};
const rides = {
  office: {
    low: 12,
    high: 22,
    path: [
      [2.16, 41.39],
      [2.165, 41.394],
    ] as [number, number][],
  },
};
const e = { NOTION: "test", NOTION_SOURCE: "homes" };
function home(): Apartment {
  const row = fixtures(now)[2];
  Object.assign(row.properties, {
    URL: { url: "https://www.idealista.com/inmueble/123/" },
    "Listing ID": { rich_text: [{ plain_text: "idealista:123" }] },
    Apartment: {
      title: [{ plain_text: "Carrer de Prova, 12 · El Clot, Barcelona" }],
    },
    [column]: { rich_text: [] },
    Parking: { number: null },
    "Office transit": { number: null },
  });
  return row;
}
function put(row: Apartment, raw: string) {
  row.properties[column] = { rich_text: [{ plain_text: raw }] };
}
afterEach(() => vi.unstubAllGlobals());
test("address precision, model horizon, private route and portable projection", () => {
  const row = home();
  const g = {
    exact: () => ({ ...place, observed: "today" }),
    street: () => null,
    area: () => null,
  };
  expect(resolvePlace(row, g, now)).toEqual(place);
  put(row, update(row, now, place, rides, key)!);
  expect(update(row, now + day, place, rides, key)).toBeUndefined();
  expect(update(row, now + 6 * day, place, rides, key)).toBeTruthy();
  expect(
    update(row, now + 6 * day, place, rides, Buffer.alloc(32)),
  ).toBeUndefined();
  expect(enrichedExtras(row, now, null)?.routes?.work).toEqual(
    rides.office.path,
  );
  const ranked = rank([row], defaultPolicy, now);
  expect(ranked[0].estimates.office).toEqual([12, 22]);
  const snapshot = projectAtlas(ranked, now, true, () => "a".repeat(32));
  expect(snapshot.homes[0]).toMatchObject({
    precision: "building",
    trips: { work: { kind: "estimate", at: new Date(now).toISOString() } },
  });
  expect(JSON.stringify(snapshot)).not.toMatch(/2\.165|Prova|idealista/);
  row.properties["Office car"] = { number: 31 };
  expect(rank([row], defaultPolicy, now)[0].office).toBe(31);
  expect(rental(row, now + 8 * day)).toBeUndefined();
  row.properties.Rent.number = 9000;
  expect(rental(row, now)).toBeUndefined();
});
test("manual location, stale bindings, untrusted replacements and malformed paths fail closed", () => {
  const row = home();
  const street = { ...place, precision: "street" as const, radius: 420 };
  const raw = update(row, now, street, rides, key)!;
  put(row, raw);
  expect(enrichedExtras(row, now, null)?.center?.radius).toBe(420);
  expect(
    projectAtlas(rank([row], defaultPolicy, now), now, true, () =>
      "a".repeat(32),
    ).homes[0],
  ).toMatchObject({ precision: "area", lat: null, lon: null });
  put(row, raw.replace("2.165", "101"));
  expect(rental(row, now)).toBeUndefined();
  expect(update(row, now, place, rides, key)).toBeUndefined();
  put(row, raw);
  row.properties.Notes = { rich_text: [{ plain_text: "address conflict" }] };
  expect(rental(row, now)).toBeUndefined();
  row.properties["Location evidence"] = {
    rich_text: [{ plain_text: "pending" }],
  };
  expect(
    resolvePlace(
      row,
      { exact: () => null, street: () => null, area: () => null },
      now,
    ),
  ).toBeUndefined();
});
test("write guard verifies identity and blank costs, re-reads patches and leaves changed rows alone", async () => {
  const row = home(),
    fresh = { ...structuredClone(row), parent: { data_source_id: "homes" } };
  const change = {
    row,
    text: update(row, now, place, rides, key),
    costs: { Parking: 0 },
  };
  let fields: string[] = [];
  const mock = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
    (_url: string, options: RequestInit) => {
      if (options.method === "PATCH") {
        const p = JSON.parse(options.body as string).properties;
        fields = Object.keys(p).sort();
        put(fresh, p[column].rich_text[0].text.content);
        fresh.properties.Parking.number = p.Parking.number;
      }
      return Promise.resolve(Response.json(fresh));
    },
  );
  vi.stubGlobal("fetch", mock);
  expect(await publish(e, change, 0)).toBe(true);
  expect(fields).toEqual(["Parking", column]);
  expect(await publish(e, change, 0)).toBe(false);
  fresh.parent.data_source_id = "other";
  await expect(publish(e, change, 0)).rejects.toThrow("identity");
  expect(
    mock.mock.calls.filter(([, opt]) => opt.method === "PATCH"),
  ).toHaveLength(1);
});
test("old sources fall back only on initial schema rejection", async () => {
  const mock = vi.fn<(url: string) => Promise<Response>>((url: string) =>
    Promise.resolve(
      url.includes("Rental%20evidence")
        ? new Response(null, { status: 400 })
        : Response.json({ results: [home()], has_more: false }),
    ),
  );
  vi.stubGlobal("fetch", mock);
  expect(await apartments(e, false, true)).toHaveLength(1);
  expect(mock).toHaveBeenCalledTimes(2);
});
test("the selected beach name follows the modeled journey, with stored measurements taking priority", () => {
  const row = home();
  const site = {
    name: "Platja de Prova",
    km: 2.4,
    source: "Annual assessment",
  };
  row.properties["Beach transit"] = { number: null };
  const raw = update(row, now, place, { beach: rides.office }, key, site)!;
  put(row, raw);
  expect(enrichedExtras(row, now, null)).toMatchObject({
    beachName: site.name,
    beachKm: site.km,
    routes: { beach: rides.office.path },
  });
  expect(rank([row], defaultPolicy, now)[0]).toMatchObject({
    beachName: site.name,
    beach: 22,
  });
  row.properties["Beach car"] = { number: 15 };
  const ranked = rank([row], defaultPolicy, now)[0];
  expect(ranked.beachName).toBeUndefined();
  expect(ranked.beach).toBe(15);
  put(row, raw.replace("Platja de Prova", "<bad>"));
  expect(rental(row, now)).toBeUndefined();
});
test("an exact match outside the declared area does not override location uncertainty", () => {
  const g = {
    exact: () => ({ ...place, observed: "today" }),
    street: () => null,
    area: (_name: string, kind?: string) =>
      kind === "neighborhood"
        ? {
            ...place,
            name: "El Clot",
            precision: "area" as const,
            longitude: 2.48,
            radius: 600,
            observed: "today",
          }
        : null,
  };
  expect(resolvePlace(home(), g, now)).toBeUndefined();
});

test("site references bind private driving times to the chosen public points and keep office coordinates local", () => {
  const row = home();
  row.properties["Beach transit"] = { number: null };
  const nearest = (sites: typeof beaches) =>
    sites.toSorted((a, b) => kmBetween(place, a) - kmBetween(place, b))[0];
  const beach = nearest(beaches),
    gym = nearest(gyms);
  const ref = (site: typeof beach) => ({
    id: site.id,
    km: kmBetween(place, site),
  });
  const office = officeDestination(
    key,
    { longitude: 2.182345, latitude: 41.399876 },
    "HQ",
  );
  const routes = {
    ...rides,
    beach: rides.office,
    gym: { ...rides.office, low: 3, high: 8 },
  };
  const raw = update(
    row,
    now,
    place,
    routes,
    key,
    ref(beach),
    ref(gym),
    office,
  )!;
  expect(raw).not.toContain(gym.name);
  expect(raw).not.toContain(beach.name);
  expect(raw).not.toContain("2.182345");
  put(row, raw);
  expect(
    update(row, now + 1, place, routes, key, ref(beach), ref(gym), office),
  ).toBeUndefined();
  expect(
    update(
      row,
      now + 1,
      place,
      routes,
      key,
      ref(beach),
      ref(gym),
      officeDestination(
        key,
        { longitude: 2.182349, latitude: 41.399876 },
        "HQ",
      ),
    ),
  ).toBeTruthy();
  const ranked = rank([row], defaultPolicy, now);
  expect(rankingText(ranked, "why", 0, "en")).toContain(gym.name);
  const project = () =>
    projectAtlas(rank([row], defaultPolicy, now), now, true, () =>
      "c".repeat(32),
    );
  const snap = project();
  expect(snap.homes[0].trips).toMatchObject({
    work: { place: { name: "HQ" } },
    beach: { place: { id: beach.id, name: beach.name } },
    gym: {
      place: { id: gym.id, name: gym.name },
      low: 3,
      high: 8,
      kind: "estimate",
    },
  });
  expect(JSON.stringify(snap)).not.toContain(office.ref);
  expect(enrichedExtras(row, now, null)?.routes?.gym).toEqual(routes.gym.path);
  expect(parseAtlas(snap, now + 8 * day).homes[0].trips.gym).toBeNull();
  const bad = structuredClone(snap);
  Object.assign(bad.homes[0].trips.work!.place!, { longitude: 2.16 });
  expect(() => parseAtlas(bad, now)).toThrow("Invalid Atlas snapshot");
  row.properties["Office car"] = { number: 14 };
  row.properties["Beach car"] = { number: 8 };
  expect(project().homes[0].trips.beach?.place).toBeUndefined();
  expect(project().homes[0].trips.work?.place).toBeUndefined();
  expect(
    enrichedExtras(row, now, null, project().homes[0].trips)?.routes,
  ).toEqual({ work: undefined, beach: undefined, gym: routes.gym.path });
  for (const wrong of [
    { id: beach.id, km: 0 },
    { ...ref(gym), km: 99 },
    undefined,
  ]) {
    put(row, JSON.stringify({ ...JSON.parse(raw), gym: wrong }));
    expect(rental(row, now)).toBeUndefined();
  }
});
test("site IDs are unique, public locations are local and an unsnapped gym does not invent a time", () => {
  const ids = new Set();
  for (const [kind, list] of [
    ["beach", beaches],
    ["gym", gyms],
  ] as const)
    for (const point of list) {
      expect(point.id).toMatch(new RegExp("^" + kind + "-[0-9]{3}$"));
      expect(ids.has(point.id)).toBe(false);
      ids.add(point.id);
      expect(point.latitude).toBeGreaterThan(41.15);
      expect(point.latitude).toBeLessThan(41.78);
      expect(point.longitude).toBeGreaterThan(1.65);
      expect(point.longitude).toBeLessThan(2.65);
    }
  const row = home(),
    club = gyms[0],
    origin = { ...place, latitude: club.latitude, longitude: club.longitude };
  put(
    row,
    update(row, now, origin, {}, key, undefined, { id: club.id, km: 0 })!,
  );
  expect(enrichedExtras(row, now, null)).toMatchObject({
    gymName: club.name,
    gymKm: 0,
  });
  expect(
    projectAtlas(rank([row], defaultPolicy, now), now, true, () =>
      "c".repeat(32),
    ).homes[0].trips.gym,
  ).toBeNull();
});
