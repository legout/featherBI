"""Build side of the filter model (the page keeps assets/filters.mjs)."""

import datetime
import math
import re

from .sources import ident

# JS `\s` (Unicode spaces), but ASCII-only identifiers and case folding like JS `\w` with `/i`.
_S = "[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
PLACEHOLDER = re.compile(rf"\{{\{{{_S}*filters:{_S}*([A-Za-z_]\w*)(?:{_S}+AS{_S}+([A-Za-z_]\w*))?{_S}*\}}\}}", re.IGNORECASE | re.ASCII)
# Spec 0018 §1: a parameter's place in SQL, always a bound value. One pattern with the filters, so both number in text order.
PARAM = rf"\{{\{{{_S}*param:{_S}*([A-Za-z_]\w*){_S}*\}}\}}"
ANY_PLACEHOLDER = re.compile(rf"{PARAM}|{PLACEHOLDER.pattern}", re.IGNORECASE | re.ASCII)
# Tile `option` keys that bind chart data; rejected at build time and ignored at render time.
DATA_KEYS = ["data", "dataset", "datasetIndex", "encode", "links", "nodes", "source"]


def col_of(spec, table):
    return (spec.get("cols") or {}).get(table, spec.get("col"))


def excluded(tile):
    """What a tile's placeholders leave out: its `exclude` (never `date`), and its own `select` targets and its `lasso` key. A tile with `click`
    keeps filtering itself unless it excludes (`click` is the legacy key, its normalized `select` leaves nothing out)."""
    return [n for n in tile.get("exclude") or [] if n != "date"] + (list((tile.get("select") or {}).values()) if tile.get("click") is None else []) + ([tile["lasso"]] if tile.get("lasso") else [])


# A range filter's endpoints (spec 0008 §1, revision 3): each None (open), a finite number, or the decimal digits of an
# integer a double cannot hold (a str).
NUMBER = re.compile(r"(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?", re.IGNORECASE | re.ASCII)
# A range column's type as the build read it: an integer or DECIMAL compares on its own grid, a float as a double.
FIXED = re.compile(r"(?:U?(?:TINY|SMALL|BIG|HUGE)INT|U?INTEGER|DECIMAL\(\d+,(\d+)\))")


def as_number(d):
    """A double as JS holds it: an integral value is written without a fraction."""
    return int(d) if d.is_integer() else d


def numeral(text):
    """A number's text as an endpoint: an integer a double cannot hold keeps its exact digits however it is written;
    any other finite value is a number; NaN when it is none. Parsed from the text, before a double rounds it."""
    m = NUMBER.fullmatch(text)
    if not m or not math.isfinite(n := float(text)):
        return math.nan
    if abs(n) < 2**53:
        return as_number(n)  # spec 0008 r3: a non-integer stays a number
    sign, whole, frac, exp = m[1], m[2], m[3] or "", m[4] or "0"
    digits = (whole + frac).lstrip("0")
    point = len(digits) - len(frac) + int(exp)  # integer digits
    return f"{sign}{digits[:point].ljust(point, '0')}" if re.fullmatch(r"0*", digits[point:]) else as_number(n)


def exact(v):
    return int(v) if isinstance(v, str) else v  # an int and a float compare by value


def range_of(ranges, name):
    return (ranges or {}).get(name, {"min": None, "max": None})


def on_grid(v, scale, lower):
    """An endpoint on a fixed-point column's grid (scale digits after the point): the minimum rounds up, the maximum down,
    in decimal digits, not doubles. -> (its text, whether it is negative)."""
    m = NUMBER.fullmatch(v if isinstance(v, str) else js_string(v))
    if not m:  # endpoints come from numeral()/the model, so always numbers
        raise ValueError(f"range endpoint {v!r} is not a number")
    sign, whole, frac, exp = m.groups()
    frac, exp = frac or "", exp or "0"
    q = int(whole + frac) * (-1 if sign else 1)
    shift = int(exp) - len(frac) + scale
    if shift >= 0:
        q *= 10**shift
    else:
        p = 10 ** (-shift)
        t = abs(q) // p * (-1 if q < 0 else 1)  # BigInt division truncates towards zero
        rest = q - t * p
        q = t + (1 if lower and rest > 0 else -1 if not lower and rest < 0 else 0)
    digits = str(abs(q)).rjust(scale + 1, "0")
    return f"{'-' if q < 0 else ''}{f'{digits[:-scale]}.{digits[-scale:]}' if scale else digits}", q < 0


