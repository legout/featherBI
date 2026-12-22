"""Validate tile SQL against the declared tables in a locked read-only session."""

import json
import re
import sys
import tempfile
from importlib.resources import files
from pathlib import Path
from typing import Any, NoReturn

import duckdb

from .config import preset_key
from .filters import DATA_KEYS, build_model, col_of, default_range, excluded, expand
from .sources import ident, quote, rows, stage_live

MAPS = ["world", "europe", "germany"]
BIND_ROLES = ["x", "y", "color", "size", "name", "value", "lat", "lon"]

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
    if "integer" in types and type(value) is int:
        if not schema["minimum"] <= value <= schema["maximum"]:
            errors.append(f"{at}: must be between {schema['minimum']} and {schema['maximum']}")
    elif types and kind(value) not in types:
        return errors.append(f"{at}: must be {' or '.join(types)}")
    if "enum" in schema and not any(value == v and type(value) is type(v) for v in schema["enum"]):  # 0 == False in Python
        errors.append(f"{at}: must be one of {', '.join(str(v).lower() if isinstance(v, bool) else str(v) for v in schema['enum'])}")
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


# The language subtags the Node builder's Intl (Node 26, full ICU) supports, enumerated over every 2- and 3-letter code:
# the page formats with the viewer's Intl, and the build's stood in for it. Region and script subtags fall back to these.
INTL_LANGUAGES = frozenset(
    {
        "adp", "af", "afr", "agq", "ak", "aka", "alb", "als", "am", "amh", "ar", "ara", "arb", "arm", "ars", "as", "asa", "asm", "ast", "az", "aze",
        "azj", "ba", "bak", "bam", "baq", "bas", "be", "bel", "bem", "ben", "bez", "bg", "bgc", "bho", "bih", "blo", "bm", "bn", "bo", "bod", "bos",
        "br", "bre", "brx", "bs", "bua", "bul", "bur", "bxk", "bxr", "ca", "cat", "ccp", "ce", "ceb", "ces", "cgg", "che", "chi", "chr", "chv",
        "ckb", "cld", "cls", "cmn", "cnr", "cor", "cs", "csw", "cv", "cy", "cym", "cze", "da", "dan", "dav", "de", "deu", "dgo", "dje", "doi",
        "drh", "drw", "dsb", "dua", "dut", "dyo", "dz", "dzo", "ebu", "ee", "ekk", "el", "ell", "en", "eng", "eo", "epo", "es", "est", "et", "eu",
        "eus", "ewe", "ewo", "fa", "fao", "fas", "ff", "fi", "fil", "fin", "fo", "fr", "fra", "fre", "fry", "fuc", "ful", "fur", "fy", "ga", "gaa",
        "gaz", "gd", "geo", "ger", "gl", "gla", "gle", "glg", "glv", "gom", "gre", "gsw", "gu", "guj", "guz", "gv", "ha", "hau", "haw", "hbs", "he",
        "heb", "hi", "hin", "hr", "hrv", "hsb", "hu", "hun", "hy", "hye", "ia", "ibo", "ice", "id", "ie", "ig", "ii", "iii", "ile", "in", "ina",
        "ind", "is", "isl", "it", "ita", "iw", "ja", "jav", "jaw", "jgo", "ji", "jmc", "jpn", "jv", "jw", "ka", "kab", "kal", "kam", "kan", "kas",
        "kat", "kaz", "kde", "kea", "kgp", "khk", "khm", "khq", "ki", "kik", "kin", "kir", "kk", "kkj", "kl", "kln", "km", "kmr", "kn", "ko", "kok",
        "kor", "ks", "ksb", "ksf", "ksh", "ku", "kur", "kw", "kxv", "ky", "lao", "lav", "lb", "lg", "lij", "lin", "lit", "lmo", "ln", "lo", "lrc",
        "lt", "ltz", "lu", "lub", "lug", "luo", "luy", "lv", "lvs", "mac", "mai", "mal", "mao", "mar", "mas", "may", "mer", "mfe", "mg", "mgh",
        "mi", "mk", "mkd", "ml", "mlg", "mlt", "mn", "mni", "mo", "mol", "mon", "mr", "mri", "ms", "msa", "mt", "mua", "mup", "my", "mya", "mzn",
        "naq", "nb", "nd", "nde", "nds", "ne", "nep", "nl", "nld", "nmg", "nn", "nnh", "nno", "no", "nob", "nor", "npi", "nqo", "nso", "nus", "nyn",
        "oc", "oci", "om", "or", "ori", "orm", "ory", "os", "oss", "pa", "pan", "pbu", "pcm", "per", "pes", "pl", "plt", "pms", "pol", "por", "prg",
        "prp", "prs", "ps", "pt", "pus", "qu", "que", "quz", "raj", "rm", "rn", "ro", "rof", "roh", "ron", "ru", "rum", "run", "rus", "rw", "rwk",
        "sa", "sag", "sah", "san", "saq", "sat", "sbp", "sc", "scc", "scn", "scr", "sd", "se", "seh", "ses", "sg", "sh", "shi", "shn", "si", "sin",
        "sk", "sl", "slk", "slo", "slv", "sme", "smn", "sn", "sna", "snd", "so", "som", "sot", "spa", "spy", "sq", "sqi", "sr", "src", "srd", "srp",
        "st", "su", "sun", "sv", "sw", "swa", "swc", "swe", "swh", "syr", "szl", "ta", "tam", "tat", "te", "tel", "teo", "tg", "tgk", "tgl", "th",
        "tha", "ti", "tib", "tir", "tk", "tl", "tn", "tnf", "to", "tok", "ton", "tr", "tsn", "tt", "tuk", "tur", "twi", "twq", "tyv", "tzm", "ug",
        "uig", "uk", "ukr", "ur", "urd", "uz", "uzb", "uzn", "vai", "vec", "vi", "vie", "vmw", "vun", "wae", "wel", "wo", "wol", "xh", "xho", "xnr",
        "xog", "yav", "ydd", "yi", "yid", "yo", "yor", "yrl", "yue", "zgh", "zh", "zho", "zsm", "zu", "zul"
    }
)


