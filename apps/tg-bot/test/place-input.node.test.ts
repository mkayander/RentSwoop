import type { Geocoder, GeoMatch } from "../scripts/geocoder.ts";
import { test, expect } from "vitest";
import type { Apartment } from "@rentswoop/housing";
import { placeInput, placeInputs } from "../scripts/place-input.ts";
const url = "https://www.idealista.com/inmueble/123/";
function home(
  title: string,
  notes = "",
  link = url,
  listing = "idealista:123",
): Apartment {
  return {
    id: "a".repeat(32),
    url: "https://example.test",
    properties: {
      URL: { url: link },
      "Listing ID": { rich_text: [{ plain_text: listing }] },
      Apartment: { title: [{ plain_text: title }] },
      Notes: { rich_text: [{ plain_text: notes }] },
    },
  };
}
test("a structured portal display yields only explicit candidate inputs in the declared municipality", () => {
  expect(placeInputs(home("Carrer de Prova, 12 · El Clot, Barcelona"))).toEqual(
    [
      {
        kind: "address",
        street: "Carrer de Prova",
        number: "12",
        source: "provider_display",
        city: "Barcelona",
      },
      {
        kind: "area",
        name: "El Clot",
        precision: "neighborhood",
        city: "Barcelona",
        source: "provider_display",
      },
    ],
  );
  expect(placeInput(home("Prova 15 · Badalona"))).toMatchObject({
    kind: "address",
    number: "15",
    city: "Badalona",
  });
  expect(
    placeInput(home("Calle de Mallorca · Eixample, Barcelona")),
  ).toMatchObject({ kind: "street", city: "Barcelona" });
  expect(
    placeInput(home("Carrer Major · Centre, Sant Adrià de Besòs · 85 m²")),
  ).toMatchObject({ kind: "street", city: "Sant Adrià de Besòs" });
  expect(placeInput(home("Poblenou · Barcelona"))).toMatchObject({
    kind: "area",
    name: "Poblenou",
  });
});
test("structured notes and exact incoming portal card identity support private extraction", () => {
  const supplied = {
    listing: "idealista:123",
    url,
    street: "Example",
    number: 18,
    city: "Barcelona",
  };
  expect(placeInput(home("Example"), supplied)).toMatchObject({
    kind: "address",
    number: "18",
    source: "supplied",
  });
  expect(
    placeInput(home("Example"), {
      listing: supplied.listing,
      url,
      location: "Carrer Exemple, 13, Barcelona",
    }),
  ).toMatchObject({ kind: "address", number: "13" });
  expect(
    placeInput(home("Example", "Address: Carrer Exemple, 12, 08001 Barcelona")),
  ).toMatchObject({ kind: "address", source: "notes" });
  expect(
    placeInput(home("Example", "Barrio: Poblenou, Barcelona")),
  ).toMatchObject({ kind: "area", name: "Poblenou" });
  for (const input of [
    { ...supplied, url: url + "?private" },
    { ...supplied, listing: "idealista:124" },
    { ...supplied, city: "" },
    { ...supplied, number: -1 },
    { ...supplied, location: "Barcelona" },
  ])
    expect(placeInputs(home("Example"), input)).toEqual([]);
});
test("no marketing phrases, guessed cities, conflicting claims or amenity slugs", () => {
  for (const title of [
    "Lovely flat 24 · Barcelona",
    "Piso en Calle Prova 8 · Barcelona",
    "Carrer Major 9",
    "Carrer Major 9 · Barcelona, Badalona",
    "Barcelona · 85 m²",
    "Carrer Major 1-3 · Barcelona",
    "Carrer Major 8 · Unknown City",
    "Carrer Major 8 · Barcelona / España",
  ])
    expect(placeInputs(home(title))).toEqual([]);
  expect(
    placeInputs(
      home("Carrer Major 9 · Barcelona", "Address: Carrer Major, 6, Barcelona"),
    ),
  ).toEqual([]);
  expect(
    placeInputs(home("Prova 10 · Barcelona", "Address: Prova, 10, Badalona")),
  ).toEqual([]);
  expect(placeInputs(home("Prova 10 · Barcelona", "Address conflict"))).toEqual(
    [],
  );
  expect(
    placeInputs(home("Prova 10 · Barcelona", "", url, "idealista:321")),
  ).toEqual([]);
  expect(
    placeInputs(
      home(
        "Barcelona",
        "",
        "https://www.fotocasa.es/es/alquiler/vivienda/barcelona-capital/poblenou/222/d",
        "fotocasa:222",
      ),
    ),
  ).toEqual([]);
});

