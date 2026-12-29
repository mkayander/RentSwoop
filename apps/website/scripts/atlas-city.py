"""Rebuild Atlas's local 5 km tiles from a public Geofabrik Catalonia extract.

Run scripts/atlas-city.py PATH/TO/catalonia.osm.pbf with the road guide's
Python environment. No private geocoding cache or listing data is read.
"""

from collections import defaultdict
from gzip import compress
import json
from pathlib import Path
import sys

import numpy as np
import osmium as osm
import shapely as geo

SIZE = 5000
REGION = geo.box(-30000, -15000, 15000, 25000)
OUTPUT = Path(__file__).resolve().parents[1] / "atlas/assets/metro-city"
KEYS = ("building", "natural", "highway", "landuse", "leisure", "railway", "waterway")
HOUSE, WATER, ROAD, GREEN, LAND = range(5)


def classify(item):
    tags = item.tags
    natural = tags.get("natural")
    if item.is_way():
        if natural == "coastline":
            return WATER, "coast"
        if tags.get("tunnel", "no") != "no" or tags.get("area") == "yes":
            return
        highway = tags.get("highway", "").removesuffix("_link")
        if highway in ("motorway", "trunk", "primary", "secondary", "tertiary"):
            return ROAD, highway
        if highway in ("residential", "unclassified", "living_street", "pedestrian"):
            return ROAD, "minor"
        if highway in ("path", "footway", "steps", "cycleway", "track", "service"):
            return ROAD, "path"
        if tags.get("railway") in ("rail", "light_rail", "tram"):
            return ROAD, "rail"
        return
    if tags.get("building", "no") not in ("no", "roof", "construction", "ruins"):
        # The renderer exaggerates these heights slightly, as in the original miniature.
        for key, factor in (("height", 1), ("building:levels", 3.6)):
            value = tags.get(key)
            if not value:
                continue
            try:
                height = float(value.rstrip(" m").replace(",", ".")) * factor
                if 0 < height <= 200:
                    return HOUSE, max(4, round(height))
            except ValueError:
                pass
        return HOUSE, 6
    leisure = tags.get("leisure")
    landuse = tags.get("landuse")
    if natural == "water" or tags.get("waterway") in ("riverbank", "dock"):
        return WATER, "dock" if tags.get("waterway") == "dock" else "lake"
    if natural in ("beach", "sand"):
        return GREEN, "sand"
    if natural in ("wood", "scrub") or landuse == "forest":
        return GREEN, "wood"
    if (
        leisure in ("park", "garden", "golf_course")
        or natural == "grassland"
        or landuse in (
            "grass", "meadow", "recreation_ground", "village_green", "allotments", "orchard"
        )
    ):
        return GREEN, "grass"
    if leisure in ("pitch", "playground", "stadium"):
        return LAND, leisure


def encode(shape, kind):
    if shape.geom_type == "LineString":
        points = geo.get_coordinates(shape).round().astype(int).ravel().tolist()
        return [kind, points] if len(points) >= 4 else None
    rings = [
        geo.get_coordinates(ring)[:-1].round().astype(int).ravel().tolist()
        for ring in geo.get_rings(shape)
    ]
    return [kind, *rings] if rings and min(map(len, rings)) >= 6 else None


def distinct_buildings(houses):
    # A closed way can be tagged as a building along with its relation.
    # After orienting rings, normalize start points and retain the tallest.
    def key(ring):
        start = min(range(0, len(ring), 2), key=lambda i: (ring[i], ring[i + 1]))
        return tuple(ring[start:] + ring[:start])

    unique = {}
    for height, outer, *holes in houses:
        footprint = (key(outer), *sorted(map(key, holes)))
        unique[footprint] = max(height, unique.get(footprint, 0))
    return [[height, *rings] for rings, height in unique.items()]