def js_string(d):
    """String(number) as the endpoint grammar reads it: an integral double as its digits, else the shortest repr."""
    return str(int(d)) if isinstance(d, int) or d.is_integer() and abs(d) < 1e21 else repr(d)


def to_double(v, lower):
    """An exact integer endpoint on a float column: the nearest double, moved one step inwards when it rounded outwards."""
    if not isinstance(v, str):
        return v
    d = float(int(v))  # finite: `numeral` takes no integer beyond a double's range
    off = int(d) - int(v)
    return math.nextafter(d, math.inf if lower else -math.inf) if (off < 0 if lower else off > 0) else d


_DOLLAR = re.compile(r"\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$", re.ASCII)


def comments(sql):
    """The (start, end) of every SQL comment, as assets/filters.mjs's scanSql finds them: `--` to its line's end and `/* */`,
    which nests; a comment sign inside a string, a quoted identifier or dollar-quoted text is none. What is left open runs to the end."""
    found, i, n = [], 0, len(sql)

    def skip_to(close, start):
        at = sql.find(close, start)
        return n if at < 0 else at + len(close)

    while i < n:
        two, start = sql[i : i + 2], i
        if two == "--":
            i = skip_to("\n", i)
        elif two == "/*":
            depth, i = 1, i + 2
            while i < n and depth:
                pair = sql[i : i + 2]
                depth += 1 if pair == "/*" else -1 if pair == "*/" else 0
                i += 2 if pair in ("/*", "*/") else 1
        elif sql[i] in "'\"":
            quote = sql[i]
            i = skip_to(quote, i + 1)
            while i < n and sql[i] == quote and sql[i - 1] == quote:  # a doubled quote is a quote inside
                i = skip_to(quote, i + 1)
        elif m := _DOLLAR.match(sql, i):
            i = skip_to(m[0], m.end())
        else:
            i += 1
        if two in ("--", "/*"):
            found.append((start, i))
    return found