def _alpha(x, lo, hi):
    return lo <= len(x) <= hi and x.isascii() and x.isalpha()


def _alnum(x, lo, hi):
    return lo <= len(x) <= hi and x.isascii() and x.isalnum()


def _language_id(s, i):
    """Index after the unicode_language_id at s[i] (language, script, region, distinct variants), or None."""
    if not (i < len(s) and (_alpha(s[i], 2, 3) or _alpha(s[i], 5, 8))):
        return None
    i += 1
    if i < len(s) and _alpha(s[i], 4, 4):
        i += 1
    if i < len(s) and (_alpha(s[i], 2, 2) or (len(s[i]) == 3 and s[i].isascii() and s[i].isdigit())):
        i += 1
    seen = set()
    while i < len(s) and (_alnum(s[i], 5, 8) or (_alnum(s[i], 4, 4) and s[i][0].isdigit())):
        if s[i] in seen:
            return None  # Intl throws on a repeated variant
        seen.add(s[i])
        i += 1
    return i


def locale_supported(tag):
    """Whether the Node builder's Intl.NumberFormat.supportedLocalesOf(tag) is non-empty: the whole tag is a structurally
    valid Unicode BCP 47 locale id (ECMA-402) and its language is one Intl supports."""
    if not tag.isascii():  # before lower(): "K" (Kelvin sign) would fold to an ASCII "k"
        return False
    s = tag.lower().split("-")
    i = _language_id(s, 0)
    if i is None or s[0] not in INTL_LANGUAGES:
        return False
    singletons = set()
    while i < len(s):
        x = s[i]
        if not _alnum(x, 1, 1) or x in singletons:
            return False
        singletons.add(x)
        i += 1
        start = i
        if x == "x":  # private use runs to the end
            while i < len(s) and _alnum(s[i], 1, 8):
                i += 1
            return start < i == len(s)
        if x == "u":  # attributes, then keywords (key, types)
            while i < len(s) and _alnum(s[i], 3, 8):
                i += 1
            while i < len(s) and _alnum(s[i], 2, 2) and s[i][1].isalpha():
                i += 1
                while i < len(s) and _alnum(s[i], 3, 8):
                    i += 1
        elif x == "t":  # an optional language id, then fields (key, one or more values)
            if i < len(s) and _alpha(s[i], 2, 8) and len(s[i]) != 4:
                i = _language_id(s, i)
                if i is None:
                    return False
            while i < len(s) and _alnum(s[i], 2, 2) and s[i][0].isalpha() and s[i][1].isdigit():
                i += 1
                values = i
                while i < len(s) and _alnum(s[i], 3, 8):
                    i += 1
                if i == values:
                    return False
        else:
            while i < len(s) and _alnum(s[i], 2, 8):
                i += 1
        if i == start:
            return False
    return True


# Spec 0018 §3: a text tile's place for a value, `{{value:<name>}}`; the name as written, compared exactly.
VALUE = re.compile(r"\{\{\s*value:\s*([^{}\s]+)\s*\}\}")
PARAM_KEYS = {"number": ["type", "label", "default", "min", "max", "step"], "choice": ["type", "label", "options", "default"]}
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}")


LABEL_SLOT = re.compile(r"\{(\w+)\}")


def check_labels(config):
    """Spec 0018 §5: `labels` overrides page texts by key; each override keeps exactly its key's slots. -> [message]."""
    labels = config.get("labels")
    if not isinstance(labels, dict):
        return []
    # pi-lens-ignore: unchecked-throwing-call-python
    known = json.loads(PACKAGE.joinpath("assets/labels.json").read_text(encoding="utf-8"))["en"]
    errors = []
    for key, text in labels.items():
        if key not in known:
            errors.append(f"labels: `{key}` is not a page text; see the label keys in references/config.md")
        elif not isinstance(text, str):
            errors.append(f"labels.{key}: must be text")
        elif sorted(LABEL_SLOT.findall(text)) != sorted(LABEL_SLOT.findall(known[key])):
            def slots(s):
                return ", ".join(f"{{{n}}}" for n in LABEL_SLOT.findall(s)) or "no slot"
            errors.append(f"labels.{key}: has {slots(text)} but must have {slots(known[key])}, as in “{known[key]}”")
    return errors


def check_params(config, dims, reserved):
    """Spec 0018 §1: each rejection names the key. -> [message]."""
    params = config.get("params")
    if not isinstance(params, dict):
        return []
    errors = []
    ranges = config.get("ranges") if isinstance(config.get("ranges"), dict) else {}
    for name, spec in params.items():
        at = f"params.{name}"
        if not NAME.fullmatch(name):
            errors.append(f"params: `{name}` is not a name; use letters, digits and _ (at most 64), not starting with a digit")
            continue
        if name in dims:
            errors.append(f"params: `{name}` is also a dimension; name the parameter differently")
        if name in ranges:
            errors.append(f"params: `{name}` is also a range filter; name the parameter differently")
        if name in {**reserved, "zoom": None}:
            errors.append(f"params: `{name}` is reserved in the URL hash; name the parameter differently")
        typ = spec.get("type")
        if typ not in PARAM_KEYS:
            errors.append(f"{at}.type: must be number or choice" if "type" in spec else f"{at}: needs `type`, number or choice")
            continue
        for key in spec:
            if key not in PARAM_KEYS[typ]:
                errors.append(f"{at}: unknown key `{key}`; a {typ} parameter has {', '.join(PARAM_KEYS[typ])}")
        if "label" in spec and not isinstance(spec["label"], str):
            errors.append(f"{at}.label: must be text")
        if "default" not in spec:
            errors.append(f"{at}: needs `default`")
            continue
        d = spec["default"]
        if typ == "number":
            for key in ["min", "max", "step"]:
                if key in spec and not number(spec[key]):
                    errors.append(f"{at}.{key}: must be a number")
            if not number(d):
                errors.append(f"{at}.default: must be a number")
                continue
            lo, hi, step = spec.get("min"), spec.get("max"), spec.get("step")
            if number(lo) and number(hi) and lo > hi:
                errors.append(f"{at}: min ({lo}) is above max ({hi})")
            elif (number(lo) and d < lo) or (number(hi) and d > hi):
                errors.append(f"{at}.default: {d} must be between min and max")
            if "step" in spec and number(step) and step <= 0:
                errors.append(f"{at}.step: must be greater than 0")
            elif number(step) and not on_step(d, lo if number(lo) else 0, step):
                errors.append(f"{at}.default: {d} is not on the step grid ({lo if number(lo) else 0} + n × {step})")
        else:
            options = spec.get("options")
            if not isinstance(options, list) or not options:
                errors.append(f"{at}.options: must be a list of at least one text or number")
                continue
            kinds = {kind(o) for o in options}
            if not kinds <= {"string", "number"}:
                errors.append(f"{at}.options: each option must be a text or a number")
            elif len(kinds) > 1:
                errors.append(f"{at}.options: all options must be of one type, text or number")
            elif len({json.dumps(o) for o in options}) < len(options):
                errors.append(f"{at}.options: an option is listed more than once")
            elif not any(d == o and kind(d) == kind(o) for o in options):
                errors.append(f"{at}.default: must be one of its options")
    return errors


