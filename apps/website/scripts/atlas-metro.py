"""Generate the private metropolitan overview from a local Geofabrik OSM extract."""
import json
from pathlib import Path
import sys
import osmium as osm
from shapely import from_wkb
from shapely.geometry import box, LineString

region = box(1.65, 41.16, 2.65, 41.74)
reader = osm.FileProcessor(sys.argv[1]).with_locations().with_areas(
    osm.filter.TagFilter(("boundary","administrative"))
).with_filter(osm.filter.KeyFilter("highway","boundary"))
factory = osm.geom.WKBFactory()
borders = []
roads = []
labels = []
cities = {"Barcelona","Badalona","Mataró","Sabadell","Terrassa","Granollers","Gavà","Castelldefels","Sant Cugat del Vallès","Martorell","Sitges","L'Hospitalet de Llobregat"}

def point(x,y):
    return [round((x-2.19)*83500),round((41.395-y)*111200)]

def lines(shape,closed):
    if shape.is_empty:
        return
    if hasattr(shape,"geoms"):
        for member in shape.geoms:
            lines(member,closed)
    elif shape.geom_type in ("Polygon","LineString"):
        coords = shape.exterior.coords if shape.geom_type=="Polygon" else shape.coords
        path = "M"+"L".join("%d %d"%tuple(point(x,y)) for x,y in coords)
        if closed:
            borders.append(path+"Z")
        elif shape.length>0.001:
            roads.append(path)

for item in reader:
    if item.is_area() and item.tags.get("admin_level")=="8":
        shape = from_wkb(bytes.fromhex(factory.create_multipolygon(item)))
        if not shape.is_valid or not shape.intersects(region):
            continue
        name = item.tags.get("name:ca") or item.tags.get("name")
        if name in cities:
            p = shape.representative_point()
            labels.append([name,*point(p.x,p.y)])
        lines(shape.intersection(region).simplify(.0008),True)
    if item.is_way() and item.tags.get("highway") in {"motorway","trunk"}:
        coords = [(n.lon,n.lat) for n in item.nodes if n.location.valid()]
        if len(coords)>1 and any(1.65<x<2.65 and 41.16<y<41.74 for x,y in coords):
            lines(LineString(coords).intersection(region).simplify(.0006),False)
if len(labels)<5 or len(borders)<50:
    raise ValueError("Missing OSM coverage")
data = dict(osm=reader.header.get("osmosis_replication_timestamp"),land="".join(borders),roads="".join(roads),labels=labels)
Path("atlas/assets/metro.json").write_text(json.dumps(data,ensure_ascii=False))
