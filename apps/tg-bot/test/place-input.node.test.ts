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
