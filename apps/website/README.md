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

1. Open **Travel zones**. At 15 minutes by bike, Marina loft fits all three limits. Choose **Try 20 min by bike**, then open the four matching homes. Balcony on Girona, Mercat studio and Seafront flat have joined the list.
2. Choose **Compare two** to see Marina loft against a new option. A trailing + marks a cost floor. Check the limiting journey and missing fees before choosing a home. Select a different comparison from the dropdown or open the setup guide.
3. **Edit places** changes each journey independently. Disable a destination to drop that constraint, or move a demo destination on the map. **Undo** restores the baseline. The arrows switch homes, the homes count opens a keyboard-accessible list, and Escape closes a sheet. The Barcelona menu jumps to the landmarks. The compass faces north, 2D flattens the view, and the brand resets the camera.

### Static, private viewer

With repository access, install Node at the version in `.nvmrc`, pnpm at the root `packageManager` version and Python 3 for this example. From the repository root run

```bash
pnpm install --frozen-lockfile
pnpm --filter @rentswoop/website atlas
python3 -m http.server 4181 --bind 127.0.0.1 --directory apps/website/dist-private
```

Open [the viewer](http://127.0.0.1:4181/atlas/) in a modern browser. Choose **Open local snapshot** and select a validated [Atlas export](../../docs/product/atlas.md) up to 4 MiB. Keep exports outside the web root and out of version control. They can identify your homes. The file stays in browser memory. A replacement keeps the selection and favorites by stable key. **Catalog → Clear private catalog** discards the session. A reload also clears local state. Use the separate authenticated server for connected use. Never publish its data or mount it on the public demo origin.

The viewer never geocodes or requests routes. A stored journey is evaluated at its measured duration. An estimate qualifies only if the upper bound fits. Spanning the limit is borderline. Unsupported modes and missing evidence remain unknown. Gym starts disabled for imports. A travel match cannot clear a hold or change alert rules. Area halos use recognized neighborhood names only. Unknown and out-of-bounds locations remain in the list. Dense markers open a list of nearby homes.

### Geography and diagnostics

Three.js supports the stylized monuments and a pitched scene from one fixed Barcelona extract. This avoids an online tile provider. The same geometry drives a flat Canvas fallback without WebGL. Without either renderer, use the list, filters and comparison. Camera transitions respect reduced motion. The example arcs and circles are illustrative. No private journey polygons are drawn. A future route adapter can supply evidence at the `trip` boundary in `atlas/model.mjs`.

The local map source is `atlas/assets/city.json.gz`. Serve that file unchanged, at the same relative path, with the rest of the build. No tile server or key is required. This derivative of OpenFreeMap/OpenMapTiles data is shared under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © OpenStreetMap contributors. The downloadable database is available at `/atlas/assets/city.json.gz`. [Source credits](atlas/assets/credits.txt) include the original tile URL and illustrative interiors under the [Unsplash License](https://unsplash.com/license). Each build includes `credits.txt` with library and font licenses.

The browser smoke command builds the private viewer separately, checks the public scenario and undo, exercises 150 synthetic homes, simulates failed graphics and verifies authenticated launches locally. It writes synthetic desktop day, night and mobile JPEGs to `lighthouse-reports/atlas/` for the Website artifact. These tests use desktop Chrome viewport emulation. Real-device checks are in the [Atlas operations guide](../../docs/product/atlas.md).
