import { test, expect } from "vitest";
import { buildGeocoder } from "../scripts/geocoder.ts";
const csv = (rows: (string | number)[][]) =>
  ["header", ...rows.map((row) => '"' + row.join('","') + '"')].join("\n");
function fixture() {
  return {
    streets: csv([
      [1, "", "", "", "Carrer de Prova"],
      [2, "", "", "", "Passeig de Prova"],
      [3, "", "", "", "Carrer d'Exemple"],
    ]),
    areas: csv([
      [1, "Centre", 5, "el Jardí"],
      [1, "Centre", 6, "Centre"],
    ]),
    addresses: csv([
      [1, "0007", " ", "1", 1, 5, "", "", 13, "", "", "", "", 2.18, 41.39],
      [1, "0007", "A", "1", 1, 5, "", "", 13, "", "", "", "", 2.1801, 41.39],
      [1, "0009", " ", "1", 1, 5, "", "", 13, "", "", "", "", 2.19, 41.39],
      [2, "0010", " ", "2", 1, 5, "", "", 13, "", "", "", "", 2.18, 41.38],
      [3, "0045", " ", "1", 1, 6, "", "", 13, "", "", "", "", 2.17, 41.38],
    ]),
    metro: [
      {
        osm: "2026-01-02T00:00:00Z",
        zones: [["Vilaciutat", "el Parc", 2.21, 41.46, 2.22, 41.47]],
      },
      ["Vilaciutat", "", "", 2.18, 41.39],
      ["Vilaciutat", "", "", 2.26, 41.5],
      ["Vilaciutat", "Carrer de Prova", "7", 2.22, 41.46],
      ["Vilaciutat", "Carrer de Fuita", "3", 2.22, 41.46],
      ["Vilaciutat", "Carrer de Fuita", "3", 2.23, 41.47],
    ]
      .map((row) => JSON.stringify(row))
      .join("\n"),
  };
}
test("structured Barcelona address, explicit suffix and validated postal code", () => {
  const g = buildGeocoder(fixture());
  expect(g.exact("C/ Prova, 7A, 08013 Barcelona, España")).toMatchObject({
    name: "Carrer de Prova 7A",
    latitude: 41.39,
    longitude: 2.1801,
    radius: 0,
    precision: "building",
  });
  expect(g.exact("Calle de Prova", "7")).toMatchObject({ longitude: 2.18 });
  expect(g.exact("Exemple 45")?.source).toContain("Ajuntament");
  expect(g.exact("Carrer Prova, 7, 08014 Barcelona")).toBeNull();
  for (const input of [
    "Carrer Prova 7, Otra",
    "Carrer Prova 7-9",
    "Prova 7",
    "Carrer Prova 8",
    "Prova",
    "Carrer Prova 7B",
    "Prova 7 3º",
  ])
    expect(g.exact(input)).toBeNull();
});
test("no cross-city fallback, ambiguous doors, or ambiguous neighborhoods", () => {
  const g = buildGeocoder(fixture());
  expect(g.exact("Carrer Prova", "7", "Vilaciutat")).toMatchObject({
    longitude: 2.22,
  });
  expect(g.exact("Carrer Prova", "9", "Vilaciutat")).toBeNull();
  expect(g.exact("Carrer Fuita", "3", "Vilaciutat")).toBeNull();
  expect(g.area("Centre")).toBeNull();
  expect(g.area("Centre", "district")?.radius).toBeGreaterThan(500);
  expect(g.area("Jardi", "neighborhood")?.name).toBe("el Jardí");
  expect(g.street("Carrer Prova")?.precision).toBe("street");
  expect(g.street("Prova")).toBeNull();
  expect(g.area("Parc", "neighborhood", "Vilaciutat")?.source).toContain(
    "OpenStreetMap",
  );
  expect(g.area("Vilaciutat", "municipality")?.precision).toBe("area");
  expect(g.area("Port", "neighborhood", "Badalona")).toMatchObject({
    precision: "area",
    radius: 1200,
  });
  expect(g.area("Port", "neighborhood", "Vilaciutat")).toBeNull();
});
test("reject malformed metro data and impossible coordinates", () => {
  for (const metro of [
    '{"osm":"bad"}',
    fixture().metro + '\n["City","Street","4",41,2]',
    fixture().metro + "\n[]",
  ]) {
    expect(() => buildGeocoder({ ...fixture(), metro })).toThrow(/Invalid/);
  }
});

test("CartoCiudad adds unique scoped doors without overriding ambiguous or known matches", () => {
  const points = [
    ["Vilaciutat", "CALLE PROVA", "7", 2.3, 41.5, "08001"],
    ["Vilaciutat", "CALLE PROVA", "8", 2.3, 41.5, "08001"],
    ["Vilaciutat", "CALLE FUITA", "3", 2.3, 41.5, "08001"],
    ["Vilaciutat", "CALLE NOU", "9", 2.32, 41.51, "08001"],
    ["Vilaciutat", "CALLE NOU", "9", 2.34, 41.52, "08001"],
    ["Barcelona", "CALLE PROVA", "7", 2.3, 41.5, "08001"],
    ["Barcelona", "AVENIDA EXEMPLE", "46", 2.31, 41.51, "08001"],
  ];
  const cnig = points.map((p) => JSON.stringify(p)).join("\n");
  const g = buildGeocoder({ ...fixture(), cnig });
  expect(g.exact("Carrer Prova", "7", "Vilaciutat")?.longitude).toBe(2.22);
  expect(g.exact("Carrer Prova", "8", "Vilaciutat")).toMatchObject({
    longitude: 2.3,
    latitude: 41.5,
    radius: 0,
    source: expect.stringContaining("CartoCiudad"),
  });
  expect(g.exact("Carrer Prova", "8", "Barcelona")).toBeNull();
  expect(g.exact("Carrer Fuita", "3", "Vilaciutat")).toBeNull();
  expect(g.exact("Carrer Nou", "9", "Vilaciutat")).toBeNull();
  expect(g.street("Carrer Nou", "Vilaciutat")?.precision).toBe("street");
  expect(g.exact("Prova", "7", "Barcelona")).toBeNull();
  expect(g.exact("Exemple", "46", "Barcelona")).toBeNull();
  expect(g.exact("Avinguda Exemple", "46", "Barcelona")?.longitude).toBe(2.31);
  expect(() => buildGeocoder({ ...fixture(), cnig: "[]" })).toThrow(
    /Invalid CartoCiudad/,
  );
});
