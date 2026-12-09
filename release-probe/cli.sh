#!/usr/bin/env bash
# Temporary: qualify the wheel without using a checkout or Node/DuckDB on PATH.
set -euo pipefail
candidate=$(realpath "$1")
mkdir -p "$2"/{bin,run,uv,xdg}
work=$(realpath "$2")
wheel=$(realpath "$3")
py=$(uv python find 3.13)
"$py" -c 'import platform,sys; print(platform.machine(), sys.version); assert sys.version_info[:2] == (3, 13)'
sha256sum "$wheel"
for tool in uv uvx realpath dirname; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
cp "$candidate"/fixtures/hand/{brush.yaml,sales.parquet} "$work/run/"
cd "$work/run"
case "$PWD" in "$candidate"/*) exit 1 ;; esac
run=(env -i HOME="$HOME" PATH="$work/bin" UV_CACHE_DIR="$work/uv" XDG_CACHE_HOME="$work/xdg" UV_NO_CONFIG=1 UV_PYTHON="$py" UV_PYTHON_DOWNLOADS=never)
"${run[@]}" /bin/sh -c '! command -v node && ! command -v npm && ! command -v duckdb'
fb=("${run[@]}" "$work/bin/uvx" --isolated --from "$wheel" featherbi)
version=$("${fb[@]}" --version)
printf '%s\n' "$version"
test "$version" = "featherbi 0.4.0"
"${fb[@]}" --help >/dev/null
"${fb[@]}" profile sales.parquet > profile.json
"$py" - <<'PY'
import json
[profile] = json.load(open('profile.json'))
columns = {c['name']: c for c in profile['schema']}
assert profile['count'] == 12
assert {'order_date', 'region', 'channel', 'revenue'} <= columns.keys()
assert columns['order_date']['type'] == 'DATE'
print('Profile: 12 sales rows; order_date, region, channel and revenue present')
PY
"${fb[@]}" build brush.yaml --out brush.html --offline
"${run[@]}" "$work/bin/uvx" --isolated --from "$wheel" python - "$wheel" "$candidate" <<'PY'
import featherbi, importlib.metadata as md, pathlib, sys, zipfile
path = pathlib.Path(featherbi.__file__).parent
assert not path.is_relative_to(pathlib.Path(sys.argv[2]))
assert md.version('featherbi') == '0.4.0'
with zipfile.ZipFile(sys.argv[1]) as wheel:
    for asset in ('assets/renderer.js', 'assets/shell.js', 'assets/vendor.lock.json', 'templates/dashboard.html', 'schema/dashboard.schema.json'):
        assert wheel.read(f'featherbi/{asset}') == (path / asset).read_bytes(), asset
print('Installed package:', path, '(5 core assets match wheel)')
PY