def expand(sql, state, dims, date, table_columns, exclude=(), ranges=None, parameters=None):
    """(sql, params): each placeholder outside a comment becomes its active predicates with numbered parameters in text order.
    `parameters` (spec 0018 §1) = {"params": the config's `params`, "values": {name: value}}: `{{param:<name>}}` binds the value, or
    the parameter's default when `values` has none; filters and parameters share one numbering.
    state["ranges"] = {name: {min, max}}: both endpoints are `col BETWEEN $n AND $m`, one alone `col >= $n` or `col <= $n`."""
    params = []

    def bind(v):
        params.append(v)
        return f"${len(params)}"

    def one(m):
        if m.group(1) is not None:
            name, declared, values = m.group(1), (parameters or {}).get("params") or {}, (parameters or {}).get("values") or {}
            if name not in declared:
                raise ValueError(f"unknown placeholder {m.group(0)}: no parameter \"{name}\" in `params`")
            return bind(values[name] if name in values else declared[name]["default"])
        table, alias = m.group(2), m.group(3)
        if table not in table_columns:
            raise ValueError(f"`{{{{filters:{table}}}}}` names a table that is not a source")
        q = f"{ident(alias)}." if alias else ""
        has = lambda col: col in table_columns[table]
        preds = []
        for name, spec in (dims or {}).items():
            values = state["dims"].get(name, [])
            if not values or name in exclude or not has(col_of(spec, table)):
                continue
            col = f"{q}{ident(col_of(spec, table))}"
            # An exact-digit integer (text) next to plain numbers: the whole list is bound as text.
            text = any(isinstance(v, str) for v in values) and any(isinstance(v, (int, float)) for v in values)
            if len(values) == 1:
                preds.append(f"{col} = {bind(values[0])}")
            else:
                preds.append(f"{col} IN ({', '.join(bind(str(v) if text else v) for v in values)})")
        if date and state.get("from") and state.get("to") and "date" not in exclude and has(col_of(date, table)):
            preds.append(f"CAST({q}{ident(col_of(date, table))} AS DATE) BETWEEN CAST({bind(state['from'])} AS DATE) AND CAST({bind(state['to'])} AS DATE)")
        for name, spec in (ranges or {}).items():
            r = range_of(state.get("ranges"), name)
            lo, hi = r["min"], r["max"]
            if (lo is None and hi is None) or name in exclude or not has(col_of(spec, table)):
                continue
            col = f"{q}{ident(col_of(spec, table))}"
            typ = (spec.get("types") or {}).get(table)
            fixed = FIXED.fullmatch(typ or "")

            # An integer or DECIMAL column: each endpoint on the column's grid, as text cast to the column's type. An endpoint
            # the type cannot hold is NULL (no row), or on its open side the column itself (every row).
            def grid(v, lower, scale=int(fixed[1] or 0) if fixed else 0, typ=typ, col=col):
                text, negative = on_grid(v, scale, lower)
                b = f"TRY_CAST({bind(text)} AS {typ})"
                return f"COALESCE({b}, {col})" if negative == lower else b

            # A double beyond 2^53 is bound as its exact digits and cast.
            def double(d):
                return bind(d) if not float(d).is_integer() or abs(d) <= 2**53 - 1 else f"CAST({bind(str(int(d)))} AS DOUBLE)"

            def end(v, lower, fixed=fixed, typ=typ, grid=grid):
                if fixed:
                    return grid(v, lower)
                if typ:
                    return double(to_double(v, lower))
                return f"CAST({bind(v)} AS HUGEINT)" if isinstance(v, str) else bind(v)

            if lo is not None and hi is not None:
                preds.append(f"{col} BETWEEN {end(lo, True)} AND {end(hi, False)}")
            elif lo is not None:
                preds.append(f"{col} >= {end(lo, True)}")
            else:
                preds.append(f"{col} <= {end(hi, False)}")
        return " AND ".join(preds) if preds else "TRUE"

    def code(text):
        out = ANY_PLACEHOLDER.sub(one, text)
        left = re.search(r"\{\{[^}]*\}\}", out)
        if left:
            raise ValueError(f"unknown placeholder {left.group(0)}")
        return out

    # A placeholder inside a comment is the comment's text: it binds nothing (#449).
    out, at = "", 0
    for start, end in comments(sql):
        out += code(sql[at:start]) + sql[start:end]
        at = end
    return out + code(sql[at:]), params


