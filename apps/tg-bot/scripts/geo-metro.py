"""Prepare the optional Barcelona metro gazetteer from a local Geofabrik OSM extract."""
import json
import os
from pathlib import Path
import sys

import osmium as osm
from shapely import STRtree, from_wkb
from shapely.geometry import Point, Polygon

os.umask(0o077)
root = Path(sys.argv[1])
source = str(root / "catalonia.osm.pbf")
factory = osm.geom.WKBFactory()
areas, names, beaches = [], [], []
localities = []
routes = []
addresses = []
# Keep only the metropolitan study region. Resolve municipalities by polygon coverage.
def nearby(x, y):
    return 1.65 < x < 2.65 and 41.16 < y < 41.74

data = osm.FileProcessor(source).with_locations().with_areas(
    osm.filter.TagFilter(("boundary", "administrative"), ("natural", "beach"))
).with_filter(osm.filter.KeyFilter("place", "addr:housenumber", "highway", "natural", "boundary"))
stamp = data.header.get("osmosis_replication_timestamp")
if not stamp:
    raise ValueError("Missing OSM edition")
for item in data:
    t = item.tags
    name = t.get("name:ca") or t.get("name")
    if item.is_node() and name and t.get("place") in {"neighbourhood", "suburb", "quarter"}:
        if item.location.valid() and nearby(item.location.lon, item.location.lat):
            localities.append((name, Point(item.location.lon, item.location.lat)))
    if item.is_area():
        if not name or not (t.get("natural") == "beach" or t.get("admin_level") in {"8", "9", "10"}):
            continue
        shape = from_wkb(bytes.fromhex(factory.create_multipolygon(item)))
        if not shape.is_valid or shape.is_empty:
            continue
        p = shape.representative_point()
        if not nearby(p.x, p.y):
            continue
        if t.get("natural") == "beach":
            beaches.append(dict(name=name, latitude=p.y, longitude=p.x, source="OSM " + stamp))
        elif t.get("boundary") == "administrative":
            if t.get("admin_level") == "8":
                areas.append(shape)
                names.append(name)
            else:
                localities.append((name, shape))
        continue
    number, street = t.get("addr:housenumber"), t.get("addr:street")
    road = name and item.is_way() and t.get("highway") in {
        "residential", "living_street", "primary", "secondary", "tertiary",
        "unclassified", "pedestrian", "service"
    }
    if not road and not (number and street):
        continue
    if item.is_node() and item.location.valid():
        xy = [(item.location.lon, item.location.lat)]
    elif item.is_way():
        xy = [(n.lon, n.lat) for n in item.nodes if n.location.valid()]
    else:
        continue
    if not xy or not nearby(*xy[0]):
        continue
    if road:
        for x, y in (xy[0], xy[-1]):
            routes.append((name, x, y))
    if street and number:
        if item.is_node():
            p = Point(*xy[0])
        elif len(xy) >= 4 and xy[0] == xy[-1] and t.get("building"):
            shape = Polygon(xy)
            if not shape.is_valid:
                continue
            p = shape.representative_point()
        else:
            continue
        addresses.append((street, number, p.x, p.y))

tree = STRtree(areas)
def municipality(x, y):
    hits = tree.query(Point(x, y), predicate="within")
    if len(hits) == 1:
        return names[hits[0]]

def row(city, street, number, x, y):
    return json.dumps([city, street, number, x, y], ensure_ascii=False) + "\n"

if len(areas) < 10 or "Barcelona" not in names:
    raise ValueError("Missing municipal boundaries")
zones = []
for name, shape in localities:
    p = shape.representative_point()
    city = municipality(p.x, p.y)
    if city and city != "Barcelona":
        zones.append([city, name, *shape.bounds])
with (root / "metro.new").open("w") as out:
    out.write(json.dumps({"osm": stamp, "zones": zones}) + "\n")
    for city, geom in zip(names, areas):
        x1, y1, x2, y2 = geom.bounds
        for x, y in [(x1, y1), (x2, y2)]:
            out.write(row(city, "", "", x, y))
    for street, number, x, y in addresses:
        city = municipality(x, y)
        if city and city != "Barcelona":
            out.write(row(city, street, number, x, y))
    for street, x, y in routes:
        city = municipality(x, y)
        if city and city != "Barcelona":
            out.write(row(city, street, "", x, y))
(root / "metro.new").replace(root / "metro.jsonl")
(root / "beaches.json").write_text(json.dumps(beaches, ensure_ascii=False))
print(len(areas), "municipalities,", len(addresses), "address candidates,", len(beaches), "beaches")
