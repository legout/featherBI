"""Render phase: template + prebuilt CSS + renderer + config + snapshot -> one HTML string."""

import base64
import json
import re
from importlib.resources import files
from pathlib import Path

from .assets import offline_assets
from .config import preset_key, tiles_of
from .custom import page_modules

PACKAGE = files("featherbi")


def read(file):
    return PACKAGE.joinpath(file).read_text(encoding="utf-8")


def escape_html(s):
    return re.sub(r'[&<>"]', lambda m: f"&#{ord(m.group(0))};", s)


def to_json(value):
    """JSON inside <script>: no "<", so no value (tile SQL, titles) can close the element."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")


def map_names(tiles):
    """The `map:` names the free ECharts tiles' map series use."""
    names = set()
    for tile in tiles:
        if tile.get("type") == "echarts" and tile.get("preset") is None:
            series = tile["option"]["series"]
            names.update(s["map"] for s in series if isinstance(s, dict) and s.get("type") == "map") if isinstance(series, list) else names.add(series["map"]) if series.get("type") == "map" else None
    return sorted(names)


def page_language(config):
    """Spec 0018 §5: {lang, labels}: the BCP 47 tag of the page's words and the resolved key -> text table."""
    # pi-lens-ignore: unchecked-throwing-call-python
    tables = json.loads(read("assets/labels.json"))
    tag = config.get("locale") or "en"
    lang = tag.split("-")[0].lower()
    if lang not in tables:  # a language without a table: English words, so the page says en (formats keep the locale)
        tag, lang = "en", "en"
    return {"lang": tag, "labels": {**tables[lang], **(config.get("labels") or {})}}