def default_range(date, bounds):
    """Default date range, anchored on the snapshot: bounds = [{min, max}] (ISO dates) of every dated table."""
    d = (date or {}).get("default")
    if isinstance(d, dict):
        return {"from": d.get("from"), "to": d.get("to")}
    if not bounds:
        return {"from": None, "to": None}
    lo = sorted(b["min"] for b in bounds)[0]
    hi = sorted(b["max"] for b in bounds)[-1]
    if d == "all":
        return {"from": lo, "to": hi}
    y, m = (int(x) for x in hi.split("-")[:2])  # last_12_months: first day of the month 11 months before the latest
    months = y * 12 + m - 1 - 11
    return {"from": datetime.date(months // 12, months % 12 + 1, 1).isoformat(), "to": hi}


def limits(spec, table_columns, types, query):
    """A range filter's smallest and largest finite value over its tables, for its inputs' bounds (spec 0008 §1); None
    without a value. Read table by table as text, in the column's own type, so an integer keeps every digit.
    shortcut: a value with a fraction beyond 2^53 (a wide DECIMAL) is rounded to a double; upgrade when one needs exact decimals."""
    found = []
    for t in table_columns:
        c = col_of(spec, t)
        if c not in table_columns[t]:
            continue
        # A FLOAT or DOUBLE prints as its shortest spelling, not its digits: read as the double it stores.
        is_float = re.fullmatch(r"FLOAT|DOUBLE", types.get(t, {}).get(c, "")) is not None
        expr = f"CAST({ident(c)} AS DOUBLE)" if is_float else ident(c)
        row = query(f"SELECT min({expr})::VARCHAR AS min, max({expr})::VARCHAR AS max FROM {ident(t)} WHERE isfinite(CAST({expr} AS DOUBLE))")
        if row and row[0]["min"] is not None:
            bound = (lambda x: as_number(float(x)) if abs(float(x)) < 2**53 else str(int(float(x)))) if is_float else numeral
            found.append({"min": bound(row[0]["min"]), "max": bound(row[0]["max"])})

    def pick(key, wins):
        best = None
        for b in found:
            if best is None or wins(exact(b[key]), exact(best)):
                best = b[key]
        return best

    return {"min": pick("min", lambda b, a: b < a), "max": pick("max", lambda b, a: b > a)}


def build_model(config, table_columns, query, types=None):
    """Select options and the default range. query(sql) -> rows; the snapshot is only read. -> (model, period)."""
    dims = config.get("dims") or {}
    options = {}
    zoned = []
    for name, spec in dims.items():
        parts = [f"SELECT {ident(col_of(spec, t))} AS v FROM {ident(t)}" for t in table_columns if col_of(spec, t) in table_columns[t]]
        # Times keep DuckDB's own text: a Python datetime would drop nanoseconds and reformat the value.
        # Distinct on the typed value first, so -0.0 and 0.0 stay one option.
        sql = f"SELECT v, v::VARCHAR AS s, typeof(v) AS t FROM (SELECT DISTINCT v FROM ({' UNION ALL '.join(parts)}) WHERE v IS NOT NULL) ORDER BY v"
        values = query(sql) if parts else []
        options[name] = [r["s"] if r["t"].startswith("TIME") else r["v"] for r in values]
        if any(r["t"] == "TIMESTAMP WITH TIME ZONE" for r in values):
            zoned.append(name)
    bounds = []
    for t in table_columns if config.get("date") else []:
        c = col_of(config["date"], t)
        if c not in table_columns[t]:
            continue
        # `first`/`last` leave out DATE 'infinity' and '-infinity': they are the header line's dates.
        d = f"CAST({ident(c)} AS DATE)"
        row = query(
            f"SELECT min({d})::VARCHAR AS min, max({d})::VARCHAR AS max, (min({d}) FILTER (WHERE isfinite({d})))::VARCHAR AS first, "
            f"(max({d}) FILTER (WHERE isfinite({d})))::VARCHAR AS last FROM {ident(t)}"
        )[0]
        if row["min"]:
            bounds.append(row)
    types = types or {}
    model = {"dims": dims, "date": config.get("date"), "tableColumns": table_columns, "options": options, "range": default_range(config.get("date"), bounds)}
    if zoned:
        model["zoned"] = zoned
    if config.get("layout") == "tabs":
        model["tabs"] = len(config["sections"])
    if config.get("params"):
        model["params"] = config["params"]  # spec 0018 §1; a config without it embeds the model it always did
    if "ranges" in config:
        # `ranges` and `limits` only with range filters: a config without them embeds the model it always did.
        ranges = config["ranges"] or {}
        model["ranges"] = {n: {**s, "types": {t: types[t][col_of(s, t)] for t in table_columns if types.get(t, {}).get(col_of(s, t))}} for n, s in ranges.items()}
        model["limits"] = {n: limits(s, table_columns, types, query) for n, s in ranges.items()}
    real = [b for b in bounds if b["first"]]
    period = {"min": sorted(b["first"] for b in real)[0], "max": sorted(b["last"] for b in real)[-1]} if real else None
    return model, period