def number(v):
    """A YAML number: an int or a float, not a boolean."""
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def on_step(value, base, step):
    """`value` is base + n × step for a whole n, up to the rounding of doubles at the values' scale (filters.mjs onStep)."""
    n = round((value - base) / step)
    return abs(value - (base + n * step)) <= 4 * sys.float_info.epsilon * max(abs(value), abs(base), abs(step), 1)


def check_config(config):
    errors = []
    # pi-lens-ignore: unchecked-throwing-call-python
    check(config, json.loads(PACKAGE.joinpath("schema/dashboard.schema.json").read_text(encoding="utf-8")), "config", errors)
    dims = config.get("dims") or {}
    reserved = {"date": "date range", "tab": "open tab"}
    for name in [n for n in reserved if n in dims]:
        errors.append(f"dims: `{name}` is reserved for the {reserved[name]} in the URL hash; name the dimension differently")
    # Spec 0008 §1: a range filter shares the URL hash's names with the dimensions, the date range and the open tab.
    for name in config.get("ranges") or {} if isinstance(config.get("ranges"), dict) else []:
        if name in dims:
            errors.append(f"ranges: `{name}` is also a dimension; name the range filter differently")
        if name in reserved:
            errors.append(f"ranges: `{name}` is reserved for the {reserved[name]} in the URL hash; name the range filter differently")
    errors += check_params(config, dims, reserved)
    errors += check_labels(config)
    if ("tiles" in config) == ("sections" in config):
        errors.append("give either `tiles` or `sections`, not both" if "tiles" in config else "give `tiles` or `sections`")
    if "layout" in config and "sections" not in config:
        errors.append("`layout` is only allowed with `sections`")
    if isinstance(config.get("locale"), str) and not locale_supported(config["locale"]):
        errors.append(f'locale: "{config["locale"]}" is not a locale this build supports (a BCP 47 tag such as de-DE)')
    return errors


def validate(config, snapshots, live):
    """Check the config and every tile against the declared tables; -> (filter model, period). Raises naming the tile."""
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

    # pi-lens-ignore: unchecked-throwing-call-python
    presets = {p.name[:-5]: json.loads(p.read_text(encoding="utf-8")) for p in PACKAGE.joinpath("assets/presets").iterdir() if p.name.endswith(".json")}
    with tempfile.TemporaryDirectory(prefix="featherbi-validate-") as tmp:
        # Only the declared tables enter this database. Reopen read-only for the tile checks.
        db = str(Path(tmp, "snapshot.duckdb"))
        with duckdb.connect(db) as writer:
            for name, data in snapshots.items():
                f = Path(tmp, f"{name}.parquet")
                # pi-lens-ignore: unchecked-throwing-call-python
                f.write_bytes(data)
                writer.execute(f"CREATE TABLE {ident(name)} AS SELECT * FROM read_parquet({quote(f)})")
            for name, spec in live.items():
                stage_live(writer, name, spec)
        with duckdb.connect(db, read_only=True) as con:
            types = {}
            for r in rows(con, "SELECT table_name AS t, column_name AS c, data_type AS type FROM information_schema.columns ORDER BY ordinal_position"):
                types.setdefault(r["t"], {})[r["c"]] = r["type"]
            columns = {t: list(cs) for t, cs in types.items()}
            check_ranges(config, columns, types)
            # pi-lens-ignore: python-sql-injection -- fixed lock statements, no author input
            con.execute(LOCK)
            model, period = _check_tiles(config, tiles, presets, columns, types, con)
            if live:
                for name, spec in live.items():
                    spec["contract"] = [{"name": col, "type": typ} for col, typ in types[name].items()]
                # The page derives these from all available tables at load time, not from stale live values.
                model["options"] = {key: [] for key in model["options"]}
                model["range"] = default_range(model["date"], [])
                if "limits" in model:
                    model["limits"] = {key: {"min": None, "max": None} for key in model["limits"]}
                period = None
            return model, period


BRUSH_PRESETS = ["line", "area", "scatter"]
NO_AXIS_PRESETS = ["pie", "donut", "gauge", "funnel", "sunburst", "treemap", "sankey"]
ZOOM_SERIES = {"bar", "line", "scatter", "boxplot", "candlestick", "effectScatter", "pictorialBar"}
SELECT_ROLES = ["x", "y", "color", "name"]
VEGA_SELECT_ROLES = ["x", "y", "color"]
VEGA_COMPOSITE = ["concat", "hconcat", "vconcat", "facet", "repeat"]
COLUMN_ROLE: dict[str, str] = {"source": "x", "target": "y", "series": "color"}  # a preset column named by its encoding role

