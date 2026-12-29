# Nearby gyms and beaches

Use this offline lookup when comparing homes or preparing [listing enrichment](enrichment.md). It reads two public files from the checkout and needs no credentials, provider requests or road graph.

- [75 gyms](../../packages/housing/src/sites/gyms.json) cover selected general-purpose clubs and municipal fitness facilities around Barcelona. Membership and fees may apply. Check the operator for access, equipment and opening hours.
- [44 beaches](../../packages/housing/src/sites/beaches.json) come from the [monitored bathing beach selection](beaches.md). The annual ACA 2026 classification is Excel·lent. Check current flags, local restrictions and access before swimming.

Both sets include names, representative coordinates and sources. Coverage is selective. A closer unlisted site may exist. Coordinates come from the 28 December 2026 Catalonia extract, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Keep attribution with derived data.

## Agent lookup

From the repository root with the pinned Node and pnpm, use these commands to print the full inventory, the closest site of each kind or three alternatives of each kind. The example uses a public point in Barcelona.

```bash
pnpm sites
pnpm sites --lat 41.395 --lon 2.19
printf '%s' '{"latitude":41.395,"longitude":2.19}' | pnpm sites --stdin --limit 3
```

For a private origin, feed the JSON object directly to standard input from the authorized process. Keep private coordinates out of shell history, command arguments, logs and chat. The command accepts points inside the [road coverage bounds](roads.md), with longitude from 1.65 to 2.65 and latitude from 41.15 to 41.78. Without supported location evidence, leave proximity unknown.

Read the JSON arrays `gyms` and `beaches`. For an origin, each site includes `km`, its great-circle distance to the representative point, rounded after sorting. The first entry in each array is the nearest listed site. The limit accepts 1–99 and applies separately to each array. Equal distances keep catalog order. No listing is modified.

When reporting results, retain origin precision and say when a street or neighborhood center was used. Another site could be closer to the actual door. Preserve the destination, mode, age and uncertainty of a recorded trip. Never assign an existing time to a newly selected site or substitute straight-line distance for an unavailable route. The scheduled writer and demo use the same checked-in catalogs.

## Maintaining the public files

Each object has a permanent ID, name, longitude, latitude and provenance. The gym category distinguishes a general club from a municipal center where identified. The OSM element in its source points back to the mapped node or footprint. Club names may include the branch or street to disambiguate locations. This is a selected list of publicly joinable, general-purpose venues. Examples include [Eurofitness Estació del Nord](https://eurofitness.com/es/centros/eurofitness-estacio-del-nord-cem-estacio-del-nord/), [Fitness Park Diagonal Mar](https://www.fitnesspark.es/club/barcelona-diagonal-mar/), [Claror](https://claror.cat/es/sales-de-fitness-claror/) and [CEM Nova Icària](https://novaicaria.com/sala-fitness/).

Review changes through a pull request. Confirm a fitness floor with the operator, exclude known closures, restricted facilities, outdoor equipment and classes-only studios, and deduplicate branches. Review the [ACA edition](beaches.md) annually. The beach builder produces local candidates for comparison. Copy only reviewed public fields into the catalog. Keep existing IDs fixed across reordering and spelling changes. Assign a fresh ID for a different facility or relocated endpoint. Never reuse an ID. Update coverage tests and agent counts when the set changes. Keep removed IDs available to readers until older estimates expire or have been replaced.

The published files contain no home, office, route, household or credential data. They are bundled at build time. No client needs live GitHub access. Deploy readers first, then refresh [listing estimates](enrichment.md) with the matching checkout.
