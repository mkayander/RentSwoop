# RentSwoop website

The website builds static HTML with Astro and Starlight. A React island runs the shared housing rules against fictional data. Fonts and Pagefind search are served locally. No listing or credential requests leave the demo.

## Development

From the repository root, install the pinned dependencies and run these commands.

```bash
pnpm --filter @rentswoop/website dev
pnpm --filter @rentswoop/website typecheck
pnpm --filter @rentswoop/website build
pnpm --filter @rentswoop/website preview
```

Edit the landing page in `src/pages/index.astro` and the introduction in `src/content/docs/docs.md`. The build transforms an explicit list of guides in the root `docs/` directory. Restart the dev server to refresh them. Test Pagefind with the built preview. The build checks local links, descriptions, canonical URLs, sitemap and the search index.

## Deployment

The [website workflow](../../.github/workflows/website.yml) runs for changes to site inputs and can be dispatched manually. Pull requests and installations without a domain only build and preview. Production uses a dedicated static assets Worker named `rentswoop-website`. The bot, its D1 binding and its secrets stay separate.

1. Choose an available host in a Cloudflare-managed zone. Do not reuse a host that already serves another app.
2. Set the Actions repository variable `SITE_URL` to the bare HTTPS origin. It supplies both the canonical URLs and the Worker custom domain. The local fallback `https://rentswoop.example` cannot be deployed.
3. Configure the Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for Worker deployment and custom domain access in that zone. Use a scoped token and keep it out of the build.
4. Run Website on main. Check the home page, docs and sitemap on the public host. Submit `/sitemap-index.xml` in Search Console after verifying ownership.

For a local domain-specific dry run, export `SITE_URL` and run `pnpm build && node scripts/deploy.mjs` from this directory. The production flag is reserved for intentional publication. Roll back with a revert of the site changes on main.

## Browser smoke test

With local Chrome or Chromium installed, run these commands from the repository root. Set `CHROME_PATH` to the executable if it is outside the standard Linux paths.

```bash
pnpm --filter @rentswoop/website build
pnpm --filter @rentswoop/website smoke
```

The Website workflow runs this check on the production build before Lighthouse. The test serves `dist/` on an ephemeral loopback port, changes the fictional demo sliders by keyboard at desktop and mobile widths and follows a Pagefind result after resizing. It blocks external requests and fails on unexpected writes, missing assets and uncaught client errors. No login, running preview or service credentials are needed.

## Lighthouse CI

Build first, then run these commands from the repository root with Chrome installed. Set `CHROME_PATH` to a Chrome executable if discovery fails.

```bash
pnpm --filter @rentswoop/website lighthouse mobile
pnpm --filter @rentswoop/website lighthouse desktop
```

The Website workflow audits the locally served build of `/` and `/docs/` on mobile for pull requests and both profiles on main and manual runs. Each assertion uses the median of three runs per page and profile. Missing runs fail the check. GitHub keeps HTML reports for 14 days. Local reports stay under `apps/website/lighthouse-reports/` outside the deployed bundle.

The [policy](lighthouserc.cjs) requires full accessibility, SEO and best practices scores. Initial transfers are limited to 100 KB of scripts, 50 KB of stylesheets, 300 KB overall and 20 requests. Performance below 95, LCP over 2 s, TBT over 150 ms, CLS over 0.1 and Speed Index over 3 s produce warnings only. These local checks exclude CDN behavior and scripts injected at the edge.

## Atlas

The home page uses a CSS preview. Choose **Try Barcelona demo** on the built site to open `/atlas/`. The public build contains nine fictional homes and ignores private launch parameters. The catalog renders before the optional 3D module and city geometry. Astro development mode does not build this standalone page. Use the build and preview commands above.

1. Open **Travel zones**. Each demo home uses its nearest listed [gym and bathing beach](../../docs/product/sites.md) by great-circle distance. At 15 minutes by bike, Marina loft, Rambla apartment and Garden duplex fit all three limits. Choose **Try 20 min by bike**, then open the seven matching homes. Balcony on Girona, Mercat studio, Seafront flat and Provença penthouse have joined the list.
2. Choose **Compare two** to see Marina loft against a new option. A trailing + marks a cost floor. Check the limiting journey and missing fees before choosing a home. Select a different comparison from the dropdown or open the setup guide.
3. **Edit places** changes each journey independently. Disable a destination to drop that constraint, or move a demo destination on the map to set one shared point for every home. **Undo** restores the baseline. The arrows switch homes, the homes count opens a keyboard-accessible list, and Escape closes a sheet. The Barcelona menu jumps to towns and landmarks. Choose **Fit homes** to frame the filtered locations together. Zoom in to tilt toward 3D buildings and zoom out for a flat overview. **2D** locks the overhead camera and **3D** restores automatic tilt. The compass faces north, the target returns to the selected home and the brand resets the camera.

