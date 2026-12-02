"""Build-time validation: schema, then every tile SQL against the snapshot only, in a locked read-only session (port of validate.mjs)."""

import json
import re
import tempfile
from importlib.resources import files
from pathlib import Path
from typing import NoReturn

import duckdb

from .config import preset_key
from .filters import DATA_KEYS, build_model, excluded, expand
from .sources import ident, quote, rows

PACKAGE = files("featherbi")
# Set before any tile SQL runs and locked, so tile SQL can neither read outside the snapshot nor load extensions.
LOCK = "SET autoload_known_extensions=false; SET autoinstall_known_extensions=false; SET enable_external_access=false; SET lock_configuration=true;"


def kind(v):
    if isinstance(v, list):
        return "array"
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    if isinstance(v, (int, float)):
        return "number"
    return "object" if isinstance(v, dict) else "string"


def check(value, schema, at, errors, root=None):
    """Small JSON-Schema subset: only the keywords dashboard.schema.json uses."""
    root = root or schema
    if "$ref" in schema:
        ref = schema["$ref"]
        schema = root
        for key in ref[2:].split("/"):  # "#/properties/tiles"
            schema = schema[key]
    types = schema.get("type", [])
    types = types if isinstance(types, list) else [types]
    if types and kind(value) not in types:
        return errors.append(f"{at}: must be {' or '.join(types)}")
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{at}: must be one of {', '.join(map(str, schema['enum']))}")
    if isinstance(value, str):
        if schema.get("minLength") and len(value) < schema["minLength"]:
            errors.append(f"{at}: must not be empty")
        if schema.get("maxLength") and len(value) > schema["maxLength"]:
            errors.append(f"{at}: must be at most {schema['maxLength']} characters")
        if schema.get("pattern") and not re.search(schema["pattern"], value):
            errors.append(f"{at}: must match {schema['pattern']}")
    if isinstance(value, list):
        if schema.get("minItems") and len(value) < schema["minItems"]:
            errors.append(f"{at}: needs at least {schema['minItems']} item(s)")
        for i, v in enumerate(value):
            if "items" in schema:
                check(v, schema["items"], f"{at}[{i}]", errors, root)
    if isinstance(value, dict):
        if schema.get("minProperties") and len(value) < schema["minProperties"]:
            errors.append(f"{at}: needs at least {schema['minProperties']} entry")
        for r in schema.get("required", []):
            if r not in value:
                errors.append(f"{at}: `{r}` is required")
        extra = schema.get("additionalProperties")
        for k in value:
            sub = (schema.get("properties") or {}).get(k) or (extra if isinstance(extra, dict) else None)
            if sub:
                check(value[k], sub, f"{at}.{k}", errors, root)
            elif extra is False:
                errors.append(f"{at}: unknown key `{k}`")


# shortcut: a syntactic BCP 47 check stands in for the Node build's Intl support check; upgrade if a locale list is needed.
LOCALE = re.compile(r"^[A-Za-z]{2,3}(-[A-Za-z]{4})?(-([A-Za-z]{2}|\d{3}))?(-[A-Za-z0-9]{5,8}|-\d[A-Za-z0-9]{3})*$")


