import { expect, test, vi } from "vitest";
import { findGarages, type GarageSearch } from "../scripts/garage-search.ts";
import type { PageFetcher } from "../scripts/primary-page.ts";

const search = "https://www.idealista.com/alquiler-garajes/barcelona/example/";
const link = (id: number) =>
  "https://www.idealista.com/en/inmueble/" + id + "/";
const q: GarageSearch = {
  rent: 1600,
  area: "Example",
  garage: "Unknown",
  budget: 1800,
  search,
};
const html = (text: string, status = 200) =>
  new Response(text, { status, headers: { "Content-Type": "text/html" } });
const list = (...ids: number[]) =>
  html(
    ids.map((id) => `<a href="/inmueble/${id}/">Garage 1 €/month</a>`).join(""),
  );
const detail = (id: number, comment: string, area = "Example", price = 80) =>
  html(
    `<head><title>Garage for rent in Sample street</title><link rel="canonical" href="${link(id)}"></head><body>${price} €/month ${comment} Location District ${area}</body>`,
  );

test("deduplicates direct details, never prices snippets and uses VAT once", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(list(1, 1, 2, 3))
    .mockResolvedValueOnce(
      detail(
        1,
        "Price does not include VAT. Available immediately. 24-hour access.",
      ),
    )
    .mockResolvedValueOnce(
      detail(2, "VAT included. Small car only.", "Example", 99),
    )
    .mockResolvedValueOnce(html("Listing no longer published", 404));
  const result = await findGarages(
    { ...q, taxPercent: 21, fees: 10, distanceMetres: { "1": 145 } },
    fetcher,
  );
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    search,
    link(1),
    link(2),
    link(3),
  ]);
  expect(result).toMatchObject({
    status: "incomplete",
    offers: [
      {
        source: link(1),
        monthly: 80,
        tax: "extra",
        quotedTotal: 96.8,
        available: true,
        access: "full",
        vehicleFits: null,
        location: "distance",
        distanceMetres: 145,
        total: 1706.8,
        remaining: 93.2,
        lowerBound: false,
      },
      {
        source: link(2),
        tax: "included",
        quotedTotal: 99,
        location: "district",
        distanceMetres: null,
        total: 1709,
        issues: expect.arrayContaining(["small_car", "confirm_distance"]),
      },
    ],
  });
});

test("unknown costs are lower bounds and access or fit stays unresolved", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(detail(4, "VAT excluded. Max height: 1.8 m"));
  const r = await findGarages(
    { ...q, search: undefined, urls: [link(4)] },
    fetcher,
  );
  expect(r.offers[0]).toMatchObject({
    maxHeightCm: 180,
    taxUnknown: true,
    available: null,
    vehicleFits: null,
    access: "unknown",
    lowerBound: true,
    total: 1680,
    issues: expect.arrayContaining(["confirm_access_or_fit", "tax_unknown"]),
  });
});

test("stop discovery on denial or challenge", async () => {
  for (const response of [
    html("Access denied", 403),
    html("Quota", 429),
    html("<title>Just a moment</title>"),
  ]) {
    const fetcher = vi
      .fn<PageFetcher>()
      .mockResolvedValueOnce(list(1, 2))
      .mockResolvedValueOnce(response);
    expect(await findGarages(q, fetcher)).toEqual({
      status: "blocked",
      offers: [],
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  }
});

test("skip an included, landlord, disputed or already priced parking component", async () => {
  const fetcher = vi.fn<PageFetcher>();
  for (const garage of ["Included", "Extra", "Conflict"] as const)
    expect((await findGarages({ ...q, garage }, fetcher)).status).toBe(
      "skipped",
    );
  for (const parking of [0, 100])
    expect((await findGarages({ ...q, parking }, fetcher)).status).toBe(
      "skipped",
    );
  expect(fetcher).not.toHaveBeenCalled();
});

test("enforce distance, height, hours, budget and a five-detail bound", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(list(1, 2, 3, 4, 5, 6))
    .mockResolvedValueOnce(detail(2, "Maximum height: 1.55 m."))
    .mockResolvedValueOnce(detail(3, "Daytime only"))
    .mockResolvedValueOnce(
      detail(4, "Price does not include VAT.", "Example", 180),
    )
    .mockResolvedValueOnce(detail(5, "Motorcycles only"));
  const result = await findGarages(
    {
      ...q,
      taxPercent: 21,
      distanceMetres: { "1": 501 },
      maxMetres: 500,
      vehicleHeightCm: 156,
    },
    fetcher,
  );
  expect(result.offers).toHaveLength(0);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    search,
    link(2),
    link(3),
    link(4),
    link(5),
  ]);
});

test("never recommend an unrelated, withdrawn or mismatched offer", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(list(1, 2, 3, 4, 5))
    .mockResolvedValueOnce(detail(1, "", "Different district"))
    .mockResolvedValueOnce(detail(42, ""))
    .mockResolvedValueOnce(detail(3, "Already rented"))
    .mockResolvedValueOnce(html("Garage for rent in Example, 80 €/month"))
    .mockResolvedValueOnce(
      html(
        `<title>Flat for rent in Example</title><link rel="canonical" href="${link(5)}">80 €/month`,
      ),
    );
  expect((await findGarages(q, fetcher)).offers).toEqual([]);
});

test("reject unsafe discovery, pricing and URLs before network access", async () => {
  const fetcher = vi.fn<PageFetcher>();
  for (const patch of [
    { search: search + "?tracking" },
    { search: search + "../" },
    { search: "https://other.invalid/alquiler-garajes/barcelona/" },
    { urls: [link(1) + "?token=redacted"] },
    { urls: Array(6).fill(link(1)) },
    { rent: Infinity },
    { fees: -1 },
    { taxPercent: 120 },
    { distanceMetres: { "4": -10 } },
  ])
    await expect(findGarages({ ...q, ...patch }, fetcher)).rejects.toThrow(
      "Invalid garage search",
    );
  expect(fetcher).not.toHaveBeenCalled();
});

test("uses stated VAT and rejects conflicting rates or viewing payments", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(list(1, 2, 3, 4))
    .mockResolvedValueOnce(detail(1, "Plus 21% VAT."))
    .mockResolvedValueOnce(detail(2, "Includes VAT. + 21% VAT."))
    .mockResolvedValueOnce(detail(3, "Please pay a fee to book a viewing."))
    .mockResolvedValueOnce(detail(4, "Not including VAT."));
  const result = await findGarages(q, fetcher);
  expect(result.offers).toMatchObject([
    { source: link(4), tax: "extra", taxUnknown: true, quotedTotal: 80 },
    { source: link(1), tax: "extra", taxPercent: 21, quotedTotal: 96.8 },
  ]);
  const mismatch = await findGarages(
    { ...q, search: undefined, urls: [link(1)], taxPercent: 10 },
    async () => detail(1, "+21% VAT."),
  );
  expect(mismatch.offers).toEqual([]);
});

test("motorbike spaces do not become car quotes through generic agency copy", async () => {
  const fetcher = vi
    .fn<PageFetcher>()
    .mockResolvedValueOnce(list(1, 2, 3))
    .mockResolvedValueOnce(
      detail(1, "Space for motorbike. Rentals for cars and motorbikes."),
    )
    .mockResolvedValueOnce(detail(2, "One motorbike parking space."))
    .mockResolvedValueOnce(
      detail(3, "One car parking space. Rentals for cars and motorbikes."),
    );
  const r = await findGarages(q, fetcher);
  expect(r.offers.map((o) => o.source)).toEqual([link(3)]);
});
