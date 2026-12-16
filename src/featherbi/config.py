"""Loads dashboard.yaml and checks the few things the build relies on."""

import os
import re
from pathlib import Path

from ruamel.yaml import YAML
from ruamel.yaml.constructor import SafeConstructor

from .sources import CREDENTIAL_KEY, OPEN_EXT
from .theme import load_theme

ENGINES = ["duckdb-wasm", "haybarn"]  # the first is the default
KEYS = ["title", "name", "engine", "design", "theme", "locale", "labels", "subtitle", "source_label", "header", "panels", "connections", "sources", "dims", "ranges", "params", "date", "query", "show_sql", "tiles", "layout", "sections"]


class _Constructor(SafeConstructor):
    pass


# YAML 1.2 core schema: a date stays the text the author wrote.
_Constructor.add_constructor("tag:yaml.org,2002:timestamp", SafeConstructor.construct_yaml_str)


def parse(text):
    yaml = YAML(typ="safe", pure=True)
    yaml.Constructor = _Constructor
    return yaml.load(text)


def kebab(s):
    return re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", s.lower()))


def preset_key(tile):
    """The preset a tile names, keyed as JS does: `preset: [bar]` looks up "bar" in the baseline."""
    p = tile.get("preset")
    return ",".join(map(str, p)) if isinstance(p, list) else p if isinstance(p, str) else None


def tiles_of(config):
    """Every tile of a checked config, in page order: `tiles`, or the tiles of all `sections`."""
    if "tiles" in config:
        return config["tiles"]
    return [t for section in config["sections"] for t in section["tiles"]]


def check_open(source, spec, attach, need):
    """An openable source (spec 0015 §1): local files the viewer re-opens in the page. The shape of `open`
    itself (types, `start`'s enum, unknown keys) is the JSON schema's, like `ranges`; the semantics are here,
    before any source is read. Every message names the source and the key."""
    if "open" not in spec:
        return
    o = spec["open"]
    need(isinstance(o, dict), f'source "{source}": `open` must be a mapping of `sample`, `start`, `label` and `combine`')
    o = o if isinstance(o, dict) else {}
    need(not attach, f'source "{source}": `open` needs `read`, not `attach`')
    need(isinstance(spec.get("read"), str) and "{{file}}" in spec["read"], f'source "{source}": `read` must name the opened file as {{{{file}}}}')
    sample = o.get("sample")
    entries = [sample] if isinstance(sample, str) else sample if isinstance(sample, list) else []
    need(entries and all(isinstance(e, str) and e.strip() for e in entries), f'source "{source}": `open.sample` must be a path, a glob or a list of them, relative to the config file')
    need(not [e for e in entries if re.match(r"^[A-Za-z][A-Za-z0-9+.-]*://", e)], f'source "{source}": `open.sample` must be a local file, not a remote path')
    exts = sorted({Path(e).suffix.lower() for e in entries})
    need(all(e in OPEN_EXT for e in exts), f'source "{source}": `open.sample` accepts {', '.join(OPEN_EXT)}, not {', '.join(e for e in exts if e not in OPEN_EXT)}')
    need(len(exts) == 1, f'source "{source}": `open.sample` mixes {', '.join(exts)}; an openable source reads files of one type')
    need("combine" not in o or (isinstance(o.get("combine"), str) and "{{rows}}" in o["combine"]), f'source "{source}": `open.combine` must be SQL over the stacked rows as {{{{rows}}}}')


def load_config(file):
    c = parse(Path(file).read_text(encoding="utf-8"))

    def need(ok, message):
        if not ok:
            raise ValueError(f"{file}: {message}")

    need(isinstance(c, dict), "the config must be a YAML mapping")
    need(isinstance(c.get("title"), str) and c["title"].strip(), "`title` is required")
    raw = c.get("name")
    name = kebab(c["title"] if raw is None else str(raw).lower() if isinstance(raw, bool) else str(raw))
    need(name, "`name` needs at least one letter or digit")
    engine = c.get("engine") if c.get("engine") is not None else ENGINES[0]
    need(engine in ENGINES, f"`engine` must be one of: {', '.join(ENGINES)}")

    sources = list((c.get("sources") or {}).items()) if isinstance(c.get("sources"), dict) else []
    need(sources, "`sources` needs at least one source")
    for source, spec in sources:
        # Source names become table names in the browser, so they must be plain identifiers.
        need(isinstance(source, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", source), f'source "{source}": the name must be a plain identifier')
        spec = spec if isinstance(spec, dict) else {}
        for key in spec:
            need(not CREDENTIAL_KEY.search(str(key)), f'source "{source}": `{key}` looks like a credential; use the environment or DuckDB secrets')
        if "live" in spec:
            extra = spec.keys() - {"live"}
            need(not extra, f'source "{source}": `live` cannot be combined with {", ".join(map(str, extra))}')
            continue
        if "connection" in spec:
            # An item file or Delta table of a OneLake connection (spec 0020 A2); its path is checked before any session opens.
            names = c.get("connections") if isinstance(c.get("connections"), list) else []
            extra = spec.keys() - {"connection", "file", "table"}
            need(not extra, f'source "{source}": `connection` cannot be combined with {", ".join(map(str, extra))}')
            need(isinstance(spec["connection"], str) and spec["connection"] in names, f'source "{source}": `connection` must name a connection in the dashboard\'s `connections` list')
            need(("file" in spec) != ("table" in spec), f'source "{source}": `connection` needs `file` or `table`')
            continue
        attach = isinstance(spec.get("attach"), str)
        need(isinstance(spec.get("read"), str) != attach, f'source "{source}": give either `read` (a DuckDB table expression) or `attach`')
        need(not attach or isinstance(spec.get("table"), str) != isinstance(spec.get("sql"), str), f'source "{source}": `attach` needs `table` or `sql`')
        check_open(source, spec, attach, need)

    theme = c.get("theme")
    need(theme is None or (isinstance(theme, str) and theme), "`theme` must be a built-in theme name or the path of a theme file")
    config = {k: c[k] for k in KEYS if k in c}
    config.update(name=name, engine=engine)
    # The theme is checked here, before any source is read; kept out of the dict the schema check sees.
    loaded = load_theme(theme, os.path.dirname(os.path.abspath(file)))
    # A theme's `charts.zoom` is the default of every tile that does not set `zoom` itself (spec 0003 r5).
    if loaded and "zoom" in loaded["charts"]:
        for tile in [*(c.get("tiles") or []), *(t for s in c.get("sections") or [] if isinstance(s, dict) for t in s.get("tiles") or [])]:
            if isinstance(tile, dict) and tile.get("type") in ("echarts", "vega") and "zoom" not in tile:
                tile["zoom"] = loaded["charts"]["zoom"]
    return config, loaded