def lit(v):
    return str(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else quote(v)


def check_config(config):
    errors = []
    check(config, json.loads(PACKAGE.joinpath("schema/dashboard.schema.json").read_text(encoding="utf-8")), "config", errors)
    dims = config.get("dims") or {}
    if "date" in dims:
        errors.append("dims: `date` is reserved for the date range in the URL hash; name the dimension differently")
    if "tab" in dims:
        errors.append("dims: `tab` is reserved for the open tab in the URL hash; name the dimension differently")
    if ("tiles" in config) == ("sections" in config):
        errors.append("give either `tiles` or `sections`, not both" if "tiles" in config else "give `tiles` or `sections`")
    if "layout" in config and "sections" not in config:
        errors.append("`layout` is only allowed with `sections`")
    if isinstance(config.get("locale"), str) and not LOCALE.match(config["locale"]):
        errors.append(f'locale: "{config["locale"]}" is not a locale this build supports (a BCP 47 tag such as de-DE)')
    return errors


def validate(config, snapshots):
    """Check the config and every tile against the snapshot; -> (filter model, period). Raises naming the tile."""
    errors = check_config(config)

    def tile_name(tiles, i):
        tile = tiles[i] if isinstance(tiles, list) and i < len(tiles) else None
        return f'tile "{tile["id"]}"' if isinstance(tile, dict) and isinstance(tile.get("id"), str) else f'tile "tile {i + 1}"'

    def section_name(s):
        title = (config["sections"][s] or {}).get("title") if s < len(config["sections"]) else None
        return f'section "{title}"' if isinstance(title, str) and title else f"section {s + 1}"

    def named(e):
        e = re.sub(r"^config\.tiles\[(\d+)\]\.?", lambda m: f"{tile_name(config['tiles'], int(m[1]))}: ", e)
        e = re.sub(r"^config\.sections\[(\d+)\]\.tiles\[(\d+)\]\.?", lambda m: f"{section_name(int(m[1]))}, {tile_name(config['sections'][int(m[1])].get('tiles'), int(m[2]))}: ", e)
        return re.sub(r"^config\.sections\[(\d+)\](?:\.|: )?", lambda m: f"{section_name(int(m[1]))}: ", e)

    if errors:
        raise ValueError(f"invalid config: {'; '.join(map(named, errors))}")
    tiles = [(tile, tile_name(config["tiles"], i)) for i, tile in enumerate(config.get("tiles") or [])]
    titles, ids = set(), set()
    for s, section in enumerate(config.get("sections") or []):
        if section["title"] in titles:
            raise ValueError(f"{section_name(s)}: the title is used by more than one section")
        titles.add(section["title"])
        for i, tile in enumerate(section["tiles"]):
            name = f"{section_name(s)}, {tile_name(section['tiles'], i)}"
            if "id" in tile and tile["id"] in ids:
                raise ValueError(f"{name}: the id is used by more than one tile")
            if "id" in tile:
                ids.add(tile["id"])
            tiles.append((tile, name))

    presets = {p.name[:-5]: json.loads(p.read_text(encoding="utf-8")) for p in PACKAGE.joinpath("assets/presets").iterdir() if p.name.endswith(".json")}
    with tempfile.TemporaryDirectory(prefix="featherbi-validate-") as tmp:
        # A fresh database holds only the snapshot tables; it is reopened read-only for the tile checks.
        db = str(Path(tmp, "snapshot.duckdb"))
        with duckdb.connect(db) as writer:
            for name, data in snapshots.items():
                f = Path(tmp, f"{name}.parquet")
                f.write_bytes(data)
                writer.execute(f"CREATE TABLE {ident(name)} AS SELECT * FROM read_parquet({quote(f)})")
        with duckdb.connect(db, read_only=True) as con:
            types = {}
            for r in rows(con, "SELECT table_name AS t, column_name AS c, data_type AS type FROM information_schema.columns ORDER BY ordinal_position"):
                types.setdefault(r["t"], {})[r["c"]] = r["type"]
            columns = {t: list(cs) for t, cs in types.items()}
            con.execute(LOCK)
            return _check_tiles(config, tiles, presets, columns, con)


def _check_tiles(config, tiles, presets, columns, con):
    model, period = build_model(config, columns, lambda sql: rows(con, sql))
    noop = {"dims": {}, "from": None, "to": None}
    sample = {"dims": {k: [v[0]] for k, v in model["options"].items() if v}, **model["range"]}
    dims = config.get("dims") or {}

    def run(sql, params):
        try:
            return con.execute(sql, params)
        except duckdb.Error as e:
            raise _SqlError(re.sub(r"^[A-Za-z ]*Error: ", "", str(e).strip().split("\n")[0] or "DuckDB failed")) from None

    for tile, name in tiles:

        def fail(msg, name=name) -> NoReturn:
            raise ValueError(f"{name}: {msg}")

        typ = tile.get("type")
        preset = presets.get(preset_key(tile)) if typ == "echarts" else None
        if typ not in ["kpi", "echarts", "pivot", "table", "text"]:
            fail(f'unknown type "{typ}"')
        if typ == "echarts" and not preset:
            fail(f'unknown preset "{tile.get("preset")}"')
        fmt = tile.get("format")
        if isinstance(fmt, str) and fmt not in ["number", "currency", "percent"]:
            fail(f'unknown format "{fmt}"; use number, currency, percent or {{ style, decimals, currency, unit }}')
        decimals = fmt.get("decimals") if isinstance(fmt, dict) else None
        if decimals is not None and not (isinstance(decimals, (int, float)) and not isinstance(decimals, bool) and 0 <= decimals <= 6 and decimals == int(decimals)):
            fail("format `decimals` must be a whole number from 0 to 6")
        for k in tile.get("option") or {}:
            if k in DATA_KEYS:
                fail(f'option key "{k}" binds data; data comes from the preset')
        click = tile.get("click")
        for dim in [] if click is None else click if isinstance(click, list) else [click]:
            if dim not in dims:
                fail(f'click on "{dim}", which is not declared in `dims`')

        # Spec 0008 §2: `brush` names one target along x (`date` or a dimension; range filters arrive in P2).
        brush = tile.get("brush")
        brush = [] if brush is None else brush if isinstance(brush, list) else [brush]
        if brush:
            if not (preset and tile.get("preset") in ["line", "area", "scatter"]):
                fail("`brush` is only for the line, area and scatter presets")
            if click is not None:
                fail("`brush` and `click` cannot be on the same tile")
            if len(brush) > 2:
                fail("`brush` takes one target, or two on a scatter (x, y)")
            if len(brush) == 2 and tile.get("preset") != "scatter":
                fail("a `brush` with two targets needs the scatter preset")
            for target in brush:
                if target == "date" and not config.get("date"):
                    fail("brush on `date`, but the config has no `date`")
                if target != "date" and target not in dims:
                    fail(f'brush on "{target}", which is not `date`, a range filter in `ranges` or a dimension in `dims`')
            if len(brush) == 2:
                fail(f'brush on "{brush[1]}" for y: the y target must be a range filter')
            if tile.get("preset") == "scatter" and brush[0] != "date":
                fail(f'brush on the dimension "{brush[0]}": a scatter has no category x; use line or area, or brush `date` or a range filter')

        # A table shows either a source (paged by the renderer) or a tile SQL result (spec 0005 §1).
        if typ == "table":
            if "source" in tile and "sql" in tile:
                fail("a table takes `source` or `sql`, not both")
            if "source" not in tile and "sql" not in tile:
                fail("a table needs `source` or `sql`")
            if "sql" in tile:
                if "columns" in tile:
                    fail("`columns` is not allowed with `sql`: the columns are the result's columns")
                if click is not None and not isinstance(click, str):
                    fail("`click` on a table names one dimension")
            else:
                if tile["source"] not in columns:
                    fail(f'source "{tile["source"]}" is not a source')
                if not isinstance(tile.get("columns"), list) or not tile["columns"]:
                    fail("a table needs `columns`")
                for c in tile["columns"]:
                    if c not in columns[tile["source"]]:
                        fail(f'column "{c}" is not in source "{tile["source"]}"')
                continue
        if typ == "text":
            continue
        if not isinstance(tile.get("sql"), str):
            fail("`sql` is required")

        required = preset["columns"] if preset else ["value"] if typ == "kpi" else [] if typ == "table" else ["r", "c", "v"]
        queries = [(tile["sql"], required)]
        if tile.get("compare"):
            queries.append((tile["compare"], ["value"]))
        if tile.get("spark"):
            queries.append((tile["spark"], ["x", "y"]))
        for sql, need in queries:
            for mode, state in [("noop", noop), ("sample", sample)]:
                try:
                    x, params = expand(sql, state, model["dims"], model["date"], columns, excluded(tile))
                except ValueError as e:
                    fail(str(e))
                try:
                    cur = run(f"SELECT * FROM ({x})", params)
                    have = [d[0] for d in cur.description]
                    cur.fetchall()
                except (_SqlError, duckdb.Error) as e:
                    fail(f"SQL failed{' with sample filter values' if mode == 'sample' else ''}: {e}")
                missing = [c for c in need if c not in have]
                if missing:
                    fail(f"missing result column{'s' if len(missing) > 1 else ''} {', '.join(f'\"{c}\"' for c in missing)} (got {', '.join(have) or 'none'})")
        # A brushed `date` axis has a date or timestamp type, read from the result's own column types.
        if brush:
            x, params = expand(tile["sql"], noop, model["dims"], model["date"], columns, excluded(tile))
            try:
                t = run(f"SELECT typeof(any_value(x)) AS x FROM ({x})", params).fetchone()[0]
            except _SqlError as e:
                fail(f"SQL failed: {e}")
            if brush[0] == "date" and not re.match(r"^(DATE|TIMESTAMP(_S|_MS|_NS| WITH TIME ZONE)?)$", t or ""):
                fail(f"brush on `date`: x is {t}, not a DATE or TIMESTAMP")
    return model, period


class _SqlError(Exception):
    pass
