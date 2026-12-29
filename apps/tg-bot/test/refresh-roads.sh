#!/usr/bin/env bash
# Optional integration check. Reuse public bytes and dependencies, never the active outputs.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
python="$HOME/.config/rentswoop/geo/road-env/bin/python"
"$python" -I - <<'PY'
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path.home() / ".config" / "rentswoop" / "geo"
with tempfile.TemporaryDirectory() as folder:
    target = Path(folder) / ".config" / "rentswoop" / "geo"
    target.mkdir(parents=True)
    for name in ("road-env", "geo-packages"):
        (target / name).symlink_to(root / name, target_is_directory=True)
    def run():
        return subprocess.run(["bash", "scripts/refresh-roads.sh", "--offline"],
                              env={**os.environ, "HOME": folder}, capture_output=True, text=True)
    (target / "metro.jsonl").write_text("previous")
    assert run().returncode != 0
    assert (target / "metro.jsonl").read_text() == "previous"
    shutil.copyfile(root / "catalonia.osm.pbf", target / "catalonia.osm.pbf")
    first = run()
    assert first.returncode == 0 and "refreshed" in first.stdout, first.stderr
    files = ("metro-drive-v1.npz", "metro.jsonl", "beaches.json", "catalonia.osm.pbf")
    before = [(target / name).stat().st_mtime_ns for name in files]
    second = run()
    assert second.returncode == 0 and "current" in second.stdout, second.stderr
    assert before == [(target / name).stat().st_mtime_ns for name in files]
    assert not list(target.glob(".prepare-*"))
    print("Isolated offline refresh and unchanged repeat passed.")
PY
