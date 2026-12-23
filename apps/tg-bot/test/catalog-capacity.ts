import type { Snapshot } from "../scripts/catalog-shadow.ts";
import type { SourcePage } from "../src/catalog.ts";
const rich = (plain_text: string) => ({ rich_text: [{ plain_text }] });
const page = (i: number) => i.toString(16).padStart(32, "0");
export function sample(size: number, now: number): Snapshot {
  const stamp = new Date(now - 60000).toISOString();
  const inventory = Array.from({ length: size }, (_, i): SourcePage => {
    const listing = "idealista:" + (1000 + i);
    return {
      id: page(i + 1),
      created_time: stamp,
      last_edited_time: stamp,
      url: "https://example.test/flat",
      properties: {
        Apartment: { title: [{ plain_text: "Example" }] },
        URL: { url: "https://www.idealista.com/inmueble/" + (1000 + i) + "/" },
        "Listing ID": rich(listing),
        Stage: { select: { name: i % 16 === 15 ? "History" : "New" } },
        "First seen": {
          date:
            i % 16 === 14
              ? null
              : { start: i % 16 === 13 ? "2020-01-01" : stamp },
        },
        Check: { select: { name: i % 16 === 12 ? "Pending" : "Verified" } },
        Rent: { number: 900 },
        Fees: { number: i % 3 === 0 ? null : 0 },
        Garage: { select: { name: "Included" } },
        Useful: { number: 80 },
        Beds: { number: 3 },
        "Office transit": { number: 15 },
        "Beach transit": { number: 10 },
        Score: { number: i % 16 === 11 ? null : 90 },
        Notes: rich("email-only"),
        "Housing facts": rich(
          JSON.stringify({
            version: 1,
            listing,
            basis: "Floor plan",
            precision: "area",
            observed: stamp,
          }),
        ),
      },
    };
  });
  const reviews = inventory
    .slice(0, Math.floor(size / 4))
    .map((r, i): SourcePage => ({
      id: page(size + i + 1),
      url: "",
      created_time: stamp,
      last_edited_time: stamp,
      properties: {
        Request: { title: [{ plain_text: "batch:" + r.id }] },
        Batch: rich("batch"),
        Apartment: rich(r.id),
        "Listing ID": r.properties["Listing ID"],
        State: { select: { name: i === 0 ? "Manual" : "Done" } },
        Result: rich(
          i === 0
            ? 'Safety warning: stop\nRS2:{"r":["availability","conflict"]}'
            : i === 1
              ? 'Removed\nRS2:{"r":[],"original":{"available":false,"rent":900}}'
              : 'Published\nRS2:{"r":["availability"]}',
        ),
      },
    }));
  return { inventory, reviews, started: now };
}
