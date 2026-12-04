"""Loads dashboard.yaml and checks the few things the build relies on (port of config.mjs)."""

import os
import re
from pathlib import Path

from ruamel.yaml import YAML
from ruamel.yaml.constructor import SafeConstructor

from .sources import CREDENTIAL_KEY
from .theme import load_theme

ENGINES = ["duckdb-wasm", "haybarn"]  # the first is the default
KEYS = ["title", "name", "engine", "design", "theme", "locale", "subtitle", "source_label", "sources", "dims", "ranges", "date", "explore", "tiles", "layout", "sections"]


class _Constructor(SafeConstructor):
    pass


# YAML 1.2 core schema, as the Node builder read it: a date stays the text the author wrote.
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


def read_config(file, folder_fd=None):
    """The config's text; with `folder_fd`, the open handle of its directory, the name is opened relative to that handle,
    so the YAML comes from the directory the build holds (a config symlink is still followed)."""
    name = os.path.basename(file)
    if folder_fd is None or not name:
        return Path(file).read_text(encoding="utf-8")
    try:
        # opener: the stream owns the fd, so it is closed even if the stream cannot be made (e.g. a directory)
        with open(name, encoding="utf-8", opener=lambda n, flags: os.open(n, flags, dir_fd=folder_fd)) as f:
            return f.read()
    except OSError as e:
        e.filename = file  # same message as a read by path
        raise


def load_config(file, folder_fd=None):
    c = parse(read_config(file, folder_fd))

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
        attach = isinstance(spec.get("attach"), str)
        need(isinstance(spec.get("read"), str) != attach, f'source "{source}": give either `read` (a DuckDB table expression) or `attach`')
        need(not attach or isinstance(spec.get("table"), str) != isinstance(spec.get("sql"), str), f'source "{source}": `attach` needs `table` or `sql`')

    theme = c.get("theme")
    need(theme is None or (isinstance(theme, str) and theme), "`theme` must be a built-in theme name or the path of a theme file")
    config = {k: c[k] for k in KEYS if k in c}
    config.update(name=name, engine=engine)
    # The theme is checked here, before any source is read; kept out of the dict the schema check sees.
    return config, load_theme(theme, os.path.dirname(os.path.abspath(file)))
