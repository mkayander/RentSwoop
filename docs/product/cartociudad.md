# Optional CartoCiudad address supplement

[CartoCiudad](https://www.cartociudad.es/web/portal/directorio-de-servicios/descarga) supplies Spanish address points through the National Geographic Information Centre. The optional [offline geocoder](geocoder.md) index uses **SCNE / CartoCiudad, CC BY 4.0**, distributed by OpenAddresses through Overture Maps. See [Spain attribution and terms](https://docs.overturemaps.org/attribution/) and the [address release guide](https://docs.overturemaps.org/guides/addresses/). The source is `es/countrywide` from 8 December 2026 in the Overture release of 16 December 2026. Preserve attribution when redistributing the derived data.

## Reproduce the pinned index

From the repository root, use a temporary private directory and Python 3.14 with PyArrow 27.0.0. The download is a single [public GeoParquet partition](https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/2026-12-16.0/theme=addresses/type=address/part-00039-f86f57a5-f0d1-57c7-a8f5-7a8a8a18019d-c000.zstd.parquet). No listing, address or credential is submitted. The same index can be produced with only the matching Parquet row groups downloaded. The following example downloads the complete partition for simplicity.

```bash
set -eu
umask 077
work=$(mktemp -d)
geo="$HOME/.config/rentswoop/geo"
mkdir -p "$geo"
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install pyarrow==27.0.0
base=https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/2026-12-16.0/theme=addresses/type=address
curl -fsSL "$base/part-00039-f86f57a5-f0d1-57c7-a8f5-7a8a8a18019d-c000.zstd.parquet" -o "$work/source.parquet"
"$work/env/bin/python" apps/tg-bot/scripts/geo-cnig.py "$work/source.parquet" "$work/cnig.jsonl"
echo "3e0ff2ef412e4f9ed7d379f6ab1d822c1041a93ce7e70bb7852665f194ecc960  $work/cnig.jsonl" | sha256sum -c -
test ! -e "$geo/cnig.jsonl"
cp -n "$work/cnig.jsonl" "$geo/cnig.jsonl"
pnpm test --project setup geocoder.node.test.ts
```

The [extractor](../../apps/tg-bot/scripts/geo-cnig.py) keeps Spanish address points with a single municipality, Barcelona province postal prefix 08, a literal door number and no unit, between 1.65–2.65° E and 41.16–41.74° N. It deduplicates identical records. This edition produced 895,330 rows and 65,081,592 bytes. Coverage is incomplete. Preserve the verified file locally because older public release partitions can expire.

Existing municipal and OpenStreetMap matches take precedence. Only missing streets or doors can use the supplement. A conflicting street type, ambiguous alias or non-unique door does not produce an exact match. A known street without a door can still provide an approximate extent. Never infer that an advertisement names its true building just because a matching address exists.

A missing supplement leaves the baseline reader unchanged. A supplied file with unexpected length or digest stops loading. To roll back, move `cnig.jsonl` outside the geo directory and rerun the local plan. For a newer release, review the partition coverage, source, schema and license before changing the digest and dates.
