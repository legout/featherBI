"""Build side of the filter model (port of the build half of filters.mjs; the page keeps assets/filters.mjs)."""

import datetime
import re

from .sources import ident

# JS `\s` (Unicode spaces), but ASCII-only identifiers and case folding like JS `\w` with `/i`.
_S = "[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
PLACEHOLDER = re.compile(rf"\{{\{{{_S}*filters:{_S}*([A-Za-z_]\w*)(?:{_S}+AS{_S}+([A-Za-z_]\w*))?{_S}*\}}\}}", re.IGNORECASE | re.ASCII)
# Tile `option` keys that bind chart data; rejected at build time and ignored at render time.
DATA_KEYS = ["data", "dataset", "datasetIndex", "encode", "links", "nodes", "source"]


def col_of(spec, table):
    return (spec.get("cols") or {}).get(table, spec.get("col"))


def excluded(tile):
    """What a tile's placeholders leave out: its `exclude` (never `date`), and its own brush targets."""
    brush = tile.get("brush")
    return [n for n in tile.get("exclude") or [] if n != "date"] + ([] if brush is None else brush if isinstance(brush, list) else [brush])


def expand(sql, state, dims, date, table_columns, exclude=()):
    """(sql, params): each placeholder becomes its active predicates with numbered parameters in text order."""
    params = []

    def bind(v):
        params.append(v)
        return f"${len(params)}"

    def one(m):
        table, alias = m.group(1), m.group(2)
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
        return " AND ".join(preds) if preds else "TRUE"

    out = PLACEHOLDER.sub(one, sql)
    left = re.search(r"\{\{[^}]*\}\}", out)
    if left:
        raise ValueError(f"unknown placeholder {left.group(0)}")
    return out, params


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


def build_model(config, table_columns, query):
    """Select options and the default range. query(sql) -> rows; the snapshot is only read. -> (model, period)."""
    dims = config.get("dims") or {}
    options = {}
    for name, spec in dims.items():
        parts = [f"SELECT {ident(col_of(spec, t))} AS v FROM {ident(t)}" for t in table_columns if col_of(spec, t) in table_columns[t]]
        # Times keep DuckDB's own text: a Python datetime would drop nanoseconds and reformat the value.
        # Distinct on the typed value first, so -0.0 and 0.0 stay one option.
        sql = f"SELECT v, v::VARCHAR AS s, typeof(v) AS t FROM (SELECT DISTINCT v FROM ({' UNION ALL '.join(parts)}) WHERE v IS NOT NULL) ORDER BY v"
        options[name] = [r["s"] if r["t"].startswith("TIME") else r["v"] for r in query(sql)] if parts else []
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
    model = {"dims": dims, "date": config.get("date"), "tableColumns": table_columns, "options": options, "range": default_range(config.get("date"), bounds)}
    if config.get("layout") == "tabs":
        model["tabs"] = len(config["sections"])
    real = [b for b in bounds if b["first"]]
    period = {"min": sorted(b["first"] for b in real)[0], "max": sorted(b["last"] for b in real)[-1]} if real else None
    return model, period
