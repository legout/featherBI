"""Render phase: template + prebuilt CSS + renderer + config + snapshot -> one HTML string (port of render.mjs, default mode)."""

import base64
import hashlib
import json
import re
from importlib.resources import files
from pathlib import Path

from .assets import offline_assets
from .config import preset_key, tiles_of

PACKAGE = files("featherbi")


def read(file):
    return PACKAGE.joinpath(file).read_text(encoding="utf-8")


def escape_html(s):
    return re.sub(r'[&<>"]', lambda m: f"&#{ord(m.group(0))};", s)


def to_json(value):
    """JSON inside <script>: no "<", so no value (tile SQL, titles) can close the element."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")


def custom_entries(config, folder):
    """Checked entry bytes, read before snapshot/upload: local relative regular files inside the resolved config tree."""
    root = folder.resolve()
    entries = {}
    try:
        declared = tiles_of(config)
    except (KeyError, TypeError):
        return {}  # Malformed tile structure still reaches validate() for its established diagnostic.
    if not isinstance(declared, list):
        return {}
    for tile in declared:
        if not isinstance(tile, dict):
            continue
        entry = tile.get("entry")
        if tile.get("type") != "custom" or not isinstance(entry, str) or not entry:
            continue
        source = folder / entry
        name = tile.get("id", tile.get("title", "custom"))
        try:
            resolved = source.resolve()
        except (OSError, RuntimeError) as e:
            raise ValueError(f'tile "{name}": entry {source} cannot be resolved ({e})') from None
        if Path(entry).is_absolute():
            raise ValueError(f'tile "{name}": entry {resolved} must be a relative path')
        if not resolved.is_relative_to(root):
            raise ValueError(f'tile "{name}": entry {resolved} resolves outside the config directory {root}')
        if not resolved.is_file():
            raise ValueError(f'tile "{name}": entry {resolved} is not a regular file')
        try:
            entries[entry] = resolved.read_bytes()
        except OSError as e:
            raise ValueError(f'tile "{name}": entry {resolved} cannot be read ({e.strerror or e})') from None
    return entries


def render(config, theme, snapshots, model, period, shell, mode="default", remote=None, *, entries):
    """`shell`: the checked shell bytes. Modes (spec 0001 §Outputs): default embeds the snapshot and loads the libraries from
    the CDN with SRI; offline inlines every library too; split ships the snapshot as Parquet files next to the page."""
    # pi-lens-ignore: unchecked-throwing-call-python
    lock = json.loads(read("assets/vendor.lock.json"))
    engine = lock["engines"][config["engine"]]
    psp = lock["perspective"]
    off = offline_assets(config, lock) if mode == "offline" else None

    # An inlined copy was verified at build time; an empty hash tells the page there is nothing left to check.
    def inlined(url):
        return {"url": url, "integrity": ""}

    # Explore: on unless `explore: false`; the table defaults to the first source.
    ex = config.get("explore")
    explore = None if ex is False else {"table": (ex if isinstance(ex, dict) else {}).get("table", next(iter(config["sources"]))), "perspective": psp, "charts": read("assets/perspective-charts.patched.js")}
    tiles = []
    for declared in tiles_of(config):
        tile = dict(declared)
        if tile["type"] == "custom":
            tile["entry"] = "data:text/javascript;base64," + base64.b64encode(entries[tile["entry"]]).decode()
        tiles.append(tile)
    page = {
        "shell": "data:text/javascript;base64," + base64.b64encode(shell).decode(),
        "title": config["title"],
        "design": config.get("design") or "classic-bi",
        "logo": theme["logo"] if theme else None,
        "subtitle": config.get("subtitle") or None,
        "period": period if config.get("date") else None,
        "source": config.get("source_label") or None,
        "canToggleTheme": not (theme and len(theme["schemes"]) == 1),
    }
    importmap = {"imports": {"apache-arrow": (off["imports"].get(lock["apache-arrow"]["url"]) if off else None) or lock["apache-arrow"]["url"], **(off["imports"] if off else {})}}
    if not off:
        importmap["integrity"] = {engine["module"]["url"]: engine["module"]["integrity"], lock["echarts"]["url"]: lock["echarts"]["integrity"]}
        if explore:
            importmap["integrity"].update({m["url"]: m["integrity"] for m in [psp["client"], psp["viewer"], psp["datagrid"]]})
    if off:
        # The extension keeps the URL the engine itself asks for (the worker shim is keyed by it); an offline build adds its inlined copy.
        extensions = {name: {**engine["extensions"][name], "data": url, "integrity": ""} for name, url in off["extensions"].items()}
        engine = {**engine, "worker": inlined(off["worker"]), "wasm": inlined(off["wasm"]), "extensions": extensions}
    data = {
        "engine": engine,
        "charts": lock["echarts"],
        "grid": inlined(off["grid"]) if off and off["grid"] else lock["ag-grid"],
        # Only the presets this dashboard uses.
        # pi-lens-ignore: unchecked-throwing-call-python
        "presets": {preset_key(t): json.loads(read(f"assets/presets/{preset_key(t)}.json")) for t in tiles if t.get("type") == "echarts"},
        "tiles": tiles,
    }
    if "sections" in config:
        data["sections"] = [{"title": s["title"], "tiles": len(s["tiles"])} for s in config["sections"]]
        data["layout"] = config.get("layout", "stack")
    data["filters"] = model
    if theme and theme.get("palette") is not None:
        data["palette"] = theme["palette"]
    if "locale" in config:
        data["locale"] = config["locale"]
    data["explore"] = explore and {**explore, "perspective": {**psp, "css": inlined(off["css"])} if off and off["css"] else psp, **({"assets": off["psp"]} if off else {})}
    if remote:
        # A remote page gets {tables: {<table>: {url, bytes}}, expiresAt} instead of the Parquet bytes (spec 0002).
        data["remote"] = remote
    else:
        # A split page fetches its Parquet files next to it; the other modes embed them as data: URLs.
        data["snapshots"] = {name: f"{name}.parquet" if mode == "split" else "data:application/octet-stream;base64," + base64.b64encode(b).decode() for name, b in snapshots.items()}
    parts = {
        "title": escape_html(config["title"]),
        "page": to_json(page),
        "css": read("assets/app.css"),
        # After the app CSS, so the theme's tokens override the prebuilt ones.
        "theme": f"\n<style>{theme['css']}</style>" if theme else "",
        # A theme with one scheme shows that scheme whatever the viewer's system prefers.
        "dark": str(theme["schemes"][0] == "dark").lower() if theme and len(theme["schemes"]) == 1 else 'matchMedia("(prefers-color-scheme: dark)").matches',
        "importmap": to_json(importmap),
        # Only tile SQL and snapshot data reach the page; source SQL stays on the author's machine.
        "data": to_json(data),
        # The page keeps the browser filter model unchanged: filters.mjs inlined with its exports dropped.
        "renderer": re.sub(r"^export ", "", read("assets/filters.mjs"), flags=re.MULTILINE) + read("assets/renderer.js"),
    }
    # One pass over the template, so "{{…}}" inside inserted content is never substituted.
    html = re.sub(r"\{\{(\w+)\}\}", lambda m: parts[m.group(1)], read("templates/dashboard.html"))
    if mode != "split":
        return html
    # A split page lists the files of its folder with their digests, so the next build into it can tell its own files
    # (still byte-identical) from anyone else's (cli.earlier_build).
    digests = to_json({f"{name}.parquet": hashlib.sha256(b).hexdigest() for name, b in snapshots.items()})
    return html.replace("</head>", f"<meta name=\"featherbi-split\" content='{digests}'>\n</head>", 1)