### Static, private viewer

With repository access, install Node at the version in `.nvmrc`, pnpm at the root `packageManager` version and Python 3 for this example. From the repository root run

```bash
pnpm install --frozen-lockfile
pnpm --filter @rentswoop/website atlas
python3 -m http.server 4181 --bind 127.0.0.1 --directory apps/website/dist-private
```

Open [the viewer](http://127.0.0.1:4181/atlas/) in a modern browser. Choose **Open local snapshot** and select a validated [Atlas export](../../docs/product/atlas.md) up to 4 MiB. Keep exports outside the web root and out of version control. They can identify your homes. The file stays in browser memory. A replacement keeps the selection and favorites by stable key. **Catalog → Clear private catalog** discards the session. A reload also clears local state. Use the separate authenticated server for connected use. Never publish its data or mount it on the public demo origin.

The viewer never geocodes or requests routes. A stored journey is evaluated at its measured duration. An estimate qualifies only if the upper bound fits. Spanning the limit is borderline. Unsupported modes and missing evidence remain unknown. Gym starts as a preference. A qualifying trip helps rank the home without excluding homes with an unknown or longer trip. Choose **Required** to enforce the time limit. A private destination appears only when the trip supplies it. Only a destination-linked driving estimate supports switching from **Imported** to **Drive**. A travel match cannot clear a hold or change alert rules. Area halos use recognized neighborhood names only. Unknown and out-of-bounds locations remain in the list. Dense markers open a list of nearby homes.

### Geography and diagnostics

Three.js supports the stylized monuments and a pitched scene across Greater Barcelona. Both builds serve the map from the same origin as the app. The same geometry drives a flat Canvas fallback without WebGL. Without either renderer, use the list, filters and comparison. Camera transitions respect reduced motion. The example arcs and circles are illustrative. Private network areas come only from explicit local imports. The public demo never reads those files.

The [72 source tiles](atlas/assets/metro-city) span 45 × 40 km and contain only public geometry. The build compiles visible building faces across tile boundaries, then writes a coarse overview at `/atlas/assets/city.json.gz` and 5 km tiles at `/atlas/assets/{column}_{row}.json.gz`. Deploy the complete assets directory together with the new viewer. The camera loads at most four detailed tiles at once and releases them on departure. At wide zoom, or when detail is unavailable, the overview keeps the coastline, streets and parks visible. A regional base with main roads extends beyond the tiled area. Geometry fades in as tiles arrive and flattens near the boundary. No external tile server, database, or API key is required.

The tiles are derived from © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). [Source credits](atlas/assets/credits.txt) include the extract edition and illustrative interiors under the [Unsplash License](https://unsplash.com/license). Each build includes `credits.txt` with library and font licenses.

To refresh, prepare the [road environment and Catalonia PBF](../../docs/product/roads.md) and run from `apps/website`.

```bash
geo="$HOME/.config/rentswoop/geo"
"$geo/road-env/bin/python" scripts/atlas-city.py "$geo/catalonia.osm.pbf"
pnpm build
pnpm smoke
```

Review coastal geometry, municipal jump points and source credits before committing the generated tiles. Keep the PBF, location caches and private listings outside the repository.

The browser smoke command builds the private viewer separately, checks the public scenario and undo, exercises 150 synthetic homes, simulates failed graphics and verifies authenticated launches locally. It writes synthetic desktop day, night and mobile JPEGs to `lighthouse-reports/atlas/` for the Website artifact. These tests use desktop Chrome viewport emulation. Real-device checks are in the [Atlas operations guide](../../docs/product/atlas.md).

### Personal destinations and travel areas

In the private viewer choose **Travel zones → Edit places → Add destination**. Give the place a name and import a GeoJSON file. Repeat for up to five places. Your file supplies the destination coordinates and inbound travel areas. Atlas works offline after the static assets load. It keeps names, locations and polygons in this tab. Reloading, clearing the catalog or resetting places removes them.

- **Required** places must all match. Solid outlines show imported limits. Green marks the intersection of at least two active required polygons when all are available. Enabled catalog trips still constrain the result independently. Disable those trips to evaluate personal places alone.
- **Preferred** places use dashed outlines. Each match adds one point to the ordering under **homes in reach**. Ties keep catalog order. Neither setting changes the bot policy.
- Choose one of the imported mode and time buttons. An unsupported combination remains unknown. Only confirmed building coordinates qualify for polygon membership. Boundary points count, interiors of holes do not. This checks membership in a supplied area and cannot establish an exact journey time. Check the source, generation date and transit arrival time before acting.
- The **homes in reach** list works without graphics. The city model covers Greater Barcelona with a margin around the edges for panning. Filtering uses the original geographic coordinates even beyond the displayed map.

#### Prepare a local router export

Use a router that can produce **inbound** isochrones, meaning origins from which the destination can be reached within the chosen time. One-way streets and transit schedules can make outbound contours different. Keep provider exports, metadata and results outside the website root. The adapter below converts a previously generated file and makes no service calls.

For each destination use a WGS84 GeoJSON FeatureCollection with one Polygon or MultiPolygon feature per unique mode and minute limit. Use closed rings, exterior first, and longitude before latitude. The file limit is 1 MiB, 24 features and 6,000 positions in total. Atlas accepts these feature properties, illustrated with fictional metadata.

```json
{
  "source": "Local router",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "direction": "inbound",
  "destination": [2.18, 41.395],
  "mode": "transit",
  "minutes": 20,
  "arriveBy": "2026-01-02T08:30:00.000Z"
}
```

Use `walk`, `cycle`, `drive` or `transit`, whole minutes from 1 to 180, and ISO UTC timestamps with milliseconds. Transit requires `arriveBy`. Use a short source name of letters, numbers, spaces, dots, underscores or hyphens.

If your local router exports numeric `properties.contour` or `properties.minutes` in minutes, save the other metadata above as `metadata.json` without `minutes`. Match the actual destination, travel direction, mode and timestamps. From the repository root run

```bash
node apps/website/scripts/atlas-areas.mjs ~/metadata.json ~/inbound.geojson ~/places.geojson
```

Import the resulting `places.geojson`. The command refuses to overwrite an existing file or silently replace contradictory mode, destination or direction metadata. Adapt each mode separately. To offer multiple modes together, combine their features into one FeatureCollection for the same destination.

#### Generate an area with local GraphHopper

Run your own GraphHopper with a local street graph and the appropriate profile. Keep the port private. The following example uses a fictional destination. Save it as `~/router.json` outside the web root.

```json
{
  "server": "http://127.0.0.1:8989",
  "destination": [2.18, 41.395],
  "mode": "cycle",
  "minutes": 20
}
```

```bash
node apps/website/scripts/atlas-graphhopper.mjs ~/router.json ~/cycle.geojson
```

The command explicitly sends the destination to that local server. GraphHopper or its proxy may log request URLs. Use a trusted installation with private logs. Only literal HTTP IPv4 loopback with an explicit port is accepted. Redirects fail. The [GraphHopper isochrone API](https://docs.graphhopper.com/openapi/isochrones/getisochrone) receives latitude first, a limit in seconds and `reverse_flow=true` to calculate travel **to** the destination. Walk, cycle and drive use the `foot`, `bike` and `car` profiles. Use a timetable-aware inbound export for transit. Import the new file through **Edit places**. The browser never starts this command.

### Explore the Metro layer

The train button toggles Metro on the same map at every zoom. Open **Lines** to inspect station names, choose **All** for the complete network or select a line and a stop. Closing the panel keeps the camera in place. Choose **Fit homes** to return to the filtered locations.

### Rebuild the Barcelona metro layer

The route asset uses a dated [Catalonia extract](https://download.geofabrik.de/europe/spain/cataluna.html), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. Each branch uses one directional route relation. The extractor joins physical track ways, trims them to passenger terminals and verifies that the ordered stop nodes lie on the track. Interchanges can appear once per line. The layer describes infrastructure and does not provide schedules, closures or entrances.

Using the [local Python environment and extract](../../docs/product/roads.md), run these commands from the repository root.

```bash
geo="$HOME/.config/rentswoop/geo"
"$geo/road-env/bin/python" apps/website/scripts/transit.py "$geo/catalonia.osm.pbf"
pnpm exec prettier --write apps/website/atlas/assets/transit.json
node --test apps/website/scripts/atlas.test.mjs
```

The derived [transit database](atlas/assets/transit.json) records the source timestamp and relation IDs. Retain its license and the map credits when distributing the layer. Investigate missing branches or disconnected tracks before replacing the packaged snapshot.
