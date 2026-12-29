"""Cross-check named OSM beach polygons against ACA annual coastal bathing sites."""
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unicodedata
from urllib.request import urlopen

import numpy as np
import osmium as osm
from pypdf import PdfReader
from scipy.spatial import cKDTree
from shapely import from_wkb

REPORT = "https://aca.gencat.cat/web/.content/10_ACA/J_Publicacions/07-estudis-informes/2026-qualitat-anual-bany.pdf"

# Reviewed coastal longitude windows disambiguate repeated names across municipalities.
# Only exact municipality + site matches within these windows qualify.
TOWNS = (
    (1.65, 1.682, "Cubelles"),
    (1.683, 1.747, "Vilanova i la Geltrú"),
    (1.75, 1.925, "Sitges"),
    (1.93, 2.01, "Castelldefels"),
    (2.01, 2.043, "Gavà"),
    (2.044, 2.072, "Viladecans"),
    (2.09, 2.103, "El Prat de Llobregat"),
    (2.185, 2.22, "Barcelona"),
    (2.24, 2.265, "Badalona"),
    (2.30, 2.33, "El Masnou"),
    (2.35, 2.375, "Premià de Mar"),
    (2.38, 2.405, "Vilassar de Mar"),
    (2.435, 2.464, "Mataró"),
    (2.52, 2.526, "Caldes d'Estrac"),
    (2.533, 2.567, "Arenys de Mar"),
    (2.595, 2.63, "St Pol de Mar"),
)

# Each corresponding ACA sector has to qualify for grouped polygons.
SECTORS = {
    ("Cubelles", "Llarga de Cubelles"): ["Llarga"],
    ("Sitges", "de Garraf"): ["del Garraf"],
    ("Castelldefels", "de Castelldefels"): [
        "de la Pineda", "de les Lluminetes", "del Baixador 1", "del Baixador 2"
    ],
    ("Gavà", "de Gavà"): ["de Gavà 1", "de Gavà 2"],
    ("Viladecans", "del Remolar"): ["del Remolar – Pineda de cal Francès"],
    ("Viladecans", "de la Murtra"): ["de la Murtra –la Pineda"],
    ("El Prat de Llobregat", "de Can Camins"): ["del Prat (can Camins)"],
    ("Badalona", "del Coco"): ["de Coco"],
    ("Badalona", "del Cristall"): ["de Cristall"],
    ("El Masnou", "d'Ocata"): ["d'Ocata, 1", "d'Ocata, 2"],
}


def normalize(value):
    return " ".join(re.findall("[a-z0-9]+", unicodedata.normalize("NFKD", value.casefold())
                               .encode("ascii", "ignore").decode()))


def official_sites():
    with urlopen(REPORT, timeout=60) as response:
        raw = response.read(15_000_001)
    if len(raw) > 15_000_000 or not raw.startswith(b"%PDF"):
        raise ValueError("Invalid ACA report")
    report = PdfReader(io.BytesIO(raw))
    lines = [line.strip() for i in (15, 16, 17)
             for line in report.pages[i].extract_text().splitlines()]
    return classify(lines)


def classify(lines):
    if not any("2026" in line for line in lines):
        raise ValueError("Unexpected ACA report edition")
    return {normalize(line.removesuffix("Excel·lent"))
            for line in lines if line.endswith("Excel·lent")}


def match(tags, lon, lat, sites):
    name = tags.get("name:ca") or tags.get("name", "")
    if not name.startswith("Platja ") or not 41.16 < lat < 41.74:
        return None
    if any(tags.get(k) not in (None, "yes", "public", "designated", "permissive")
           for k in ("access", "foot", "swimming", "bathing")):
        return None
    if any(tags.get(k) not in (None, "no") for k in (
        "fee", "seasonal", "disused", "construction", "access:conditional",
        "foot:conditional", "swimming:conditional", "military", "private"
    )):
        return None
    for west, east, town in TOWNS:
        if west < lon < east:
            base = name.removeprefix("Platja ")
            sectors = SECTORS.get((town, base), [base])
            if all(normalize(f"{town} {sector}") in sites for sector in sectors):
                return name, town.replace("St Pol", "Sant Pol")
    return None


def collect(root, sites):
    scale = np.array([83300, 111100])
    with np.load(root / "metro-drive-v1.npz", allow_pickle=False) as graph:
        roads = cKDTree(graph["points"][graph["local"]] * scale)
    filters = (("natural", "beach"), ("boundary", "administrative"))
    data = osm.FileProcessor(str(root / "catalonia.osm.pbf")).with_locations().with_areas(
        osm.filter.TagFilter(*filters)).with_filter(osm.filter.TagFilter(*filters))
    stamp = data.header.get("osmosis_replication_timestamp")[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", stamp):
        raise ValueError("Missing OSM edition")
    factory = osm.geom.WKBFactory()
    towns = {}
    polygons = []
    for item in data:
        if not item.is_area() or (item.tags.get("natural") != "beach" and item.tags.get("admin_level") != "8"):
            continue
        shape = from_wkb(bytes.fromhex(factory.create_multipolygon(item)))
        if not shape.is_valid or shape.is_empty:
            continue
        if item.tags.get("natural") == "beach":
            polygons.append((dict(item.tags), shape))
        elif item.tags.get("name"):
            towns[normalize(item.tags["name"])] = shape
    selected = {}
    for tags, shape in polygons:
        point = shape.representative_point()
        matched = match(tags, point.x, point.y, sites)
        if not matched:
            continue
        title, town = matched
        boundary = towns.get(normalize(town))
        if boundary is None:
            continue
        # Some polygons span multiple towns, e.g. Sitges and Castelldefels.
        clipped = shape.intersection(boundary)
        if clipped.area <= 0:
            continue
        point = clipped.representative_point()
        if not (1.65 < point.x < 2.65 and 41.16 < point.y < 41.74):
            continue
        name = title if title.endswith(" " + town) else f"{title} · {town}"
        distance = roads.query([point.x, point.y] * scale)[0]
        if distance < 400 and (name not in selected or distance < selected[name][0]):
            selected[name] = (distance, dict(
                name=name, longitude=round(point.x, 6), latitude=round(point.y, 6),
                source=f"ACA 2026 Excel·lent · © OpenStreetMap contributors {stamp}"))
    return sorted((entry for _, entry in selected.values()), key=lambda r: r["longitude"])


def main(root):
    rows = collect(root, official_sites())
    if len(rows) < 25 or not any("Barceloneta" in r["name"] for r in rows):
        raise ValueError("Unexpected coverage. Review the report and OSM edition")
    with tempfile.NamedTemporaryFile("w", dir=root, delete=False, encoding="utf-8") as out:
        json.dump(rows, out, ensure_ascii=False)
    os.replace(out.name, root / "bathing.json")
    print(f"Installed {len(rows)} named bathing destinations")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / ".config/rentswoop/geo")
