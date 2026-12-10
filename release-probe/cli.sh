#!/usr/bin/env bash
# Temporary packaging qualification, outside the installed user's tool and checkout.
set -euo pipefail
candidate=$(realpath "$1")
wheel=$(realpath "$2")
mkdir -p "$3/run"
work=$(realpath "$3")
uv venv --python 3.13 "$work/venv"
uv pip install --python "$work/venv/bin/python" "$wheel"
cp "$candidate"/examples/query-panel/{dashboard-tabs.yaml,make.sql} "$work/run/"
cd "$work/run"
"$work/venv/bin/python" - "$wheel" "$candidate" <<'PY'
import importlib.metadata as md
import pathlib
import platform
import sys
import zipfile

import duckdb
import featherbi

print(platform.machine(), sys.version)
assert sys.version_info[:2] == (3, 13)
installed = pathlib.Path(featherbi.__file__).parent
assert not installed.is_relative_to(pathlib.Path(sys.argv[2]))
assert md.version('featherbi') == '0.5.0'
with zipfile.ZipFile(sys.argv[1]) as wheel:
    for asset in ('assets/app.css', 'assets/renderer.js', 'assets/shell.js', 'assets/vendor.lock.json', 'templates/dashboard.html', 'schema/dashboard.schema.json'):
        assert wheel.read(f'featherbi/{asset}') == (installed / asset).read_bytes(), asset
print('Installed from wheel; six core assets match')
with duckdb.connect() as db:
    db.execute(pathlib.Path('make.sql').read_text())
PY
sha256sum "$wheel"
cli=(env -i HOME="$HOME" PATH="$work/venv/bin" XDG_CACHE_HOME="$work/xdg" "$work/venv/bin/featherbi")
test "$("${cli[@]}" --version)" = 'featherbi 0.5.0'
"${cli[@]}" --help >/dev/null
"${cli[@]}" profile sales.parquet > profile.json
"$work/venv/bin/python" -c 'import json; [profile] = json.load(open("profile.json")); assert profile["count"] == 12; print("12 sales rows")'
"${cli[@]}" build dashboard-tabs.yaml --offline --out query-tabs.html
