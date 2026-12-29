"""Offline Catalonia OSM driving estimates. No trip data is written to the cache."""
from array import array
from datetime import datetime
import heapq
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import time

import numpy as np
import osmium
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

GEO = Path.home() / ".config" / "rentswoop" / "geo"
PBF = GEO / "catalonia.osm.pbf"
CACHE = GEO / "metro-drive-v1.npz"
# Local equirectangular approximation, metres per degree.
SCALE = np.array([83300.0, 111100.0])
SPEEDS = {
    "motorway": 85, "trunk": 65, "primary": 40, "secondary": 35,
    "tertiary": 30, "residential": 22, "unclassified": 25,
    "living_street": 10, "service": 12,
}
MAX_SNAP = 400
MASK_METRES = 1050


def rules(tags):
    highway = tags.get("highway", "")
    kind = highway.removesuffix("_link")
    if kind not in SPEEDS or tags.get("area") == "yes":
        return None
    if tags.get("service") in ("parking_aisle", "driveway", "emergency_access"):
        return None
    access = ("motorcar", "motor_vehicle", "vehicle", "access")
    # Skip ambiguous restrictions instead of assuming through access.
    for field in access:
        if tags.get(field + ":conditional") or tags.get(field + ":forward") or tags.get(field + ":backward"):
            return None
    permission = next((tags.get(k) for k in access if tags.get(k)), "yes")
    if permission not in ("yes", "permissive", "designated"):
        return None
    if tags.get("oneway:conditional"):
        return None
    default = "yes" if kind == "motorway" or tags.get("junction") == "roundabout" else "no"
    direction = tags.get("oneway:motorcar") or tags.get("oneway:motor_vehicle") or tags.get("oneway", default)
    if direction not in ("yes", "true", "1", "no", "false", "0", "-1"):
        return None
    speed = SPEEDS[kind]
    if highway.endswith("_link"):
        speed = min(speed, 30)
    for field in ("maxspeed", "maxspeed:forward", "maxspeed:backward"):
        value = tags.get(field, "")
        if re.fullmatch(r"[1-9]\d{0,2}", value):
            speed = min(speed, int(value))
    return (speed, direction != "-1", direction in ("no", "false", "0", "-1"),
            kind not in ("motorway", "trunk") and not highway.endswith("_link"))


class Roads(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ids = {}
        self.coords = array("d")
        self.starts = array("i")
        self.ends = array("i")
        self.speeds = array("B")
        self.local = bytearray()

    def edge(self, start, end, speed):
        self.starts.append(start)
        self.ends.append(end)
        self.speeds.append(speed)

    def way(self, way):
        if "highway" not in way.tags:
            return
        profile = rules(way.tags)
        if not profile:
            return
        speed, forward, backward, local = profile
        last = None
        for node in way.nodes:
            if not node.location.valid() or not in_bounds(node.lon, node.lat):
                last = None
                continue
            index = self.ids.get(node.ref)
            if index is None:
                index = len(self.ids)
                self.ids[node.ref] = index
                self.coords.extend((node.lon, node.lat))
                self.local.append(0)
            if local:
                self.local[index] = 1
            if last is not None and last != index:
                if forward:
                    self.edge(last, index, speed)
                if backward:
                    self.edge(index, last, speed)
            last = index

    def graph(self):
        points = np.asarray(self.coords).reshape(-1, 2)
        n = len(points)
        starts, ends = np.asarray(self.starts), np.asarray(self.ends)
        lengths = np.linalg.norm((points[starts] - points[ends]) * SCALE, axis=1)
        seconds = np.maximum(0.01, lengths * 3.6 / np.asarray(self.speeds))
        # Parallel ways sharing a pair of vertices are alternatives, never summed.
        pairs = starts.astype(np.int64) * n + ends
        order = np.lexsort((seconds, pairs))
        keep = order[np.r_[True, np.diff(pairs[order]) != 0]]
        graph = csr_matrix((seconds[keep], (starts[keep], ends[keep])), shape=(n, n))
        _, labels = connected_components(graph, connection="strong")
        connected = labels == np.bincount(labels).argmax()
        graph = graph[connected][:, connected]
        return points[connected], np.asarray(self.local, dtype=bool)[connected], graph


def graph_cache():
    stat = PBF.stat()
    with osmium.io.Reader(str(PBF)) as reader:
        timestamp = reader.header().get("osmosis_replication_timestamp")
    extracted = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).timestamp()
    if not 0 <= time.time() - extracted <= 30 * 86400:
        raise ValueError("Refresh the OSM extract")
    stamp = [stat.st_size, stat.st_mtime_ns, int(extracted)]
    if CACHE.exists():
        with np.load(CACHE, allow_pickle=False) as data:
            if data["stamp"].tolist() == stamp:
                points = data["points"]
                matrix = csr_matrix((data["seconds"], data["indices"], data["offsets"]),
                                    shape=(len(points), len(points)))
                return points, data["local"], matrix
    roads = Roads()
    roads.apply_file(str(PBF), locations=True, idx="flex_mem")
    points, local, matrix = roads.graph()
    with tempfile.NamedTemporaryFile(dir=GEO, delete=False) as out:
        np.savez(out, stamp=stamp, points=points, local=local,
                 seconds=matrix.data, indices=matrix.indices, offsets=matrix.indptr)
    os.replace(out.name, CACHE)
    return points, local, matrix