def distribute(tiles, bounds, layer, kind, shapes):
    # Clip only the ground drawing. Buildings remain whole and have a single
    # owner, even when a facade crosses into a neighboring tile.
    if not len(shapes):
        return
    shapes = geo.get_parts(shapes)
    if layer == ROAD:
        shapes = shapes[geo.length(shapes) > (14 if kind == "path" else 1)]
    else:
        shapes = shapes[geo.area(shapes) > (22 if layer == HOUSE else 35)]
    if not len(shapes):
        return
    shapes = geo.simplify(shapes, 0.8 if layer == HOUSE else 1.8, preserve_topology=False)
    shapes = geo.set_precision(shapes, 1)
    shapes = geo.get_parts(shapes)
    shapes = shapes[~geo.is_empty(shapes)]
    if layer == HOUSE:
        boxes = geo.bounds(shapes)
        centers = ((boxes[:, :2] + boxes[:, 2:]) // (2 * SIZE)).astype(int)
        for key, shape in zip(centers, geo.orient_polygons(shapes)):
            tile = tiles.get(tuple(key))
            if tile is not None:
                record = encode(shape, kind)
                if record:
                    tile[layer].append(record)
        return
    tree = geo.STRtree(shapes)
    for key, tile in tiles.items():
        # Include a small gutter for wide road strokes at shared edges.
        x, z = bounds[key]
        pad = 0 if kind == "ocean" else 25
        extent = (x - pad, z - pad, x + SIZE + pad, z + SIZE + pad)
        batch = shapes[np.sort(tree.query(geo.box(*extent)))]
        if not len(batch):
            continue
        clipped = geo.get_parts(geo.clip_by_rect(batch, *extent))
        for shape in clipped:
            if shape.is_empty:
                continue
            record = encode(shape, kind)
            if record:
                tile[layer].append(record)


def project(x, y):
    return (x - 2.19) * 83500, (41.395 - y) * 111200


def build(path):
    bounds = {(x, z): (x * SIZE, z * SIZE) for x in range(-6, 3) for z in range(-3, 5)}
    tiles = {key: [[] for _ in range(5)] for key in bounds}
    factory = osm.geom.WKBFactory()
    reader = (
        osm.FileProcessor(path)
        .with_areas(osm.filter.KeyFilter(*KEYS))
        .with_filter(osm.filter.EntityFilter(osm.osm.WAY | osm.osm.AREA))
        .with_filter(osm.filter.KeyFilter(*KEYS))
    )
    print("OSM timestamp", reader.header.get("osmosis_replication_timestamp"), flush=True)
    records = defaultdict(list)
    for item in reader:
        key = classify(item)
        if key is None:
            continue
        try:
            if item.is_way():
                data = factory.create_linestring(item)
            else:
                data = factory.create_multipolygon(item)
        except RuntimeError:
            continue
        records[key].append(bytes.fromhex(data))

    print("Filtered", sum(map(len, records.values())), "source features", flush=True)
    if (WATER, "coast") not in records:
        raise ValueError("Missing Catalonia shoreline")
    while records:
        (layer, kind), data = records.popitem()
        shapes = geo.from_wkb(data)
        # Reject distant features by bounds before projecting the coordinates.
        shapes = shapes[geo.intersects(shapes, geo.box(1.82, 41.16, 2.38, 41.54))]
        shapes = geo.transform(shapes, project, interleaved=False)
        if kind == "coast":
            # Join the actual shoreline to the frame, preserving port islands.
            # A known offshore point identifies which side is the Mediterranean.
            edges = geo.union_all([REGION.boundary, *shapes])
            parts = geo.get_parts(geo.polygonize(geo.get_parts(edges)))
            sea, = [p for p in parts if p.contains(geo.Point(9000, 5000))]
            if not 800e6 < sea.area < 840e6 or sea.contains(geo.Point(0, 0)):
                raise ValueError("Check coastline continuity")
            shapes = [sea]
            kind = "ocean"
        distribute(tiles, bounds, layer, kind, shapes)

    for tile in tiles.values():
        tile[HOUSE] = distinct_buildings(tile[HOUSE])
    counts = [sum(len(tile[i]) for tile in tiles.values()) for i in range(5)]
    print("Buildings, water, roads, green, land:", counts, flush=True)
    if counts[HOUSE] < 150000 or counts[ROAD] < 120000 or counts[GREEN] < 12000:
        raise ValueError("Missing OSM coverage")
    for key in ((0, -2), (1, -2), (-1, 0), (-4, 2)):
        if len(tiles[key][HOUSE]) < 2000 or len(tiles[key][ROAD]) < 1000:
            raise ValueError(f"Missing city detail at {key}")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for (x, z), tile in tiles.items():
        tile[WATER].sort(key=lambda obj: obj[0] != "ocean")
        raw = json.dumps(tile, separators=(",", ":")).encode()
        (OUTPUT / f"{x}_{z}.json.gz").write_bytes(compress(raw, compresslevel=9, mtime=0))


if __name__ == "__main__":
    build(sys.argv[1])
