# Reading the Atlas map

The public demo and private viewer share one full-width map. Demo homes are synthetic. Location and cost enrichment apply to the private catalog.

Choose **Fit homes** to see all filtered locations on a north-up regional map. Scroll, pinch or use **+** and **−**. As you zoom in, the camera tilts and buildings rise into view where detailed tiles are available. Zoom out to flatten the map. Choose **2D** to keep the camera overhead, then **3D** to restore automatic tilt. Without WebGL the map stays flat.

Open **Barcelona** to jump to a town or landmark. The target button returns to the selected home. Selecting a located home from the list centers it on the map. Nearby homes can share a price marker. Select the group to see its homes. Approximate locations retain their uncertainty halo. Homes beyond the [detailed tile coverage](../../apps/website/README.md) remain on the flat regional map. Distant buildings use simplified shapes. Zoom closer to see detailed roofs, courtyards and trees. Building heights and trees are illustrative.

The train button shows or hides Metro without moving the camera. Tracks and stations follow mapped routes. In 3D, the tracks appear at an illustrative depth of 18 m and dim under buildings. Actual depths vary and some sections run above ground.

Open **Lines** for station names. Choose **All** to frame the complete network, or select a line and then a station. Close the panel to keep the current framing. **Fit homes** returns to the filtered homes. A nearby station measured from an approximate area can differ from the closest station to the actual home. Check entrances, accessibility and walking routes separately.

## Interpreting estimates

- An address match means the supplied street and number matched a building in the [local geocoder](geocoder.md). Confirm the location with the advertiser. A dashed halo marks an approximate origin. Its center is only a reference for estimates.
- The nearest [listed gym and bathing beach](sites.md) are selected separately by straight-line distance. The model routes to those exact sites. Gym starts as a preference. Confirm membership and access with the club. The distance may be measured from an approximate origin. Check current access, water quality and swimming conditions before visiting.
- [Driving estimates](roads.md) use the supplied road paths. Private ends are clipped. Gaps do not imply a walkable connection. The moving dots trace only the available segments and stop when reduced motion is enabled. Missing routes stay absent.
- [Sample parking charges](cost-evidence.md) shows a separate range and sample count. It does not confirm availability or replace a missing cost with zero.

## Supplying a location

For an incoming portal alert, preserve the provider's explicit location and municipality on the matching listing. Use a separate line in Notes such as `Address: Carrer de Mallorca, 123, Barcelona`, `Location: Carrer de Mallorca, Barcelona` or `District: Eixample, Barcelona`. These are alternative synthetic examples. Leave the field empty if the provider gives only promotional copy.

An importer can also pass a structured record to [placeInputs](../../apps/tg-bot/scripts/place-input.ts). Supply matching `listing` and `url`, plus one of these alternatives.

- `street`, optional `number` and `city`
- `location` including the municipality after a comma
- `neighborhood` or `district` with `city`

The catalog reader uses Notes, supported portal URL segments and the importer's structured address · locality display format. It does not scan inboxes or send addresses to an external API. Conflicting street names, numbers, municipalities or same-level areas suppress the candidates. Every candidate still needs a local lookup. Keep source records and private map data out of public builds.

## Updating the regional basemap

Map geometry comes from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. Barcelona location data also uses [Open Data BCN](https://opendata-ajuntament.barcelona.cat/). See the [website guide](../../apps/website/README.md) for the station and line assets.

After preparing the environment and local Catalonia extract in the [road guide](roads.md), regenerate the simplified regional outlines and roads from the repository root.

```bash
geo="$HOME/.config/rentswoop/geo"
cd apps/website
"$geo/road-env/bin/python" scripts/atlas-metro.py "$geo/catalonia.osm.pbf"
pnpm exec prettier --write atlas/assets/metro.json
node --test scripts/atlas.test.mjs
```