# A scalar number type, as a range filter and a brushed value axis need it: `INTEGER[]` is not one.
NUMERIC = re.compile(r"U?(TINY|SMALL|BIG|HUGE)INT|U?INTEGER|FLOAT|DOUBLE|DECIMAL\(\d+,\d+\)")


def check_ranges(config, columns, types):
    """Spec 0008 §1: a range filter's column is in at least one source, and numeric wherever it is."""
    for name, spec in (config.get("ranges") or {}).items():
        found = [(t, (spec.get("cols") or {}).get(t, spec.get("col"))) for t in columns]
        found = [(t, c) for t, c in found if c in columns[t]]
        if not found:
            named = dict.fromkeys(c for c in [spec.get("col"), *(spec.get("cols") or {}).values()] if c is not None)
            raise ValueError(f"ranges: `{name}`: column {', '.join(f'\"{c}\"' for c in named)} is not in any source")
        for t, c in found:
            if not NUMERIC.fullmatch(types[t][c]):
                raise ValueError(f'ranges: `{name}`: column "{c}" of source "{t}" is {types[t][c]}, not numeric; a range filter needs a number column')


def _check_tiles(config, tiles, presets, columns, source_types, con):
    model, period = build_model(config, columns, lambda sql: rows(con, sql), source_types)
    parameters = {"params": config.get("params") or {}, "values": {}}  # spec 0018 §1: each at its default
    noop = {"dims": {}, "from": None, "to": None}
    sample = {"dims": {k: [v[0]] for k, v in model["options"].items() if v}, **model["range"], "ranges": model.get("limits", {})}
    dims = config.get("dims") or {}
    ranges = config.get("ranges") or {}

    def run(sql, params):
        try:
            # pi-lens-ignore: python-sql-injection -- trusted author SQL with all filter values bound
            return con.execute(sql, params)
        except duckdb.Error as e:
            raise _SqlError(re.sub(r"^[A-Za-z ]*Error: ", "", str(e).strip().split("\n")[0] or "DuckDB failed")) from None

    def described(sql, exclude, where, wrap=True):
        """The result columns of `sql`, run with no filter and then with a sample value per filter: [(mode, description)].
        A failure raises, prefixed with `where` (the tile, and the query of a custom tile)."""
        out = []
        for mode, state in [("noop", noop), ("sample", sample)]:
            try:
                x, params = expand(sql, state, model["dims"], model["date"], columns, exclude, model.get("ranges"), parameters)
            except ValueError as e:
                raise ValueError(f"{where}: {e}") from None
            try:
                # Unwrapped, a result keeps duplicate column names, which a subquery would rename.
                cur = run(f"SELECT * FROM ({x})" if wrap else x, params)
                description = cur.description
                cur.fetchall()
            except (_SqlError, duckdb.Error) as e:
                raise ValueError(f"{where}: SQL failed{' with sample filter values' if mode == 'sample' else ''}: {e}") from None
            out.append((mode, description))
        return out

    zooms: dict = {}  # zoom key (a sync group, else a tile id) -> the kinds of its windows, `date` and `number`
    for position, (tile, name) in enumerate(tiles, 1):

        def fail(msg, name=name) -> NoReturn:
            raise ValueError(f"{name}: {msg}")

        typ = tile.get("type")
        preset = presets.get(preset_key(tile)) if typ == "echarts" else None
        if typ not in ["kpi", "echarts", "pivot", "table", "text", "custom", "vega", "control"]:
            fail(f'unknown type "{typ}"')
        # Spec 0018 §2: a control tile shows declared inputs, each once, and runs no query.
        if typ == "control":
            listed = tile.get("controls")
            if not isinstance(listed, list) or not listed:
                fail("`controls` needs at least one parameter, dimension, range or `date`")
            declared = {*dims, *ranges, *(config.get("params") or {}), *(["date"] if config.get("date") else [])}
            for k, item in enumerate(listed):
                if not isinstance(item, str) or item not in declared:
                    fail(f'`controls`: "{item}" is no parameter, dimension, range or date of this dashboard')
                if item in listed[:k]:
                    fail(f'`controls`: "{item}" is listed twice')
            continue
        # A Vega-Lite tile (spec 0012 §4): the page puts the query's rows in as `data.values`, and the build checks nothing else
        # in the spec — Vega-Lite's own message names a wrong field in the tile.
        if typ == "vega":
            if not isinstance(tile.get("spec"), dict):
                fail("`spec` is required and must be a Vega-Lite object")
            if "data" in tile["spec"]:
                fail("`spec` must not set `data`; the page puts the tile's query rows in")
        # A free tile (spec 0012 §3) names no preset: its `option` shapes the chart and `bind` says which result column feeds what.
        free = typ == "echarts" and tile.get("preset") is None
        if typ == "echarts" and not preset and not free:
            fail(f'unknown preset "{tile.get("preset")}"')
        if free:
            bound = tile.get("bind")
            option = tile.get("option")
            if not isinstance(option, dict) or not option.get("series"):
                fail("a tile without `preset` needs an `option` with `series`")
            if not isinstance(bound, dict) or not bound or any(k not in BIND_ROLES or not isinstance(v, str) for k, v in bound.items()):
                fail(f"a tile without `preset` needs a `bind` from {', '.join(BIND_ROLES)} to result columns")
            for series in option["series"] if isinstance(option["series"], list) else [option["series"]]:
                for k in series if isinstance(series, dict) else []:
                    if k in DATA_KEYS:
                        fail(f'series key "{k}" binds data; data comes from `bind`')
                if isinstance(series, dict) and series.get("type") == "map" and series.get("map") not in MAPS:
                    fail(f'map "{series.get("map")}" is not one of the three the page embeds: {", ".join(MAPS)}')
        elif typ == "echarts" and "bind" in tile:
            fail("`bind` is for a tile without `preset`")
        def check_format(fmt, where=""):
            if isinstance(fmt, str) and fmt not in ["number", "currency", "percent"]:
                fail(f'{where}unknown format "{fmt}"; use number, currency, percent or {{ style, decimals, currency, unit }}')
            decimals = fmt.get("decimals") if isinstance(fmt, dict) else None
            if decimals is not None and not (isinstance(decimals, (int, float)) and not isinstance(decimals, bool) and 0 <= decimals <= 6 and decimals == int(decimals)):
                fail(f"{where}format `decimals` must be a whole number from 0 to 6")

        check_format(tile.get("format"))
        for k in tile.get("option") or {}:
            if k in DATA_KEYS:
                fail(f'option key "{k}" binds data; data comes from the preset')
        # Spec 0013 §4: only a scatter chart has a lasso; `excluded` would otherwise leave the key out of a tile that offers none.
        if typ != "echarts" and (tile.get("lasso") is not None or (isinstance(tile.get("select"), dict) and "key" in tile["select"])):
            fail(f"`lasso` and `select.key` are for an ECharts scatter chart, not a {typ} tile")
        click = tile.get("click")
        for dim in [] if click is None else click if isinstance(click, list) else [click]:
            if dim not in dims:
                fail(f'click on "{dim}", which is not declared in `dims`')

        # Spec 0013 §3: `select` maps roles (x, y, color, name) to the dimension, range or `date` a gesture sets. A legacy `click`
        # or `brush` gets the same normalized `select`, which the page reads and `excluded` leaves out; a `click` tile keeps
        # filtering itself. The renderer consumes the roles its gestures use (brush: x and y; click: the preset's click columns).
        brush = tile.get("brush")
        select: Any = tile.get("select")
        explicit = select is not None
        brushes = typ == "echarts" and tile.get("preset") in BRUSH_PRESETS
        columns_of: dict[str, str] = {}  # role -> the result column that carries it
        if typ == "echarts":
            bound = tile.get("bind") or {}
            # A horizontal bar draws SQL `y` along the physical x axis and SQL `x` along y (its `encode`): a role is the axis.
            flip = {"x": "y", "y": "x"} if tile.get("preset") == "hbar" else {}
            if preset is not None:
                for c in [*preset["columns"], *preset.get("optional", [])]:
                    role = str(COLUMN_ROLE.get(c, c))
                    role = flip.get(role, role)
                    if role in SELECT_ROLES:
                        columns_of.setdefault(role, c)
                if tile.get("preset") == "histogram":
                    columns_of.setdefault("x", "lo")  # a span runs along the bins' value axis
            else:
                columns_of = {r: c for r, c in bound.items() if r in SELECT_ROLES}
            clicks = [flip.get(str(COLUMN_ROLE.get(c, c)), str(COLUMN_ROLE.get(c, c))) for c in preset["click"]] if preset is not None else ["name" if "name" in bound and "x" not in bound else "x"]
            # Spec 0013 §4: `lasso: <dim>` (or `select: {key: <dim>}`) names the dimension a lasso sets; the key is no axis role.
            lasso = tile.get("lasso")
            if isinstance(select, dict) and "key" in select:
                if lasso is not None:
                    fail("`select.key` and `lasso` both name the key; give one")
                lasso = select["key"]
                select = {r: t for r, t in select.items() if r != "key"} or None
                explicit = select is not None
                tile.pop("select") if select is None else tile.update(select=select)
            if lasso is not None:
                if lasso not in dims:
                    fail(f'lasso on "{lasso}", which is not declared in `dims`')
                series = (tile.get("option") or {}).get("series")
                free_scatter = preset is None and "x" in bound and "y" in bound and any(isinstance(i, dict) and i.get("type") == "scatter" for i in (series if isinstance(series, list) else [series]))
                if tile.get("preset") != "scatter" and not free_scatter:
                    fail("`lasso` is for the scatter preset, or a free chart with a scatter series and `bind` x and y")
                tile["lasso"] = lasso
            if explicit:
                if click is not None or brush is not None:
                    fail("`select` cannot be on the same tile as `click` or `brush`")
                if isinstance(select, str):
                    default = clicks[0] if tile.get("preset") == "hbar" and select in dims else "x" if "x" in columns_of else "name" if "name" in columns_of else None
                    select = {default: select} if default else None
                    if select is None and (select_str := tile.get("select")) is not None and tile.get("preset") in NO_AXIS_PRESETS and (select_str == "date" or select_str in ranges):
                        fail(f'select on {"`date`" if select_str == "date" else "the range filter " + chr(34) + select_str + chr(34)}: the {tile.get("preset")} preset has no axis to span; select a dimension instead')
                elif isinstance(select, list):
                    select = dict(zip(["x", "y"], select, strict=True)) if len(select) == 2 else None
                if not isinstance(select, dict) or not select or not all(isinstance(t, str) for t in select.values()):
                    fail("`select` is a target name, a list of two (x, y) or a mapping by role (x, y, color, name)")
                for role, target in select.items():
                    if role not in SELECT_ROLES:
                        fail(f'`select` role "{role}" is not one of {", ".join(SELECT_ROLES)}')
                    if role not in columns_of:
                        fail(f'`select` role "{role}": {"the " + str(tile.get("preset")) + " preset has no such column" if preset is not None else "`bind` has no " + role}')
                    if target == "date" and not config.get("date"):
                        fail(f'select on `date` for role "{role}", but the config has no `date`')
                    if target != "date" and target not in ranges and target not in dims:
                        fail(f'select on "{target}" for role "{role}", which is not `date`, a range filter in `ranges` or a dimension in `dims`')
                    if (target == "date" or target in ranges) and tile.get("preset") in NO_AXIS_PRESETS:
                        fail(f'select on {"`date`" if target == "date" else "the range filter " + chr(34) + target + chr(34)} for role "{role}": the {tile.get("preset")} preset has no axis to span; select a dimension instead')
                tile["select"] = select
                if brushes and "x" in select:
                    brush = [select["x"], *([select["y"]] if tile.get("preset") == "scatter" and "y" in select else [])]
            elif brush is not None:
                tile["select"] = dict(zip(["x", "y"], brush if isinstance(brush, list) else [brush], strict=False))
            elif click is not None:
                tile["select"] = dict(zip(clicks, click if isinstance(click, list) else [click], strict=False))
        elif typ == "vega" and explicit:
            # A Vega-Lite tile (spec 0013 §5): `select` maps an encoding of a single or layered spec to the filter a selection sets.
            # The role is the encoding channel; its field is a column of the result, which the checks below type for the target.
            spec = tile["spec"]
            if click is not None:
                fail("`select` cannot be on the same tile as `click`")
            if any(k in spec for k in VEGA_COMPOSITE):
                fail(f"`select` covers a single or layered spec, not {', '.join(k for k in VEGA_COMPOSITE if k in spec)}")
            if not isinstance(select, dict) or not select or not all(isinstance(t, str) for t in select.values()):
                fail("`select` is a mapping from an encoding (x, y, color) to the target name")
            units = [spec, *(u for u in spec.get("layer") or [] if isinstance(u, dict))]
            for role, target in select.items():
                if role not in VEGA_SELECT_ROLES:
                    fail(f'`select` role "{role}" is not one of {", ".join(VEGA_SELECT_ROLES)}')
                encoded = next((e for u in units if isinstance(e := (u.get("encoding") or {}).get(role), dict) and isinstance(e.get("field"), str)), None)
                if encoded is None:
                    fail(f'`select` role "{role}": the spec has no `{role}` encoding with a `field`')
                columns_of[role] = encoded["field"]
                if role == "color" and (target == "date" or target in ranges):
                    fail(f'select on {"`date`" if target == "date" else "the range filter " + chr(34) + target + chr(34)} for role "color": a legend or colour selects a dimension')
                # An author's own selection that matches the encoding takes precedence, so its kind has to fit the target.
                for u in units:
                    for param in u.get("params") or []:
                        sel = param.get("select") if isinstance(param, dict) else None
                        sel = {"type": sel} if isinstance(sel, str) else sel
                        if not isinstance(sel, dict) or param.get("bind") == "scales" or sel.get("bind") == "scales":
                            continue
                        if role in (sel.get("encodings") or []) or encoded["field"] in (sel.get("fields") or []):
                            # A set on a categorical axis may be dragged (interval) or picked (point); other dimensions are picked, ranges and dates dragged.
                            want = ["interval", "point"] if target in dims and role in ("x", "y") and encoded.get("type") in ("nominal", "ordinal") else ["point"] if target in dims else ["interval"]
                            if sel.get("type") not in want:
                                fail(f'select on "{target}" for role "{role}" needs a {" or ".join(want)} selection, but the spec\'s parameter "{param.get("name")}" is a {sel.get("type")} selection')
                if target == "date" and not config.get("date"):
                    fail(f'select on `date` for role "{role}", but the config has no `date`')
                if target != "date" and target not in ranges and target not in dims:
                    fail(f'select on "{target}" for role "{role}", which is not `date`, a range filter in `ranges` or a dimension in `dims`')
            tile["select"] = select
        elif explicit:
            fail("`select` is for echarts and vega tiles")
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
                if target != "date" and target not in ranges and target not in dims:
                    fail(f'brush on "{target}", which is not `date`, a range filter in `ranges` or a dimension in `dims`')
            if len(brush) == 2 and brush[1] not in ranges:
                fail(f'brush on "{brush[1]}" for y: the y target must be a range filter')
            if tile.get("preset") == "scatter" and brush[0] != "date" and brush[0] not in ranges:
                fail(f'brush on the dimension "{brush[0]}": a scatter has no category x; use line or area, or brush `date` or a range filter')

        # Spec 0013 §6 (task 8): a tile links its zoom window on one primary axis, x when eligible, else y: a DATE on a line or area
        # (daily categories) or a scatter's time axis is a civil-date window, a number a numeric one. The key is its sync group, else
        # its id, else `tile-<position>`. The renderer reads `zoomKey`/`zoomAxis`; the page's `zooms` holds each key's kind.
        zoom = tile.get("zoom")
        series = [i for i in (lambda o: o if isinstance(o, list) else [o])((tile.get("option") or {}).get("series")) if isinstance(i, dict)]
        cartesian = free and "x" in (tile.get("bind") or {}) and any(i.get("type") in ZOOM_SERIES for i in series)
        units = [tile["spec"], *(u for u in tile["spec"].get("layer") or [] if isinstance(u, dict))] if typ == "vega" else []
        # An author's own scale-bound parameter is the tile's viewport: the page links it instead of adding a competing one.
        owned = next(
            (p for u in [*units, *([tile["spec"]] if typ == "vega" else [])] for p in u.get("params") or [] if isinstance(p, dict) and (p.get("bind") == "scales" or (isinstance(p.get("select"), dict) and p["select"].get("bind") == "scales"))),
            None,
        )
        # A standard preset is eligible by its actual axes (a category x over one value y, or two value axes) and plain series; its
        # columns x and y are then what the axes show.
        shape = (preset or {}).get("option") or {}
        plain = preset is not None and {"x", "y"} <= set(preset["columns"]) and isinstance(shape.get("xAxis"), dict) and isinstance(shape.get("yAxis"), dict) and {shape["xAxis"].get("type"), shape["yAxis"].get("type")} <= {"category", "value"} and "value" in (shape["xAxis"].get("type"), shape["yAxis"].get("type")) and all(i.get("type") in ("bar", "line", "scatter") for i in shape.get("series") or [])
        capable = (typ == "echarts" and (tile.get("preset") in BRUSH_PRESETS or cartesian or plain)) or (typ == "vega" and not any(k in tile["spec"] for k in VEGA_COMPOSITE))
        if isinstance(zoom, dict) and not capable:
            fail("`zoom: {sync}` is for a chart with a line, area, scatter or bar preset, a free chart with a cartesian series, or a Vega-Lite tile")
        if capable and zoom is not False:
            kinds: dict[str, str | None] = {}
            if typ == "vega":
                bound_roles = (owned.get("select", {}).get("encodings") if isinstance(owned.get("select"), dict) else None) or ["x", "y"] if owned else ["x", "y"]
                for role in ("x", "y"):
                    encoded = next((e for u in units if isinstance(e := (u.get("encoding") or {}).get(role), dict) and isinstance(e.get("field"), str)), None)
                    t = (encoded or {}).get("type")
                    kinds[role] = ("date" if t == "temporal" else "number" if t == "quantitative" else None) if role in bound_roles else None
            else:
                x, params = expand(tile["sql"], noop, model["dims"], model["date"], columns, excluded(tile), model.get("ranges"), parameters)
                # `hbar` draws its result's `y` on the physical x axis and `x` (the category) on y; the link follows the axis.
                swap = tile.get("preset") == "hbar"
                try:  # a column the result lacks is left to the missing-column diagnostic below, not inferred here
                    # pi-lens-ignore: python-sql-injection -- trusted author SQL
                    have = {d[0] for d in run(f"SELECT * FROM ({x}) LIMIT 0", params).description}
                except _SqlError:
                    have = None
                for role in ("x", "y"):
                    column = ({"x": "y", "y": "x"}[role] if swap else role) if preset is not None else tile["bind"].get(role)
                    if column is None or (preset is not None and column not in preset["columns"]) or (have is not None and column not in have):
                        continue
                    category = preset is not None and (shape.get(f"{role}Axis") or {}).get("type") == "category"
                    try:
                        # pi-lens-ignore: python-sql-injection -- trusted author SQL; the quoted column is a preset or `bind` name
                        t = run(f'SELECT typeof(any_value("{column.replace(chr(34), chr(34) * 2)}")) FROM ({x})', params).fetchone()[0]
                    except _SqlError as e:
                        fail(f"SQL failed: {e}")
                    kinds[role] = "date" if role == "x" and t == "DATE" else "number" if NUMERIC.fullmatch(t or "") and not category else None
            # An author's own `dataZoom` components decide which axes of a free chart can be linked.
            given = [d for d in (lambda o: o if isinstance(o, list) else [] if o is None else [o])((tile.get("option") or {}).get("dataZoom")) if isinstance(d, dict)] if free else []
            if given:
                kinds = {r: k for r, k in kinds.items() if any(f"{r}AxisIndex" in d or (r == "x" and not any(key.endswith("AxisIndex") for key in d)) for d in given)}
            axis = next((r for r in ("x", "y") if kinds.get(r)), None)
            key = zoom["sync"] if isinstance(zoom, dict) else tile.get("id") or f"tile-{position}"
            if axis and key and (typ != "echarts" or tile.get("preset") in BRUSH_PRESETS or cartesian or plain):
                tile["zoomAxis"] = axis
                tile["zoomKey"] = key
                tile["zoomKind"] = kinds[axis]
                if owned:
                    tile["zoomParam"] = owned["name"]
                zooms.setdefault(key, []).append(kinds[axis]) if kinds[axis] not in zooms.get(key, []) else None

        def check_table(result, tile=tile):
            for column, field in tile.get("fields", {}).items():
                where = f'fields: "{column}": '
                if column not in result:
                    fail(where + "not a table column")
                check_format(field.get("format"), where)
                if field.get("bar") and field.get("heatmap"):
                    fail(where + "cannot combine bar and heatmap")
                if (field.get("bar") or field.get("heatmap")) and not NUMERIC.fullmatch(result[column]):
                    fail(where + "bar and heatmap require a numeric column")
            for column, agg in tile.get("footer", {}).items():
                if column not in result:
                    fail(f'footer: "{column}" is not a table column')
                if agg in ("sum", "avg") and not NUMERIC.fullmatch(result[column]):
                    fail(f'footer: "{column}": {agg} requires a numeric column')

        if typ == "table":
            if "source" in tile and "sql" in tile:
                fail("a table takes `source` or `sql`, not both")
            if "source" not in tile and "sql" not in tile:
                fail("a table needs `source` or `sql`")
            if click is not None and not isinstance(click, str):
                fail("`click` on a table names one dimension")
            if "sql" in tile:
                if "columns" in tile:
                    fail("`columns` is not allowed with `sql`: the columns are the result's columns")
            else:
                if tile["source"] not in columns:
                    fail(f'source "{tile["source"]}" is not a source')
                if not isinstance(tile.get("columns"), list) or not tile["columns"]:
                    fail("a table needs `columns`")
                for c in tile["columns"]:
                    if c not in columns[tile["source"]]:
                        fail(f'column "{c}" is not in source "{tile["source"]}"')
                if click is not None:
                    column = col_of(dims[click], tile["source"])
                    if column not in tile["columns"]:
                        fail(f'click on "{click}" requires "{column}" in `columns`')
                check_table({c: source_types[tile["source"]][c] for c in tile["columns"]})
                continue
        if typ == "text":
            # Spec 0018 §3: each `{{value:<name>}}` has a `values` entry and each entry is used; a query returns one `value` column.
            values = tile.get("values") or {}
            used = list(dict.fromkeys(VALUE.findall(str(tile.get("markdown") or ""))))
            for value in values:
                if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", value):
                    fail(f'value "{value}": the name must match ^[A-Za-z_][A-Za-z0-9_]{{0,63}}$')
            for value in used:
                if value not in values:
                    fail(f'`{{{{value:{value}}}}}` in `markdown` has no entry in `values`')
            for value, spec in values.items():
                if value not in used:
                    fail(f'value "{value}" is not used in `markdown`; use it as {{{{value:{value}}}}} or remove it')
                if not isinstance(spec, dict) or not isinstance(spec.get("sql"), str):
                    fail(f'value "{value}": `sql` is required')
                check_format(spec.get("format"), f'value "{value}": ')
                for _, description in described(spec["sql"], excluded(tile), f'{name}: value "{value}"'):
                    have = [d[0] for d in description]
                    if have != ["value"]:
                        fail(f'value "{value}": the query must return one column named "value" (got {", ".join(have) or "none"})')
            continue
        if typ == "custom":
            if not isinstance(tile.get("entry"), str) or not tile["entry"]:
                fail("`entry` is required and must name a local ES module")
            queries = tile.get("queries")
            if not isinstance(queries, dict) or not queries:
                fail("`queries` needs at least one named SQL query")
            recorded = {}
            for query, sql in queries.items():
                if not isinstance(query, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", query):
                    fail(f'query "{query}": the name must match ^[A-Za-z_][A-Za-z0-9_]{{0,63}}$')
                if not isinstance(sql, str):
                    fail(f'query "{query}": SQL must be a string')
                for mode, description in described(sql, excluded(tile), f'{name}: query "{query}"', wrap=False):
                    names = [d[0] for d in description]
                    duplicate = next((c for c in dict.fromkeys(names) if names.count(c) > 1), None)
                    if duplicate is not None:
                        fail(f'query "{query}": duplicate result column "{duplicate}"')
                    def has_union(t):
                        return t.id == "union" or (t.id in {"list", "array", "struct", "map"} and any(has_union(child) for key, child in t.children if not (t.id == "array" and key == "size")))
                    for column in description:
                        if has_union(column[1]):
                            fail(f'query "{query}": column "{column[0]}" has the UNION data type, which custom tiles do not support')
                    if mode == "noop":
                        recorded[query] = [{"name": d[0], "type": str(d[1])} for d in description]
            tile["queryTypes"] = recorded
            continue
        if not isinstance(tile.get("sql"), str):
            fail("`sql` is required")

        required = preset["columns"] if preset else list(dict.fromkeys(tile["bind"].values())) if free else ["value"] if typ == "kpi" else [] if typ in ("table", "vega") else ["r", "c", "v"]
        queries = [(tile["sql"], required)]
        if tile.get("compare"):
            queries.append((tile["compare"], ["value"]))
        if tile.get("spark"):
            queries.append((tile["spark"], ["x", "y"]))
        for sql, need in queries:
            for _, description in described(sql, excluded(tile), name):
                have = [d[0] for d in description]
                if typ == "table" and sql == tile["sql"]:
                    check_table({d[0]: str(d[1]) for d in description})
                missing = [c for c in need if c not in have]
                if missing:
                    fail(f"missing result column{'s' if len(missing) > 1 else ''} {', '.join(f'\"{c}\"' for c in missing)} (got {', '.join(have) or 'none'})")
        # A lasso reads each mark's key from the result column named like its dimension.
        if tile.get("lasso") is not None:
            x, params = expand(tile["sql"], noop, model["dims"], model["date"], columns, excluded(tile), model.get("ranges"), parameters)
            try:
                # pi-lens-ignore: python-sql-injection -- trusted author SQL
                have = [d[0] for d in run(f"SELECT * FROM ({x}) LIMIT 0", params).description]
            except _SqlError as e:
                fail(f"SQL failed: {e}")
            if tile["lasso"] not in have:
                fail(f'`lasso` on "{tile["lasso"]}": the result has no column "{tile["lasso"]}" to read each mark\'s key from')
        # Each role of an explicit `select` names a column of the result, typed for its target (`date`, a number for a range).
        if explicit:
            x, params = expand(tile["sql"], noop, model["dims"], model["date"], columns, excluded(tile), model.get("ranges"), parameters)
            try:
                # pi-lens-ignore: python-sql-injection -- trusted author SQL; the quoted column is a preset or `bind` name
                have = [d[0] for d in run(f"SELECT * FROM ({x}) LIMIT 0", params).description]
                # pi-lens-ignore: python-sql-injection -- trusted author SQL; the quoted column is a preset or `bind` name
                types = {role: run(f'SELECT typeof(any_value("{columns_of[role].replace(chr(34), chr(34) * 2)}")) FROM ({x})', params).fetchone()[0] for role in tile["select"] if columns_of[role] in have}
            except _SqlError as e:
                fail(f"SQL failed: {e}")
            for role, target in tile["select"].items():
                column = columns_of[role]
                if column not in have:
                    fail(f'`select` role "{role}": the result has no column "{column}"')
                t = types[role]
                if target == "date" and not re.fullmatch(r"DATE|TIMESTAMP(_S|_MS|_NS| WITH TIME ZONE)?", t or ""):
                    fail(f'select on `date` for role "{role}": column "{column}" is {t}, not a DATE or TIMESTAMP')
                if target in ranges and not NUMERIC.fullmatch(t or ""):
                    fail(f'select on the range filter "{target}" for role "{role}": column "{column}" is {t}, not numeric')
        # A brushed axis has the type its target filters by: a date or timestamp for `date`, a number for a range filter.
        # Read from the result's own column types, so a result without rows is checked too.
        if brush:
            x, params = expand(tile["sql"], noop, model["dims"], model["date"], columns, excluded(tile), model.get("ranges"), parameters)
            try:
                got = run(f"SELECT typeof(any_value(x)) AS x, typeof(any_value(y)) AS y FROM ({x})", params).fetchone()
            except _SqlError as e:
                fail(f"SQL failed: {e}")
            for i, target in enumerate(brush):
                axis, t = "xy"[i], got[i]
                if target == "date" and not re.fullmatch(r"DATE|TIMESTAMP(_S|_MS|_NS| WITH TIME ZONE)?", t or ""):
                    fail(f"brush on `date`: {axis} is {t}, not a DATE or TIMESTAMP")
                if target in ranges and not NUMERIC.fullmatch(t or ""):
                    fail(f'brush on the range filter "{target}": {axis} is {t}, not numeric')
    if zooms:
        # One kind stays a plain string; a group holding both a date and a number window lists them, whatever the tile order.
        model["zooms"] = {k: v[0] if len(v) == 1 else sorted(v) for k, v in zooms.items()}
    return model, period


class _SqlError(Exception):
    pass
