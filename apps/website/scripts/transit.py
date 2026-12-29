"""Rebuild Barcelona metro tracks from a local Geofabrik Catalonia extract."""
from pathlib import Path
import json
import re
import sys

import osmium as osm

pbf = sys.argv[1]
# Use one direction per line to avoid drawing parallel tracks as two routes.
# Route relations carry the ordered stops and actual track geometry.
relations = osm.FileProcessor(pbf, osm.osm.RELATION).with_filter(
    osm.filter.TagFilter(("route", "subway"))
)
stamp = relations.header.get("osmosis_replication_timestamp")
lines = {}
for rel in relations:
    ref = rel.tags.get("ref", "")
    if not re.fullmatch(r"L(?:[1-8]|9[NS]|10[NS]|11|12)", ref):
        continue
    if ref in lines and lines[ref]["relation"] < rel.id:
        continue
    tracks = [m.ref for m in rel.members if m.type == "w" and m.role == ""]
    stops = [m.ref for m in rel.members if m.type == "n" and m.role == "stop"]
    lines[ref] = dict(name=ref, color=rel.tags["colour"], relation=rel.id,
                      stops=stops, tracks=tracks)

track_ids = {way for r in lines.values() for way in r["tracks"]}
stop_ids = {stop for r in lines.values() for stop in r["stops"]}
ways = osm.FileProcessor(pbf, osm.osm.WAY).with_filter(osm.filter.IdFilter(track_ids))
tracks = {way.id: [node.ref for node in way.nodes] for way in ways}
node_ids = stop_ids.union(*tracks.values())
points, stations = {}, {}
nodes = osm.FileProcessor(pbf, osm.osm.NODE).with_filter(osm.filter.IdFilter(node_ids))
for node in nodes:
    lon, lat = round(node.location.lon, 6), round(node.location.lat, 6)
    points[node.id] = (lon, lat)
    if node.id in stop_ids:
        name = node.tags.get("name:ca") or node.tags.get("name")
        stations[node.id] = dict(name=name, lon=lon, lat=lat)

def order(line):
    return int(re.search(r"\d+", line).group()), line

network = []
for key in sorted(lines, key=order):
    route = lines[key]
    route["stations"] = [stations[n] for n in route.pop("stops")]
    paths = []
    for way in route.pop("tracks"):
        path = [points[node] for node in tracks[way]]
        if paths and paths[-1][-1] == path[-1]:
            path.reverse()
        if paths and paths[-1][-1] == path[0]:
            paths[-1].extend(path[1:])
        else:
            paths.append(path)
    # Trim service tracks that extend beyond the passenger terminals.
    if len(paths) != 1:
        raise ValueError(f"{key} route is disconnected")
    stops = [(s["lon"], s["lat"]) for s in route["stations"]]
    positions = [paths[0].index(point) for point in stops]
    if positions != sorted(set(positions)) or len(stops) < 2:
        raise ValueError(f"{key} station order differs from mapped route")
    route["paths"] = [paths[0][positions[0]:positions[-1] + 1]]
    network.append(route)
    print(key, len(paths), len(route["stations"]), sum(not s["name"] for s in route["stations"]))
if not stamp or len(network) != 14:
    raise ValueError("Check route coverage and extract version")
data = dict(source="© OpenStreetMap contributors · ODbL 1.0 · Geofabrik Catalonia " + stamp, lines=network)
out = Path(__file__).resolve().parents[1] / "atlas/assets/transit.json"
out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
