# Monitored bathing beaches near Barcelona

RentSwoop pairs the [Catalan Water Agency (ACA) annual bathing report for 2026](https://aca.gencat.cat/web/.content/10_ACA/J_Publicacions/07-estudis-informes/2026-qualitat-anual-bany.pdf) with [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) beach and municipal polygons from the [Geofabrik Catalonia extract](https://download.geofabrik.de/europe/spain/cataluna/). Coordinates represent points on beach polygons. Sampling stations, parking places and entrances may be elsewhere. Retain the source labels and OSM attribution. Review ODbL obligations before redistributing derived databases.

The 28 December 2026 extract produced 44 destinations from Cubelles to Sant Pol de Mar. This is a conservative subset of the coast. Annual classification cannot confirm today's water quality, closures, beach flags, public access or wheelchair accessibility. Check [PlatgesCat](https://platgescat.aca.gencat.cat/platgescat/) and local notices before visiting.

The [shared catalog](sites.md) ships in Git. The steps below produce a candidate for a reviewed update. They are optional for ordinary enrichment.

## Rebuild

Prepare the [local road environment and graph](roads.md) first. After refreshing the road data, run these commands from the repository root.

```bash
geo="$HOME/.config/rentswoop/geo"
python="$geo/road-env/bin/python"
"$python" -m pip install pypdf==7.4.2
"$python" apps/tg-bot/test/bathing_test.py
"$python" apps/tg-bot/scripts/bathing.py "$geo"
```

The tests use synthetic data offline. The builder downloads only the public ACA PDF. It reads the local Catalonia PBF and road graph, then atomically writes a private `bathing.json` array with name, longitude, latitude and source. A failed download, unexpected report edition or major coverage loss leaves the previous file intact. Check the edition before using old results. The separate `beaches.json` includes unverified OSM features and is unsuitable for this purpose.

## Review a new edition

Check the [ACA publication page](https://aca.gencat.cat/ca/laigua/estat-del-medi-hidric/qualitat-de-les-aiguees-de-bany/) each season. Update the report link, edition, page range and source label in [bathing.py](../../apps/tg-bot/scripts/bathing.py) together. Verify the following before promoting a new cache.

- The 2026 coastal tables on PDF pages 16–18 supply only rows graded `Excel·lent`. A grouped beach requires every mapped sector to qualify.
- Reviewed coastal longitude windows distinguish repeated names. The join compares normalized municipality and site names with explicit aliases. Inspect changed polygons and sector boundaries when updating the aliases.
- OSM polygons with recorded restrictions such as private access, prohibited swimming, conditional access or entry fees are excluded. The representative point lies within the corresponding municipality and within 400 metres in a straight line of a local road graph node. For multiple matching polygons the closest to a road wins. This proximity check does not verify a pedestrian path.
