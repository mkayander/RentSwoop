#!/usr/bin/env bash
# One household's public OSM datasets. Never read credentials or route requests.
set -euo pipefail
umask 077
scripts=$(cd -- "$(dirname -- "$0")" && pwd)
root="$HOME/.config/rentswoop/geo"
python="$root/road-env/bin/python"
if [[ ! -x "$python" ]]; then
  echo 'Missing local road environment.' >&2
  exit 1
fi
exec "$python" -I - "$scripts" "$@" <<'PY'
import fcntl
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from time import time

import numpy as np
import osmium

scripts = Path(sys.argv[1])
root = Path.home() / ".config" / "rentswoop" / "geo"
names = ("catalonia.osm.pbf", "metro-drive-v1.npz", "metro.jsonl", "beaches.json")
endpoint = "https://download.geofabrik.de/europe/spain/cataluna/cataluna-latest.osm.pbf"


def edition(folder):
    with osmium.io.Reader(str(folder / names[0])) as source:
        stamp = source.header().get("osmosis_replication_timestamp")
    if not stamp or not 0 <= time() - datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() < 14 * 86400:
        raise ValueError("Old extract")
    return stamp


def verify(folder, stamp):
    stat = (folder / names[0]).stat()
    with np.load(folder / names[1], allow_pickle=False) as graph:
        seconds = graph["seconds"]
        if (len(graph["points"]) < 100000 or len(seconds) < 100000
                or not np.isfinite(seconds).all() or not (seconds > 0).all()
                or graph["stamp"].tolist()[:2] != [stat.st_size, stat.st_mtime_ns]):
            raise ValueError("Incomplete graph")
    metro = folder / names[2]
    if not 100000 < metro.stat().st_size <= 128 * 1024 * 1024:
        raise ValueError("Invalid metro size")
    with metro.open() as stream:
        if json.loads(next(stream))["osm"] != stamp:
            raise ValueError("Edition mismatch")
        count = 0
        for line in stream:
            row = json.loads(line)
            if (not isinstance(row, list) or len(row) != 5
                    or not all(isinstance(s, str) and len(s) < 220 for s in row[:3])
                    or not 1 < row[3] < 3 or not 41 < row[4] < 42):
                raise ValueError("Invalid address")
            count += 1
        if count < 10000:
            raise ValueError("Incomplete addresses")
    beaches = json.loads((folder / names[3]).read_text())
    if not 10 <= len(beaches) <= 2000 or not all(
        item["source"] == "OSM " + stamp and 1.65 < item["longitude"] < 2.65
        and 41.15 < item["latitude"] < 41.78 for item in beaches
    ):
        raise ValueError("Invalid coast")


def refresh(temp):
    try:
        stamp = edition(root)
    except Exception:
        stamp = None
    if stamp:
        try:
            verify(root, stamp)
            print("Local OSM datasets are current.")
            return
        except Exception:
            pass
    stage = temp / ".config" / "rentswoop" / "geo"
    stage.mkdir(parents=True)
    env = {"HOME": str(temp), "PATH": "/usr/bin:/bin", "PYTHONNOUSERSITE": "1",
           "PYTHONPATH": str(root / "geo-packages"), "PYTHONDONTWRITEBYTECODE": "1"}
    options = dict(check=True, env=env, stdin=subprocess.DEVNULL,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1800)
    if stamp:
        os.link(root / names[0], stage / names[0])
    else:
        if "--offline" in sys.argv[2:]:
            raise ValueError("Offline")
        subprocess.run(["curl", "--disable", "--silent", "--fail", "--location",
                        "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "4",
                        "--connect-timeout", "15", "--max-time", "900", "--max-filesize", "750000000",
                        "--output", str(stage / names[0]), endpoint], **options)
        stamp = edition(stage)
    subprocess.run([sys.executable, str(scripts / "roads.py"), "--build"], **options)
    subprocess.run([sys.executable, str(scripts / "geo-metro.py"), str(stage)], **options)
    verify(stage, stamp)
    # Backups and staged files share a filesystem. Replace the extract last.
    changed = []
    try:
        for name in names[1:] + (() if (root / names[0]).exists() and
                                 (root / names[0]).samefile(stage / names[0]) else names[:1]):
            if (root / name).exists():
                os.link(root / name, temp / name)
            os.replace(stage / name, root / name)
            changed.append(name)
    except BaseException:
        for name in reversed(changed):
            if (temp / name).exists():
                os.replace(temp / name, root / name)
            else:
                (root / name).unlink()
        raise
    print("Local road, address and beach datasets refreshed.")


if sys.argv[2:] not in ([], ["--offline"]):
    sys.exit("Expected no arguments or --offline.")
try:
    with (root / ".refresh.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix=".prepare-", dir=root) as folder:
            refresh(Path(folder))
except Exception:
    sys.exit("Local OSM refresh failed. Check dependencies, extract age and concurrent jobs.")
PY