function index(towns = ["Barcelona", "Badalona"]): Geocoder {
  const hit = (
    name: string,
    precision: GeoMatch["precision"],
    longitude = 2.2,
  ) => ({
    precision,
    name,
    longitude,
    latitude: 41.39,
    radius: 420,
    source: "synthetic",
    observed: "2026-03-08",
  });
  return {
    municipalities: towns,
    exact: () => null,
    street: (s, c) =>
      s === "Carrer Demo" && c && towns.includes(c) ? hit(s, "street") : null,
    area: (s, p, c) => {
      if (p === "municipality") return null;
      if (s === "Remote") return hit(s, "area", 2.5);
      if (
        s === "Prova" ||
        s === "El Clot" ||
        s === "Port" ||
        s === "Centre" ||
        s === "El Camp d’en Grassot i Gràcia Nova"
      )
        return hit(s, "area");
      if (s === "Example" && c === "Badalona") return hit(s, "area");
      return null;
    },
  };
}
test("a full indexed locality can lead an imported card or use a verified city URL slot", () => {
  const g = index();
  const match = (s: string) => placeInputs(home(s), undefined, g);
  expect(match("Example · Badalona · 84 m²")[0]).toMatchObject({
    kind: "area",
    name: "Example",
    city: "Badalona",
  });
  expect(match("Gràcia Nova · Barcelona")[0]).toMatchObject({
    kind: "area",
    name: "El Camp d’en Grassot i Gràcia Nova",
  });
  expect(match("Carrer Demo 3 · L'Hospitalet")[0]).toMatchObject({
    kind: "address",
    city: "L’Hospitalet de Llobregat",
  });
  expect(match("Carrer Demo 5 · Sant Boi")[0]).toMatchObject({
    kind: "address",
    city: "Sant Boi de Llobregat",
  });
  expect(match("Port · Badalona")[0]).toMatchObject({
    kind: "area",
    city: "Badalona",
  });
  const url =
    "https://www.fotocasa.es/es/alquiler/vivienda/barcelona-capital/poblenou/222/d";
  const fromCard = (title: string) =>
    placeInputs(home(title, "", url, "fotocasa:222"), undefined, g);
  expect(fromCard("El Clot · 84 m²")[0]).toMatchObject({
    kind: "area",
    city: "Barcelona",
    name: "El Clot",
  });
  expect(fromCard("Example · Badalona")).toEqual([]);
  expect(fromCard("Barcelona · 84 m²")).toEqual([]);
  expect(fromCard("Carrer Demo 3 · Outsideville")).toEqual([]);
  expect(fromCard("Bright apartment near El Clot · 84 m²")).toEqual([]);
  expect(
    placeInputs(home("Example · Badalona", "Address conflict"), undefined, g),
  ).toEqual([]);
  expect(
    placeInputs(
      home("Example · Badalona", "", url, "fotocasa:333"),
      undefined,
      g,
    ),
  ).toEqual([]);
});
test("an omitted municipality needs one overlapping street and area pair and never supplies a door", () => {
  const match = (s: string) => placeInputs(home(s), undefined, index());
  expect(match("Carrer Demo 17 · Example")).toEqual([
    {
      kind: "street",
      city: "Badalona",
      street: "Carrer Demo",
      source: "provider_display",
    },
  ]);
  for (const s of [
    "Carrer Demo 17 · Prova",
    "Carrer Demo 17 · Remote",
    "Carrer Demo · Centre",
    "Carrer Demo · Unknown",
    "Example · Prova",
    "Carrer Demo 17 · Example · Unlisted city",
    "Carrer Demo 17 · Badalona, Barcelona",
  ])
    expect(match(s)).toEqual([]);
});
