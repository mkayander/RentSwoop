# Barcelona offline geocoder

The [local reader](../../apps/tg-bot/scripts/geocoder.ts) takes structured addresses, street names and locality names from [eligible listing evidence](../../apps/tg-bot/scripts/place-input.ts). The operator can also supply a structured office address. No individual lookups go to a geocoder. Keep the datasets, brief, addresses and results outside the checkout and website.

## Barcelona municipality

Download the public files into an empty private directory. The [municipal street register](https://opendata-ajuntament.barcelona.cat/data/ca/dataset/carrerer) links the [postal address table](https://datos.gob.es/es/catalogo/l01080193-direcciones-postales-elementales-de-la-ciudad-de-barcelona) to street names. [District and neighborhood codes](https://opendata-ajuntament.barcelona.cat/data/ca/dataset/20170706-districtes-barris) supply locality names. Attribution goes to Ajuntament de Barcelona, Open Data BCN under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The reader joins the tables, normalizes names and derives approximate coverage from their address points.

```bash
umask 077
geo="$HOME/.config/rentswoop/geo"
mkdir -p "$geo"
base=https://opendata-ajuntament.barcelona.cat/data/dataset
curl -fLSs "$base/d7802fd1-cdfb-4562-9148-d18722d7e2d8/resource/2b010e59-6952-4b27-9c4e-47fcaf64c916/download" -o "$geo/carrerer.csv"
curl -fLSs "$base/6b5cfa7b-1d8d-45f0-990a-d1844d43ffd1/resource/50c9b17f-d297-4668-bad4-e1c217580747/download" -o "$geo/addresses.csv"
curl -fLSs "$base/808daafa-d9ce-48c0-925a-fa5afdb1ed41/resource/b21fa550-56ea-4f4c-9adc-b8009381896e/download" -o "$geo/areas.csv"
```

The loader checks the published files against the hashes in `geocoder.ts` before using its edition-specific CSV parser. The November 2024 address release includes 171,896 postal records. A changed download requires checking the columns, coordinate system and public examples below before updating the pins. Keep the last working files for rollback. New construction may be missing.

From the repository root verify the loaded coordinates with public landmarks.

```bash
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { loadGeocoder } from "./apps/tg-bot/scripts/geocoder.ts";
const g = await loadGeocoder();
assert.equal(g.exact("Passeig de Gràcia 43")?.longitude, 2.1649596);
assert.equal(g.exact("Carrer de Mallorca, 401, 08013 Barcelona")?.latitude, 41.4031876);
assert.equal(g.exact("Carrer de Mallorca, 401, 08014 Barcelona"), null);
assert.equal(g.street("Carrer de Mallorca")?.precision, "street");
assert.equal(g.area("Eixample", "district")?.precision, "area");
JS
pnpm test --project setup geocoder.node.test.ts place-input.node.test.ts
```

## Metropolitan supplement

Follow the [road cache guide](roads.md) for a dated Catalonia PBF and the local Python environment. [Geofabrik](https://download.geofabrik.de/europe/spain/cataluna.html) supplies the extract, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. Preserve attribution and share-alike terms if distributing the derived database. These commands produce local `metro.jsonl` and `beaches.json`.

```bash
geo="$HOME/.config/rentswoop/geo"
"$geo/road-env/bin/python" -m pip install shapely==2.2.0
"$geo/road-env/bin/python" apps/tg-bot/scripts/geo-metro.py "$geo"
```

The [extractor](../../apps/tg-bot/scripts/geo-metro.py) assigns each tagged address or road sample to exactly one administrative municipality using point-in-polygon tests. It skips missing and overlapping municipality matches. Barcelona city uses the municipal sources above. Elsewhere, exact street and number matches can come from an OSM address node or a point inside an addressed building. Coverage varies by municipality. Named beach points represent mapped beach polygons. They do not establish a public entrance, parking, swimming conditions or accessibility.

## Additional address coverage

Install the optional [CartoCiudad supplement](cartociudad.md) for missing streets and doors. The enrichment process reads this index locally. It never submits listing addresses to a public service. The address match identifies a mapped door. Check the advertised location with the owner before relying on it.

## Resolution rules

- Prefer the declared municipality, an explicit street and house number. A single address string defaults to Barcelona. Optional Barcelona postal codes must match the record. A listing outside the municipality must pass its own city to every lookup.
- Accents, common Catalan and Spanish road types, abbreviations and articles are normalized. Distinct street records sharing an alias make that alias ambiguous. Conflicting door positions are rejected. No nearest-number search, range interpolation or free-text guessing occurs.
- A missed door can still have an approximate street extent. Neighborhoods, districts and municipalities are separate approximate lookups. The extent uses the midpoint of the available samples or bounds. The planning radius extends to a corner, with a 100 m minimum. Isolated OSM locality labels receive a 1,200 m minimum. These radii are heuristics and may miss parts of a street or neighborhood. A zero radius identifies a unique mapped address, without confirming that a listing describes that property.
- Each result includes a source edition and lookup timestamp. The lookup date cannot refresh the underlying dataset. An approximate result must retain its precision and uncertainty in any display or estimate. Preserve existing operator evidence and reject conflicts. Keep listing details, home and office coordinates and private audit rows out of logs.

## How the importer resolves incomplete cards

A structured locality can be the first part of the title, as in `El Clot · Barcelona`. A matching provider URL can supply the city from its municipality slot. Other URL segments such as amenities cannot supply an address. The lookup also handles short city names such as L’Hospitalet and Sant Boi, and the Barcelona neighborhood abbreviation Gràcia Nova. The named [Port de Badalona](https://www.openstreetmap.org/way/349432696) area uses a 1,200 m buffer around the midpoint of the marina bounds from the December 2026 OpenStreetMap extract. It is an approximate area reference.

When a city is absent the resolver requires a unique combination of street and named locality in the local municipality index, with overlapping uncertainty radii. Even a supplied number only yields street precision in this case. A city name alone is insufficient. A mapped street or door outside a separately mapped locality by more than the combined radii and a 200 m tolerance is withheld.

The lookup rejects conflicting notes and provider identities. To improve unresolved cards, retain the original explicit municipality, neighborhood, street type and number in the structured importer fields or a source-supported [location line](atlas-enrichment.md#supplying-a-location). Never substitute a guessed number or city center.
