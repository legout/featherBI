"""--offline: fetches the pinned CDN files at build time (cached per user, every one checked against the hash the lock pins)
so the build can inline them."""

import base64
import hashlib
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

from .config import tiles_of

CDN = "https://cdn.jsdelivr.net/npm"


def cache_dir():
    """Private to the user (XDG_CACHE_HOME, by default ~/.cache): an inlined file runs in the recipient's browser."""
    return Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "featherbi"


def data_url(kind, data):
    return f"data:{kind};base64,{base64.b64encode(data if isinstance(data, bytes) else data.encode()).decode()}"


def sri(data):
    return "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode()


def pinned(node, out=None):
    """Every file the lock pins, by URL: each fetch is checked against its hash and an unpinned file is refused."""
    out = {} if out is None else out
    if isinstance(node, list):
        for v in node:
            pinned(v, out)
    elif isinstance(node, dict):
        if node.get("url") and node.get("integrity"):
            out[node["url"]] = node["integrity"]
        for v in node.values():
            pinned(v, out)
    return out


def get(url, integrity):
    if not integrity:
        raise ValueError(f"{url}: vendor.lock.json pins no hash for this file; --offline inlines verified files only")
    cache = cache_dir()
    file = cache / hashlib.sha256(url.encode()).hexdigest()
    data = file.read_bytes() if file.exists() else None
    if data is not None and sri(data) != integrity:
        data = None  # a damaged cache entry is fetched again
    if data is None:
        if not url.startswith("https://"):
            raise ValueError(f"{url}: --offline fetches pinned https URLs only")
        try:
            # A named client: one pinned host refuses urllib's default User-Agent.
            req = urllib.request.Request(url, headers={"User-Agent": "featherbi"})  # noqa: S310 - https only, checked above
            with urllib.request.urlopen(req, timeout=300) as res:  # noqa: S310
                data = res.read()
        except urllib.error.HTTPError as e:
            raise ValueError(f"{url}: HTTP {e.code}") from None
        except OSError:
            raise ValueError(f"could not fetch {url}; --offline needs network access at build time") from None
        if sri(data) != integrity:
            raise ValueError(f"{url}: does not match its hash in vendor.lock.json")
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
        file.write_bytes(data)
    return data


# The Perspective bundles locate their wasm through import.meta.url, which a data: URL cannot resolve: an offline build
# makes them fetch the inlined copies by name (the page's __fbAsset, in assets/renderer.js) instead.
WASM_FETCHES = {
    "perspective.js": [
        ('fetch(new URL("../wasm/perspective-js.wasm",import.meta.url))', 'fetch(__fbAsset("perspective-js.wasm"))'),
        ("fetch(Me(import.meta.url))", 'fetch(__fbAsset("perspective-server.wasm"))'),
        ('fetch(Me(import.meta.url,"perspective-server.memory64.wasm"))', 'fetch(__fbAsset("perspective-server.memory64.wasm"))'),
        ('fetch(new URL("../wasm/perspective-migrate.wasm",import.meta.url))', 'fetch(__fbAsset("perspective-migrate.wasm"))'),
    ],
    "perspective-viewer.js": [
        ('fetch(new URL("../wasm/perspective-viewer.wasm",import.meta.url))', 'fetch(__fbAsset("perspective-viewer.wasm"))'),
        ('fetch(Ze(import.meta.url,"viewer","client","perspective-migrate.wasm"))', 'fetch(__fbAsset("perspective-migrate.wasm"))'),
    ],
}


def patch(name, source):
    """Each fetch must be found exactly once and nothing may still use import.meta; a Perspective upgrade that moves one fails the build."""
    for find, replace in WASM_FETCHES[name]:
        if source.count(find) != 1:
            raise ValueError(f"{name}: `{find}` was not found exactly once; the Perspective bundle changed")
        source = source.replace(find, replace)
    if "import.meta" in source:
        raise ValueError(f"{name}: still uses import.meta, which a data: URL cannot resolve; the Perspective bundle changed")
    return source


# Firefox compiles an inlined (data: URL) wasm lazily when it is streamed; instantiating from an ArrayBuffer compiles it
# eagerly (same bytes). No pinned worker has an option for it: a build-time patch, at the call each worker streams its
# main module with. An upgrade that moves the call fails the build.
WORKER_STREAMING = {
    "haybarn": ("WebAssembly.instantiateStreaming(i,e)", "i.then(a=>a.arrayBuffer()).then(b=>WebAssembly.instantiate(b,e))"),
    "duckdb-wasm": ("WebAssembly.instantiateStreaming(m,r)", "m.then(a=>a.arrayBuffer()).then(b=>WebAssembly.instantiate(b,r))"),
}


def patch_worker(engine, source):
    find, replace = WORKER_STREAMING[engine]
    if source.count(find) != 1:
        raise ValueError(f"{engine} worker: `{find}` was not found exactly once; the {engine} worker changed")
    return source.replace(find, replace)


def utf8(data):
    """Buffer#toString("utf8"): invalid bytes become U+FFFD."""
    return data.decode("utf-8", "replace")


def offline_assets(config, lock):
    """-> {imports, worker, wasm, extensions, grid, css, psp}: data: URLs of every file an offline page needs."""
    pins = pinned(lock)
    imports = {}
    pending = []

    def module(url, transform=lambda s: s):
        if url in imports:
            return
        text = transform(utf8(get(url, pins.get(url))))
        # jsDelivr's +esm bundles import their dependencies by site-absolute path, which a data: URL cannot resolve.
        pending.extend(f"{CDN}/{m[1]}" for m in re.finditer(r"[\"']/npm/([^\"']+)[\"']", text))
        imports[url] = data_url("text/javascript", re.sub(r"([\"'])/npm/", lambda m: f"{m[1]}{CDN}/", text))

    engine = lock["engines"][config["engine"]]
    psp = lock["perspective"]
    # Explore is on unless `explore: false`; it adds Perspective and its wasm.
    explore = config.get("explore") is not False
    types = [t.get("type") for t in tiles_of(config)]
    module(engine["module"]["url"])
    # The engine module imports apache-arrow by name whether or not Explore is on.
    module(lock["apache-arrow"]["url"])
    if "echarts" in types:
        module(lock["echarts"]["url"])
    if explore:
        module(psp["client"]["url"], lambda s: patch("perspective.js", s))
        module(psp["viewer"]["url"], lambda s: patch("perspective-viewer.js", s))
        module(psp["datagrid"]["url"])
    while pending:
        module(pending.pop(0))  # the dependencies of the +esm bundles

    def inline(entry, kind):
        return data_url(kind, get(entry["url"], pins.get(entry["url"])))

    return {
        "imports": imports,
        "worker": data_url("text/javascript", patch_worker(config["engine"], utf8(get(engine["worker"]["url"], pins.get(engine["worker"]["url"]))))),
        "wasm": inline(engine["wasm"], "application/wasm"),
        "extensions": {name: inline(entry, "application/wasm") for name, entry in (engine.get("extensions") or {}).items()},
        "grid": {"url": inline(lock["tabulator"], "text/javascript"), "css": inline(lock["tabulator"]["css"], "text/css")} if "table" in types else None,
        "css": inline(psp["css"], "text/css") if explore else None,
        "psp": {e["url"].split("/")[-1]: inline(e, "application/wasm") for e in psp["wasm"]} if explore else None,
    }