def in_bounds(lon, lat):
    return 1.65 <= lon <= 2.65 and 41.15 <= lat <= 41.78


def valid_number(x):
    return type(x) in (float, int) and math.isfinite(x)


def segment_distance(a, b, points):
    v = b - a
    t = np.clip((points - a) @ v / max(v @ v, 1e-10), 0, 1)
    return np.linalg.norm(points - a - t[:, None] * v, axis=1)


def simplify(path, office=None):
    if len(path) < 2:
        return []
    xy = path * SCALE
    if office is not None:
        # Truncate on first approach. Also withhold the last kilometre by
        # road, even if a large snap offset puts the destination farther away.
        along = np.cumsum(np.linalg.norm(np.diff(xy, axis=0), axis=1)[::-1])[::-1]
        near = np.flatnonzero((along < MASK_METRES) |
                              (np.linalg.norm(xy[:-1] - office * SCALE, axis=1) < MASK_METRES))
        if len(near):
            xy = xy[:near[0]]
        else:
            xy = xy[:-1]
    if len(xy) < 2:
        return []
    # Retain sharp turns first, with a hard point budget.
    pending = []
    keep = {0, len(xy) - 1}

    def split(start, end):
        if end - start <= 1:
            return
        distance = segment_distance(xy[start], xy[end], xy[start + 1:end])
        peak = int(distance.argmax())
        if distance[peak] > 15:
            heapq.heappush(pending, (-distance[peak], start, end, start + peak + 1))

    split(0, len(xy) - 1)
    while pending and len(keep) < 80:
        _, start, end, middle = heapq.heappop(pending)
        keep.add(middle)
        split(start, middle)
        split(middle, end)
    reduced = xy[sorted(keep)]
    if office is not None:
        # A chord across a bend could cross the exclusion even when both
        # endpoints are safe. Stop before any such segment.
        a = reduced[:-1] - office * SCALE
        v = np.diff(reduced, axis=0)
        t = np.clip(-(a * v).sum(axis=1) / np.maximum((v * v).sum(axis=1), 1e-10), 0, 1)
        unsafe = np.flatnonzero(np.linalg.norm(a + t[:, None] * v, axis=1) < MASK_METRES)
        if len(unsafe):
            reduced = reduced[:unsafe[0] + 1]
    return np.round(reduced / SCALE, 4).tolist() if len(reduced) > 1 else []


