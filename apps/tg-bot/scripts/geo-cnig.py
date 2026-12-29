"""Extract offline CartoCiudad doors from local Overture 2026-12-16 address parquet.
Source: scne.es CC BY 4.0 via OpenAddresses, https://docs.overturemaps.org/attribution/
Source partition URL, concatenating both lines:
https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/2026-12-16.0/theme=addresses/type=address/
part-00039-f86f57a5-f0d1-57c7-a8f5-7a8a8a18019d-c000.zstd.parquet
Expected output SHA-256 3e0ff2ef412e4f9ed7d379f6ab1d822c1041a93ce7e70bb7852665f194ecc960.
Install as ~/.config/rentswoop/geo/cnig.jsonl only after validation. The geocoder
checks the pinned edition and consults it only for missing doors or streets.
Run python geo-cnig.py source.parquet new-cnig.jsonl with pyarrow 27.0.
No requests or listing inputs. The output is exclusively public mapping data.
"""
import json
import os
import re
import struct
import sys
import pyarrow.parquet as pq

os.umask(0o077)
source = pq.ParquetFile(sys.argv[1])
groups = []
for i in range(source.num_row_groups):
    group = source.metadata.row_group(i)
    bounds = {}
    for j in range(group.num_columns):
        col = group.column(j)
        if col.path_in_schema.startswith("bbox."):
            bounds[col.path_in_schema] = col.statistics
    if (bounds["bbox.xmin"].min < 2.65 and bounds["bbox.xmax"].max > 1.65
            and bounds["bbox.ymin"].min < 41.74 and bounds["bbox.ymax"].max > 41.16):
        groups.append(i)

columns = ["street", "number", "unit", "country", "postcode", "address_levels",
           "geometry", "sources.list.element.dataset", "sources.list.element.license"]
seen = set()
with open(sys.argv[2], "x", encoding="utf-8") as out:
    for batch in source.iter_batches(row_groups=groups, columns=columns):
        for row in batch.to_pylist():
            if row["country"] != "ES" or row["unit"] or not row["street"]:
                continue
            if row["sources"] != [{"dataset": "es/countrywide", "license": "CC-BY-4.0"}]:
                continue
            if not re.fullmatch("08[0-9]{3}", row["postcode"] or ""):
                continue
            if not re.fullmatch("[1-9][0-9]{0,3}[a-zA-Z]?", row["number"] or ""):
                continue
            levels = row["address_levels"]
            if not levels or len(levels) != 1 or not levels[0]["value"]:
                continue
            geom = row["geometry"]
            if not geom or len(geom) != 21 or geom[:5] != b"\x01\x01\x00\x00\x00":
                continue
            x, y = struct.unpack("<dd", geom[5:])
            if not (1.65 < x < 2.65 and 41.16 < y < 41.74):
                continue
            key = (levels[0]["value"], row["street"], row["number"], x, y, row["postcode"])
            if key not in seen:
                out.write(json.dumps(key, ensure_ascii=False, separators=(",", ":")) + "\n")
                seen.add(key)
print(len(seen), "public address points")
