"""Render phase: template + prebuilt CSS + renderer + config + snapshot -> one HTML string (port of render.mjs, default mode)."""

import base64
import json
import re
from importlib.resources import files

from .config import preset_key, tiles_of

PACKAGE = files("featherbi")


def read(file):
    return PACKAGE.joinpath(file).read_text(encoding="utf-8")


def escape_html(s):
    return re.sub(r'[&<>"]', lambda m: f"&#{ord(m.group(0))};", s)


def to_json(value):
    """JSON inside <script>: no "<", so no value (tile SQL, titles) can close the element."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")


def render(config, snapshots, model, period, shell):
    """`shell`: the bytes of the installed default shell. Default mode: snapshots embedded, libraries from the CDN with SRI."""
    lock = json.loads(read("assets/vendor.lock.json"))
    engine = lock["engines"][config["engine"]]
    psp = lock["perspective"]
    # Explore: on unless `explore: false`; the table defaults to the first source.
    ex = config.get("explore")
    explore = None if ex is False else {"table": (ex if isinstance(ex, dict) else {}).get("table", next(iter(config["sources"]))), "perspective": psp, "charts": read("assets/perspective-charts.patched.js")}
    tiles = tiles_of(config)
    page = {
        "shell": "data:text/javascript;base64," + base64.b64encode(shell).decode(),
        "title": config["title"],
        "design": config.get("design") or "classic-bi",
        "logo": None,
        "subtitle": config.get("subtitle") or None,
        "period": period if config.get("date") else None,
        "source": config.get("source_label") or None,
        "canToggleTheme": True,
    }
    integrity = {engine["module"]["url"]: engine["module"]["integrity"], lock["echarts"]["url"]: lock["echarts"]["integrity"]}
    if explore:
        integrity.update({m["url"]: m["integrity"] for m in [psp["client"], psp["viewer"], psp["datagrid"]]})
    data = {
        "engine": engine,
        "charts": lock["echarts"],
        "grid": lock["ag-grid"],
        # Only the presets this dashboard uses.
        "presets": {preset_key(t): json.loads(read(f"assets/presets/{preset_key(t)}.json")) for t in tiles if t.get("type") == "echarts"},
        "tiles": tiles,
    }
    if "sections" in config:
        data["sections"] = [{"title": s["title"], "tiles": len(s["tiles"])} for s in config["sections"]]
        data["layout"] = config.get("layout", "stack")
    data["filters"] = model
    if "locale" in config:
        data["locale"] = config["locale"]
    data["explore"] = explore and {**explore, "perspective": psp}
    data["snapshots"] = {name: "data:application/octet-stream;base64," + base64.b64encode(b).decode() for name, b in snapshots.items()}
    parts = {
        "title": escape_html(config["title"]),
        "page": to_json(page),
        "css": read("assets/app.css"),
        "theme": "",
        "dark": 'matchMedia("(prefers-color-scheme: dark)").matches',
        "importmap": to_json({"imports": {"apache-arrow": lock["apache-arrow"]["url"]}, "integrity": integrity}),
        # Only tile SQL and snapshot data reach the page; source SQL stays on the author's machine.
        "data": to_json(data),
        # The page keeps the browser filter model unchanged: filters.mjs inlined with its exports dropped.
        "renderer": re.sub(r"^export ", "", read("assets/filters.mjs"), flags=re.MULTILINE) + read("assets/renderer.js"),
    }
    # One pass over the template, so "{{…}}" inside inserted content is never substituted.
    return re.sub(r"\{\{(\w+)\}\}", lambda m: parts[m.group(1)], read("templates/dashboard.html"))