def estimates(request, graph):
    points, local, matrix = graph
    origins = request["origins"]
    beaches = request["beaches"]
    gyms = request.get("gyms", [])
    if any(not isinstance(items, list) or len(items) > 2000 for items in (origins, beaches, gyms)):
        raise ValueError("Invalid batch")
    indices = np.flatnonzero(local)
    tree = cKDTree(points[indices] * SCALE)

    def valid_point(point):
        return (isinstance(point, list) and len(point) == 2 and all(map(valid_number, point))
                and in_bounds(*point))

    def snap(point):
        if not valid_point(point):
            return None
        dist, index = tree.query(np.array(point) * SCALE, distance_upper_bound=MAX_SNAP)
        if not math.isfinite(dist):
            return None
        return int(indices[index]), float(dist)

    starts = [snap([origin.get("lon"), origin.get("lat")]) for origin in origins]
    results = [{} for _ in origins]
    reverse = matrix.transpose().tocsr()

    def nearest_groups(sites, field, precision):
        if not sites or not all(map(valid_point, sites)):
            raise ValueError("Invalid destinations")
        # Choose the public point before snapping. If it cannot be routed,
        # retain its identity without substituting a farther facility's time.
        groups = {}
        lon, lat = np.radians(sites).T
        for i, origin in enumerate(origins):
            x, y = np.radians([origin["lon"], origin["lat"]])
            h = np.sin((lat-y)/2)**2 + np.cos(y)*np.cos(lat)*np.sin((lon-x)/2)**2
            j = int(h.argmin())
            km = 12742 * math.asin(math.sqrt(h[j]))
            results[i][field] = dict(index=j, km=round(km, precision))
            groups.setdefault(j, []).append(i)
        return groups

    groups = nearest_groups(beaches, "nearest", 1) if request.get("nearest") else {}
    jobs = [("office", [request["office"]], range(len(starts)))]
    if not groups or request.get("compare"):
        jobs.append(("fastest" if groups else "beach", beaches, range(len(starts))))
    jobs.extend(("beach", [beaches[j]], members) for j, members in groups.items())
    if gyms:
        for j, members in nearest_groups(gyms, "nearestGym", 2).items():
            jobs.append(("gym", [gyms[j]], members))
    for name, candidates, members in jobs:
        destinations = {}
        for candidate in candidates:
            endpoint = snap(candidate)
            if endpoint:
                node, distance = endpoint
                destinations[node] = min(distance, destinations.get(node, math.inf))
        if not destinations:
            continue
        seconds, previous, nearest = dijkstra(
            reverse, indices=list(destinations), min_only=True, return_predecessors=True)
        for i in members:
            origin, start, result = origins[i], starts[i], results[i]
            radius = origin.get("radius")
            if start is None or not valid_number(radius) or not 0 <= radius <= 3000:
                continue
            node, gap = start
            target = int(nearest[node])
            if not math.isfinite(seconds[node]) or target not in destinations:
                continue
            if name == "fastest":
                result["different"] = snap(beaches[result["nearest"]["index"]]) != (target, destinations[target])
                continue
            # Effective road speeds already allow for urban junctions. Widen
            # the band for origin error, peak traffic and access on foot.
            drive = seconds[node] / 60
            access = (gap + destinations[target]) / 75
            low = max(1, math.floor(0.9 * drive + access + 2 - radius / 200))
            high = math.ceil(1.6 * drive + access + 7 + radius / 150)
            if high > 360:
                continue
            route = [node]
            while node != target and len(route) < 20000:
                node = int(previous[node])
                if node < 0:
                    break
                route.append(node)
            if node != target:
                continue
            mask = np.array(request["office"]) if name == "office" else None
            result[name] = dict(low=low, high=high, path=simplify(points[route], mask))
    return results


def main():
    if sys.argv[1:] == ["--build"]:
        points, local, matrix = graph_cache()
        print(json.dumps({"nodes": len(points), "edges": matrix.nnz, "snap": int(local.sum())}))
        return
    if len(sys.argv) != 1:
        raise ValueError("Unexpected arguments")
    raw = sys.stdin.buffer.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError("Oversized input")
    print(json.dumps(estimates(json.loads(raw), graph_cache()), allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Road estimates unavailable. Check the input and the local OSM extract.")
