import { expect, test } from "vitest";
import { screenRentals, type RentalCard } from "../src/rental-risk.ts";

const card = (i: number, patch: Partial<RentalCard> = {}): RentalCard => ({
  listing: "idealista:" + i,
  address: "Carrer de Lluna " + i + ", Example",
  rent: 1450,
  areaM2: 75,
  beds: 3,
  ...patch,
});
const text =
  "Luminoso piso con grandes ventanales y vistas al parque, dos balcones privados y armarios empotrados.";

test.each([
  "Se solicita un Bizum de 10 € para concertar la visita.",
  "Para reservar su visita, abonar una señal.",
  "Cal pagar 20 euros abans de la visita.",
  "Per confirmar la visita cal fer una transferència.",
  "Send a deposit before viewing.",
  "Pay a fee to book a viewing.",
  "La visita cuesta 15 euros.",
  "A viewing costs 10 euros.",
  "A viewing requires payment.",
])("hold explicit viewing payment demands: %s", (description) => {
  expect(screenRentals([card(1, { description, address: undefined })])).toEqual(
    [{ listing: "idealista:1", hold: true, reasons: ["viewing_payment"] }],
  );
});
test.each([
  "No se solicita ningún pago antes de la visita.",
  "Never pay before viewing.",
  "La visita es gratuita. Pago al firmar.",
  "No cal pagar per reservar la visita.",
  "Payment after viewing. Deposit required on signing.",
  "Depósito de garantía al firmar, llamar para visitar.",
  "Deposit required at lease signing, contact us for a viewing.",
  "Deposit required to rent. Contact agent to book a viewing.",
  "Se pide fianza y garantía al firmar, contactar para visitar.",
  "Alquiler con pago mensual. Para visitas llamar al agente.",
])("ordinary terms and warnings do not trigger holds: %s", (description) => {
  expect(screenRentals([card(1, { description })])[0].hold).toBe(false);
});

test("reused text across three different buildings with the same terms is a review signal", () => {
  const cards = [
    card(1, { description: text }),
    card(2, { description: text.toUpperCase().replace("PISO", "PÍSO") }),
    card(3, { description: text.replace(" ", "\n") }),
    card(4, { description: text, rent: 1400 }),
  ];
  expect(screenRentals(cards).map((r) => r.reasons)).toEqual([
    ["repeated_description"],
    ["repeated_description"],
    ["repeated_description"],
    [],
  ]);
  expect(JSON.stringify(screenRentals(cards))).not.toMatch(
    /Lluna|balcones|Example/,
  );
});

test("a repeated description alone, common operator templates and imprecise addresses do not suffice", () => {
  for (const patch of [
    { description: "Piso en alquiler" },
    { description: text + " HousingAnywhere" },
    { description: text, areaM2: undefined },
    { description: text, address: "Barcelona" },
  ])
    expect(
      screenRentals([1, 2, 3].map((i) => card(i, patch))).some((r) => r.hold),
    ).toBe(false);
});

test("inexpensive identical layouts require four numbered buildings even when cards recur", () => {
  const cards = [1, 2, 3, 4].map((i) => card(i, { rent: 540, areaM2: 45 }));
  const repeat = card(1, {
    rent: 540,
    areaM2: 45,
    address: "Carrer de Lluna 99",
  });
  const other = card(7, {
    rent: 540,
    areaM2: 45,
    address: "Calle de la Llúna, 1, 2º A",
  });
  const first = [...cards.slice(0, 3), other];
  for (const set of [
    [repeat, ...cards],
    [...cards, repeat],
  ]) {
    expect(screenRentals(set).some((r) => r.hold)).toBe(false);
  }
  expect(screenRentals(first).map((r) => r.hold)).toEqual([
    false,
    false,
    false,
    false,
  ]);
  expect(
    screenRentals([...first, cards[3]]).every(
      (r) => r.reasons[0] === "repeated_low_price_layout",
    ),
  ).toBe(true);
  for (const patch of [
    { rent: 541 },
    { rent: 901, areaM2: 100 },
    { beds: undefined },
    { address: undefined },
  ])
    expect(
      screenRentals(cards.map((c) => ({ ...c, ...patch }))).some((r) => r.hold),
    ).toBe(false);
});

test("cover variants at independent addresses suggest reuse, never merge units", () => {
  const cover = "https://img1.idealista.com/blur/pictures/9090.jpg";
  const a = card(1, { photo: cover });
  const b = card(2, { photo: cover.replace("img1", "img3"), rent: 1580 });
  expect(screenRentals([a, b]).map((r) => r.reasons)).toEqual([
    ["repeated_photo"],
    ["repeated_photo"],
  ]);
  for (const photo of [
    cover + "?campaign=bad",
    cover.replace("pictures", "../private"),
    cover.replace("pictures", "logo"),
    "unknown",
  ])
    expect(
      screenRentals([1, 2].map((i) => card(i, { photo }))).some((r) => r.hold),
    ).toBe(false);
  for (const photo of ["sha256:" + "a".repeat(64), cover]) {
    expect(
      screenRentals([
        card(1, { photo }),
        card(2, { photo, address: "c/ Lluna, 1" }),
      ]).some((r) => r.hold),
    ).toBe(false);
  }
  const link =
    "https://static.fotocasa.es/images/ads/12345678-0000-0000-0000-000000000000?rule=";
  const rows = ["web_600x400_jpg_60", "f_640x480_jpg_70"].map((size, i) =>
    card(i + 1, { listing: "fotocasa:" + (i + 1), photo: link + size }),
  );
  expect(screenRentals(rows).every((r) => r.hold)).toBe(true);
});

test("different portals using one fingerprint and building are cross-post candidates", () => {
  const photo = "sha256:" + "f".repeat(64);
  const a = card(1, { photo });
  const b = card(2, { photo, listing: "fotocasa:2", address: a.address });
  expect(screenRentals([a, b]).every((r) => !r.hold)).toBe(true);
  expect(screenRentals([a, b, card(3, { photo })]).every((r) => r.hold)).toBe(
    true,
  );
});

test("hold persists across repeat observations of a listing", () => {
  const a = card(1, { description: "Pago por Bizum para confirmar visita" });
  expect(screenRentals([a, card(1)])).toEqual(screenRentals([card(1), a]));
});

test("malformed evidence fails without echoing private inputs", () => {
  for (const patch of [
    { rent: NaN },
    { rent: -20 },
    { areaM2: 0 },
    { beds: 1.2 },
    { listing: "bad@example.org" },
    { address: "x".repeat(513) },
    { description: "x".repeat(16385) },
    { photo: "x".repeat(1025) },
  ])
    expect(() => screenRentals([card(1, patch)])).toThrow(
      "Invalid rental risk input",
    );
  expect(() =>
    screenRentals(Array.from({ length: 2001 }, (_, i) => card(i))),
  ).toThrow("Invalid rental risk batch");
  expect(screenRentals([])).toEqual([]);
});

test("number suffixes and Catalan middle dots preserve a single building identity", () => {
  const photo = "sha256:" + "e".repeat(64);
  const a = card(1, { photo, address: "Avinguda del Paral·lel 4B" });
  const b = card(2, { photo, address: "Av. del Parallel 4, Example" });
  const c = card(3, { photo, address: "Av. del Paral·lel 5A" });
  expect(screenRentals([a, b]).every((r) => !r.hold)).toBe(true);
  expect(screenRentals([a, c]).every((r) => r.hold)).toBe(true);
});
