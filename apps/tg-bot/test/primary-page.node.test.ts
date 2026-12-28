import { expect, test, vi } from "vitest";
import { parsePage, verifyPage } from "../scripts/primary-page.ts";

const input = {
  listing: "idealista:42",
  url: "https://www.idealista.com/en/inmueble/42/",
  rent: 1450,
  beds: 2,
  area: "Example town",
};
function page(
  url = input.url,
  title = "Flat for rent in Example Town",
  details = "1,450 €/month 2 bed.",
) {
  return `<html><head><link href="${url}" rel="canonical"><title>${title}</title></head><body>${details}</body></html>`;
}
const uuid = "12345678-aaaa-bbbb-cccc-123456789012";
test.each([
  [
    input.listing,
    input.url,
    "Flat for rent in Example Town",
    "1,450 €/month 2 bed.",
  ],
  [
    "fotocasa:42",
    "https://www.fotocasa.es/es/alquiler/vivienda/example-town/balcon/42/d",
    "Piso de alquiler en Éxample Town",
    "1.450&nbsp;€ /mes <span>2 habs.</span>",
  ],
  [
    "habitaclia:" + uuid,
    `https://www.habitaclia.com/alquiler/piso/example-town/${uuid}/d`,
    "Piso de 2 habitaciones en alquiler en Example Town",
    "1.450 &euro;/mes",
  ],
  [
    "yaencontre:1-42",
    "https://www.yaencontre.com/alquiler/piso/inmueble-1-42",
    "Piso en alquiler en Example-Town",
    "1.450 &#8364; /mes 2 hab.",
  ],
])("accepts verified direct rental %s", (listing, url, title, details) => {
  expect(
    parsePage({ ...input, url, listing }, page(url, title, details)),
  ).toEqual({ status: "Verified", reasons: [], rent: 1450, beds: 2 });
});
test.each([
  "http://www.idealista.com/en/inmueble/42/",
  input.url + "?token=private",
  "https://user@www.idealista.com/en/inmueble/42/",
  "https://www.idealista.com:443/en/inmueble/42/",
  "https://www.idealista.com/../en/inmueble/42/",
  "https://www.idealista.com.example.org/en/inmueble/42/",
  "https://www.idealista.com/en/inmueble/43/",
  "https://www.yaencontre.com/alquiler/piso/inmueble-1-Promo-42",
  "https://www.fotocasa.es/es/alquiler/vivienda/one/two/42/d",
])(
  "rejects malformed or mismatched identity before network %#",
  async (url) => {
    const fetcher = vi.fn<typeof fetch>();
    expect((await verifyPage({ ...input, url }, fetcher)).status).toBe(
      "Conflict",
    );
    expect(fetcher).not.toHaveBeenCalled();
  },
);
test.each([
  [page(input.url.replace("42", "43")), "Conflict", "identity"],
  [page().replace("canonical", "other"), "Pending", "canonical"],
  [page().replace("rent", "sale"), "Pending", "rental"],
  [page().replace("Town", "Elsewhere"), "Conflict", "area"],
  [page().replace("1,450", "1,500"), "Conflict", "rent"],
  [page().replace("2 bed", "3 bed"), "Conflict", "beds"],
  [page() + " Alquiler de temporada", "Conflict", "seasonal"],
  [page() + " Se admiten mascotas: No", "Conflict", "pet_ban"],
  [
    page() + " Se solicita un Bizum de 10 € para concertar la visita",
    "Conflict",
    "viewing_payment",
  ],
  [page() + " Access denied", "Blocked", "challenge"],
  [page() + " This listing is no longer published", "Removed", "withdrawn"],
  ["Watch out! Suspicious listing. Listing 42", "Removed", "suspicious"],
  ["Watch out! Suspicious listing. Listing 123", "Pending", "canonical"],
  [
    page(
      undefined,
      undefined,
      "<script>1.450 €/mes 2 hab.</script> Anuncios similares 1.450 €/mes 2 hab.",
    ),
    "Pending",
    "details",
  ],
  [
    page(undefined, undefined, "<style>1.450 €/mes</style> 2 hab."),
    "Pending",
    "details",
  ],
])("holds ambiguous or unsafe evidence %#", (html, status, reason) => {
  expect(parsePage(input, html)).toMatchObject({ status, reasons: [reason] });
});
test.each([
  [200, page(), "Verified"],
  [302, page(), "Pending"],
  [404, page(), "Pending"],
  [410, "No longer published. Listing reference: 42", "Removed"],
  [403, page(), "Blocked"],
  [429, "", "Blocked"],
  [451, "", "Blocked"],
  [503, "<title>Just a moment</title>", "Blocked"],
  [503, page(), "Pending"],
  [200, "<title>Just a moment</title>", "Blocked"],
])(
  "fetches once with a bounded anonymous request %#",
  async (status, html, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(html, {
        status,
        headers: { "Content-Type": "text/html; charset=UTF-8" },
      }),
    );
    expect((await verifyPage(input, fetcher)).status).toBe(expected);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(input.url, {
      credentials: "omit",
      redirect: "manual",
      signal: expect.any(AbortSignal),
    });
  },
);
test("fails closed on network errors, oversized bodies and unexpected content types", async () => {
  for (const fetcher of [
    async () =>
      new Response(page(), { headers: { "content-type": "application/json" } }),
    async () =>
      new Response(page() + " ".repeat(4 * 1024 * 1024), {
        headers: { "content-type": "text/html" },
      }),
    async () => {
      throw Error("sensitive content");
    },
  ]) {
    const evidence = await verifyPage(input, fetcher);
    expect(evidence.status).toBe("Pending");
    expect(JSON.stringify(evidence)).not.toContain("sensitive");
  }
});
