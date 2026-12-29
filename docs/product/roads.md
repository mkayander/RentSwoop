# Local driving estimates

The [road reader](../../apps/tg-bot/scripts/roads.py) estimates driving time on a directed road graph for the Barcelona metro area. It runs locally. No destination, origin or trip is sent to a routing provider. Only the road graph is cached. Treat both input and output as private. Even a clipped route can suggest an approximate destination.

## Prepare the private cache

Use Python 3.14 on Linux and a trusted, dated Catalonia OpenStreetMap PBF extract. For example, obtain a current Catalonia file from [Geofabrik](https://download.geofabrik.de/europe/spain.html). Keep the extract outside the repository. Store it as `~/.config/rentswoop/geo/catalonia.osm.pbf`. The reader requires the OSM replication timestamp and rejects extracts older than 30 days or dated in the future. Refresh the extract each month. Never publish the cache inside the website.

From the repository root, set up the optional environment once.

```bash
geo="$HOME/.config/rentswoop/geo"
python3 -m venv "$geo/road-env"
python="$geo/road-env/bin/python"
"$python" -m pip install osmium==4.4.0 numpy==2.6.0 scipy==1.18.1 shapely==2.2.0
"$python" apps/tg-bot/scripts/roads.py --build
"$python" apps/tg-bot/test/roads_test.py --metro
```

These pins were exercised with the local environment. The build prints only graph counts. It writes a private NumPy cache atomically in the same directory and rebuilds on extract size, modification time or replication timestamp changes. If a cache is damaged, move `metro-drive-v1.npz` aside and rebuild. Without `--metro`, the tests use a tiny synthetic graph and require no extract. The optional metro check uses generic points around Sitges, Castelldefels, Terrassa, Sabadell and Mataró.

## Refresh before a scheduled batch

From the repository root, run `bash apps/tg-bot/scripts/refresh-roads.sh` before the existing enrichment job. Continue only on exit code zero. The [refresh wrapper](../../apps/tg-bot/scripts/refresh-roads.sh) uses the local road environment above, including Shapely for municipal areas. It needs Linux, curl and sufficient space for an additional extract and rebuilt data. A lock prevents overlapping refreshes. Run readers after the refresh finishes.

When the public extract is missing or its replication timestamp reaches 14 days, the wrapper downloads a replacement from the [Geofabrik Catalonia feed](https://download.geofabrik.de/europe/spain/cataluna/) over HTTPS. No route or listing data is sent. A current extract can rebuild missing local outputs without a download. Use `--offline` to forbid downloads and fail on an expired or missing extract.

The job stages the graph, metro address index and beaches in a temporary directory on the same filesystem. It checks edition consistency, geometry coverage, schema and graph size before replacing files. Each rename is atomic. An ordinary installation failure restores the previous files. After interruption rerun the wrapper before allowing readers. If refreshing fails, keep the previous outputs and inspect the environment, disk space and feed availability. Never use a stale graph to renew a route observation.

Run `bash apps/tg-bot/test/refresh-roads.sh` for an offline integration check using a fresh existing extract, an isolated temporary home and the same dependency environment. This checks missing input, rebuilding and unchanged repeats without touching active datasets.

## Run one batch

Send a JSON object through stdin. Supply longitude before latitude, radius in metres and an empty array when there are no beaches. Set office to null to omit it. Pass an optional `gyms` array of public club points. Omit it or use an empty array when no gyms are configured. This example uses public coordinates.

```bash
"$python" apps/tg-bot/scripts/roads.py <<'JSON'
{"office":[2.17,41.39],"beaches":[[2.19,41.38],[2.21,41.39]],"gyms":[[2.15,41.4],[2.18,41.38]],"origins":[{"lon":2.11,"lat":41.55,"radius":150}]}
JSON
```

The output array follows the input order. Each available destination has a lower and upper estimate in minutes and a path of at most 80 longitude/latitude pairs. An empty path means there is no suitable line to display. Missing destinations mean unknown. Ignore a failed batch. Discard estimates after seven days and refresh earlier when destinations, identity or origin evidence change. Never copy them into measured commute columns.

- The graph spans 1.65–2.65° E and 41.15–41.78° N. Only the largest strongly connected road component is used. Origins and destinations must snap within 400 m to a local road vertex. An origin uncertainty above 3 km yields no estimate.
- The model respects way direction, roundabouts, road class and common motor vehicle access tags. It omits conditional access, private driveways and parking aisles. It does not evaluate turn restrictions, every barrier, closures, live traffic, parking availability or tolls. Never use these lines for navigation.
- Reverse shortest paths estimate travel **from** each origin. The catalog uses `nearest: true` to choose each home’s closest listed bathing point by great-circle distance before routing. This returns the selected index and distance even when the point cannot be routed. The low-level batch without that option uses the fastest reachable road endpoint. Access walking time is added after selection. The resulting line is simplified and rounded. Office lines stop at least 1 km away with a margin for rounding. A chord crossing that area truncates the line.
- For a nonempty gym list, `nearestGym` identifies the closest club by its zero-based input index and great-circle distance in kilometres rounded to two decimals. The unrounded distance selects the club, with ties going to the first point. Only this club can supply the `gym` travel band and road path. If routing fails, keep the selected place and leave its trip unknown. Beach selection flags do not affect gyms.
- Effective road speeds range from 10 to 85 km/h with lower numeric limits respected. The planning band scales driving minutes by 0.9–1.6, adds 2–7 minutes of overhead and allows 75 m/min for walking from snapped points. Each kilometre of uncertainty widens the band by five minutes below and about seven above. These assumptions are uncalibrated. A broad range calls for a separate route check.

Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Retain attribution when presenting the routes.