def render(config, theme, snapshots, model, period, shell, mode="default", remote=None, *, opens=None, live=None, custom):
    """`shell`: the checked shell bytes. Modes (spec 0001 §Outputs): default embeds the snapshot and loads the libraries from
    the CDN with SRI; offline inlines every library too; split ships the snapshot as Parquet files next to the page.
    `opens`: the openable sources' {name: {contract, empty}} from the snapshot phase (spec 0015 §2)."""
    # pi-lens-ignore: unchecked-throwing-call-python
    lock = json.loads(read("assets/vendor.lock.json"))
    engine = lock["engines"][config["engine"]]
    # This lock is local to this build. Filter before both online and inline asset selection.
    needed = {"parquet", "excel"}
    for spec in (live or {}).values():
        needed.add("httpfs")
        if spec["format"] == "ducklake":
            needed.add("ducklake")
        if spec["format"] == "delta":
            needed.add("json")
        if spec["format"] == "iceberg":
            needed.update(("iceberg", "avro"))
    engine["extensions"] = {key: entry for key, entry in engine["extensions"].items() if key in needed}
    off = offline_assets(config, lock) if mode == "offline" else None

    # An inlined copy was verified at build time; an empty hash tells the page there is nothing left to check.
    def inlined(url):
        return {"url": url, "integrity": ""}

    # Custom tile modules go through the import map, one entry per module: a diamond is one instance, nested imports are
    # not re-encoded per level, and no local path reaches the page (carrier experiment, #191).
    keys, modules = page_modules(custom["modules"])
    tiles = []
    for position, declared in enumerate(tiles_of(config)):
        tile = dict(declared)
        if tile["type"] == "custom":
            inputs = custom["tiles"][position]
            tile.update(entry=keys[inputs["entry"]], styles=inputs["styles"], assets=inputs["assets"])
        tiles.append(tile)
    page = {
        "shell": "data:text/javascript;base64," + base64.b64encode(shell).decode(),
        "title": config["title"],
        "design": config.get("design") or "classic-bi",
        # Behaviour of the installed shell only, such as explorer's Query open on load (spec 0017 §3); `--shell` wins (§1).
        "defaultShell": shell == PACKAGE.joinpath("assets/shell.js").read_bytes(),
        "logo": theme["logo"] if theme else None,
        "subtitle": config.get("subtitle") or None,
        "period": period if config.get("date") else None,
        "source": config.get("source_label") or None,
        # Spec 0017 §2: a report shows its data status as one line unless the config says otherwise.
        "header": {**({"status": "line"} if config.get("design") == "report" else {}), **(config.get("header") or {})},
        "panels": config.get("panels") or {},
        "canToggleTheme": not (theme and len(theme["schemes"]) == 1),
        # Spec 0018 §4: a tile shows its SQL when its `show_sql` says so, else the page's (off by default).
        "showSql": config.get("show_sql") is True,
        # Spec 0018 §5: the page's own words in the locale's language (en, de; any other language falls back to en), then `labels`.
        **page_language(config),
    }
    importmap = {"imports": {"apache-arrow": (off["imports"].get(lock["apache-arrow"]["url"]) if off else None) or lock["apache-arrow"]["url"], **(off["imports"] if off else {}), **modules}}
    if not off:
        importmap["integrity"] = {engine["module"]["url"]: engine["module"]["integrity"], lock["echarts"]["url"]: lock["echarts"]["integrity"]}
        core = lock["@tanstack/table-core"]
        importmap["imports"]["@tanstack/table-core"] = core["url"]
        importmap["integrity"][core["url"]] = core["integrity"]
    # Parquet is loaded at the start; the excel extension at the first Excel download only (spec 0012 §1).
    start = {n: e for n, e in engine["extensions"].items() if n != "excel"}
    later = {n: e for n, e in engine["extensions"].items() if n == "excel"}
    if off:
        # The extension keeps the URL the engine itself asks for (the worker shim is keyed by it); an offline build adds its inlined copy.
        inlined_ext = {name: {**e, "data": url, "integrity": ""} for name, e in engine["extensions"].items() for url in [off["extensions"].get(name)] if url}
        start = {n: inlined_ext.get(n, e) for n, e in start.items()}
        later = {n: inlined_ext[n] for n in later if n in inlined_ext}
        engine = {**engine, "worker": inlined(off["worker"]), "wasm": inlined(off["wasm"])}
    engine = {**engine, "extensions": start, "later": later}
    data = {
        "engine": engine,
        "charts": lock["echarts"],
        "grid": {"js": inlined(off["grid"]["url"]), "css": inlined(off["grid"]["css"])} if off and off["grid"] else {"js": lock["tabulator"], "css": lock["tabulator"]["css"]},
        # Only the presets this dashboard uses.
        # pi-lens-ignore: unchecked-throwing-call-python
        "presets": {preset_key(t): json.loads(read(f"assets/presets/{preset_key(t)}.json")) for t in tiles if t.get("type") == "echarts" and preset_key(t)},
        "tiles": tiles,
        # Only the map geometries a tile names (spec 0012 §3).
        # pi-lens-ignore: unchecked-throwing-call-python
        "maps": {name: json.loads(read(f"assets/maps/{name}.json")) for name in map_names(tiles)},
    }
    if "vega" in [t.get("type") for t in tiles]:
        # The Vega-Lite tile (spec 0012 §4): three UMD files in load order, fetched with their hash or, offline, inlined.
        data["vega"] = [inlined(off["vega"][i]) if off else lock[name] for i, name in enumerate(("vega", "vega-lite", "vega-embed"))]
    if config.get("query") is not False:
        # The query panel (spec 0012 §2): the editor bundle rides in the page and is imported on the first open; its result table
        # loads then too, from the CDN with its hash or, offline, from the inlined copy.
        grid = {"js": inlined(off["gridjs"]["url"]), "css": inlined(off["gridjs"]["css"])} if off else {"js": lock["gridjs"], "css": lock["gridjs"]["css"]}
        data["query"] = {"editor": read("assets/editor.bundle.js"), "grid": grid, "placement": config.get("query", "dock")}
    if "sections" in config:
        data["sections"] = [{"title": s["title"], "tiles": len(s["tiles"])} for s in config["sections"]]
        data["layout"] = config.get("layout", "stack")
    data["filters"] = model
    if live:
        data["live"] = live
        if "json" in needed:
            data["delta"] = read("assets/delta.sql")
    if opens:
        # Openable sources (spec 0015 §2, ADR 0010 decision 2): their read and combine travel so the page can run them over
        # the viewer's files; an ordinary source's SQL never does. `accept` is the sample's one file type.
        def first(sample):
            return sample if isinstance(sample, str) else sample[0]

        data["open"] = {}
        for name, spec in config["sources"].items():
            if "open" not in spec:
                continue
            o = spec["open"]
            entry = {"read": spec["read"], "accept": Path(first(o["sample"])).suffix, "contract": opens[name]["contract"], "start": o.get("start") or "sample"}
            entry.update({k: o[k] for k in ("label", "combine") if k in o})
            data["open"][name] = entry
    if theme and theme.get("palette") is not None:
        data["palette"] = theme["palette"]
    if theme and theme["charts"].get("legend"):
        data["legend"] = theme["charts"]["legend"]
    if theme and theme["charts"].get("option"):
        data["chartOption"] = theme["charts"]["option"]
    if "locale" in config:
        data["locale"] = config["locale"]
    if remote:
        # A remote page gets {tables: {<table>: {url, bytes}}, expiresAt} instead of the Parquet bytes (spec 0002).
        data["remote"] = remote
    else:
        # A split page fetches its Parquet files next to it; the other modes embed them as data: URLs.
        data["snapshots"] = {name: f"{name}.parquet" if mode == "split" else "data:application/octet-stream;base64," + base64.b64encode(b).decode() for name, b in snapshots.items()}
    parts = {
        "title": escape_html(config["title"]),
        "lang": escape_html(page["lang"]),
        "page": to_json(page),
        "css": read("assets/app.css"),
        # After the app CSS, so the theme's tokens override the prebuilt ones.
        "theme": f"\n<style>{theme['css']}</style>" if theme else "",
        # A theme with one scheme shows that scheme whatever the viewer's system prefers.
        "dark": str(theme["schemes"][0] == "dark").lower() if theme and len(theme["schemes"]) == 1 else 'matchMedia("(prefers-color-scheme: dark)").matches',
        "importmap": to_json(importmap),
        # Only tile SQL and snapshot data reach the page; source SQL stays on the author's machine.
        "data": to_json(data),
        # Drop module exports when inlining helpers before the renderer.
        "renderer": "".join(
            re.sub(r"^export ", "", read(f"assets/{module}.mjs"), flags=re.MULTILINE)
            for module in ("filters", "table-sql", "tables")
        ) + read("assets/renderer.js"),
    }
    # One pass over the template, so "{{…}}" inside inserted content is never substituted.
    html = re.sub(r"\{\{(\w+)\}\}", lambda m: parts[m.group(1)], read("templates/dashboard.html"))
    if mode != "split":
        return html
    # A split page lists the files of its folder, so the next build into it can tell its own files from anyone else's (cli.earlier_build).
    files = to_json([f"{name}.parquet" for name in snapshots])
    return html.replace("</head>", f"<meta name=\"featherbi-split\" content='{files}'>\n</head>", 1)
