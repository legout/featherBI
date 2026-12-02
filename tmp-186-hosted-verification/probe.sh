#!/usr/bin/env bash
# TEMPORARY (#186): hosted x86_64 / CPython 3.13 wheel journey. Never merged; lives only on issue/186-hosted-verification.
# Args: <candidate checkout> <work dir>. Builds the wheel from the candidate, then drives the CLI with a PATH holding only uv, uvx, realpath, dirname.
set -euo pipefail
CAND=$(realpath "$1"); WORK=$2
mkdir -p "$WORK"/{wheel,bin,run,cache,xdg}; WORK=$(realpath "$WORK")
step() { echo; echo "::group::$*"; }
end() { echo "::endgroup::"; }

step "platform"
uname -a; uname -m; test "$(uname -m)" = x86_64
PY=$(uv python find 3.13); echo "python: $PY"; "$PY" -c 'import sys, platform; print(sys.version, platform.machine()); assert sys.version_info[:2] == (3, 13)'
echo "candidate HEAD: $(git -C "$CAND" rev-parse HEAD)"; git -C "$CAND" status --porcelain | (! grep .)
end

step "build wheel from candidate"
(cd "$CAND" && UV_PYTHON="$PY" uv build --wheel --out-dir "$WORK/wheel")
WHL=$(ls "$WORK"/wheel/*.whl); echo "wheel: $WHL"; sha256sum "$WHL"
unzip -p "$WHL" 'featherbi-*.dist-info/METADATA' | sed -n '1,12p'
unzip -p "$WHL" 'featherbi-*.dist-info/WHEEL'
META_VERSION=$(unzip -p "$WHL" 'featherbi-*.dist-info/METADATA' | sed -n 's/^Version: //p')
unzip -l "$WHL" | grep -E 'renderer.js|dashboard.html|dashboard.schema.json|vendor.lock.json|shell.js'
end

step "restricted environment"
# realpath and dirname: uv's generated entrypoint shell shim calls them.
for t in uv uvx realpath dirname; do ln -s "$(command -v $t)" "$WORK/bin/$t"; done
cp "$CAND/fixtures/hand/brush.yaml" "$CAND/fixtures/hand/sales.parquet" "$WORK/run/"
ls -la "$WORK/run"
# Fresh caches, pinned interpreter, no interpreter downloads, PATH with uv, uvx, realpath and dirname only.
RUN=(env -i HOME="$HOME" PATH="$WORK/bin" UV_CACHE_DIR="$WORK/cache" XDG_CACHE_HOME="$WORK/xdg" UV_PYTHON="$PY" UV_PYTHON_DOWNLOADS=never UV_NO_CONFIG=1)
cd "$WORK/run"
case "$PWD" in "$CAND"*) echo "inside checkout"; exit 1;; esac
"${RUN[@]}" /bin/sh -c 'echo "PATH=$PATH"; /bin/ls -la "$PATH"; for t in node duckdb python3 npm npx; do command -v $t && exit 1; done; echo "node, duckdb, python3, npm, npx: absent"'
FB=("${RUN[@]}" "$WORK/bin/uvx" --isolated --from "$WHL" featherbi)
end

step "version and help"
V=$("${FB[@]}" --version); echo "$V"; test "$V" = "featherbi $META_VERSION"
"${FB[@]}" --help
end

step "profile (hand fixture)"
"${FB[@]}" profile sales.parquet | tee profile.json
end

step "offline build, twice"
"${FB[@]}" build brush.yaml --out out.html --offline
"${FB[@]}" build brush.yaml --out out2.html --offline
sha256sum out.html out2.html; cmp out.html out2.html && echo "byte-identical"
end

step "installed package came from the wheel"
"${RUN[@]}" "$WORK/bin/uvx" --isolated --from "$WHL" python -c '
import featherbi, hashlib, importlib.metadata as md, pathlib, sys, zipfile
whl = zipfile.ZipFile(sys.argv[1]); pkg = pathlib.Path(featherbi.__file__).parent
print("featherbi.__file__:", featherbi.__file__); print("dist version:", md.version("featherbi"))
d = md.distribution("featherbi"); print("direct_url.json:", d.read_text("direct_url.json"))
assert sys.argv[2] not in featherbi.__file__, "loaded from the checkout"
for name in ["assets/renderer.js", "assets/shell.js", "assets/vendor.lock.json", "templates/dashboard.html", "schema/dashboard.schema.json"]:
    a = hashlib.sha256(whl.read("featherbi/" + name)).hexdigest(); b = hashlib.sha256((pkg / name).read_bytes()).hexdigest()
    print(name, a, "installed==wheel" if a == b else "MISMATCH " + b); assert a == b
' "$WHL" "$CAND"
end
echo "WHEEL=$WHL" >> "${GITHUB_ENV:-/dev/null}"
echo "PAGE=$WORK/run/out.html" >> "${GITHUB_ENV:-/dev/null}"
