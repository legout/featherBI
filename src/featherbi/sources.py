"""Source phase: the DuckDB binding reads each source and writes one snapshot table as Parquet (port of sources.mjs)."""

import contextlib
import datetime
import decimal
import json
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any

import duckdb

# Secrets come only from the environment or DuckDB secrets, never from the config.
CREDENTIAL_KEY = re.compile(r"password|passwd|secret|key_id|token", re.IGNORECASE)

# Extensions a source needs, found from its table expression or attach prefix.
EXTENSIONS = [
    (re.compile(r"delta_scan", re.IGNORECASE), "delta"),
    (re.compile(r"iceberg_scan", re.IGNORECASE), "iceberg"),
    (re.compile(r"read_xlsx", re.IGNORECASE), "excel"),
    (re.compile(r"^sqlite:", re.IGNORECASE), "sqlite_scanner"),
    (re.compile(r"^postgres:", re.IGNORECASE), "postgres_scanner"),
    (re.compile(r"^ducklake:", re.IGNORECASE), "ducklake"),
]


def quote(s):
    return "'" + str(s).replace("'", "''") + "'"


def ident(s):
    return '"' + str(s).replace('"', '""') + '"'


def jsonable(v, exact=True) -> Any:
    """A DuckDB value as the DuckDB CLI's JSON writes it; with `exact`, an integer outside JavaScript's safe range keeps
    its digits as text (the Node builder's validate reviver), otherwise it is the double plain JSON.parse makes of it."""
    if isinstance(v, float) and v.is_integer() and abs(v) < 2**53:
        return int(v)  # as JS writes it: 0.0 is 0
    if isinstance(v, bool) or v is None or isinstance(v, (str, float)):
        return v
    if isinstance(v, int):
        return v if abs(v) < 2**53 else str(v) if exact else float(v)
    if isinstance(v, decimal.Decimal):
        return int(v) if v == v.to_integral_value() and abs(v) <= 2**53 else float(v)
    if isinstance(v, (datetime.date, datetime.time, datetime.timedelta, uuid.UUID)):
        return str(v)
    if isinstance(v, (list, tuple)):
        return [jsonable(x, exact) for x in v]
    if isinstance(v, dict):
        return {str(k): jsonable(x, exact) for k, x in v.items()}
    return str(v)


# The DuckDB CLI's JSON writes a top-level value of these types as DuckDB's own text ("100.00", "1 day",
# "2025-03-30 00:00:00+00"), which the Node builder kept: DuckDB casts them, not Python.
AS_TEXT = re.compile(r"DECIMAL\(\d+,\d+\)|U?HUGEINT|UBIGINT|BIGNUM|INTERVAL|UUID|(DATE|TIME)[A-Z_ ]*")  # scalar only: TIMESTAMP[] is nested
# A nested value (TIMESTAMP[], STRUCT, ...) is DuckDB's own JSON of it, as the CLI writes it.
NESTED = {"list", "struct", "map", "array", "union"}


def rows(con, sql, exact=True) -> list[dict[str, Any]]:
    rel = con.sql(sql)
    kind = ["text" if AS_TEXT.fullmatch(str(t)) else "json" if t.id in NESTED else None for t in rel.types]
    if any(kind):
        cast = {"text": "{}::VARCHAR", "json": "to_json({})::VARCHAR", None: "{}"}
        rel = rel.project(", ".join(f"{cast[k].format(ident(c))} AS {ident(c)}" for c, k in zip(rel.columns, kind, strict=True)))
    names = rel.columns
    load = [k == "json" for k in kind]
    # pi-lens-ignore: unchecked-throwing-call-python
    return [{n: jsonable(json.loads(v) if j and v is not None else v, exact) for n, v, j in zip(names, r, load, strict=True)} for r in rel.fetchall()]


def plan(spec):
    """(prelude statements that open the source, the SELECT that reads it)."""
    key = spec.get("read") or spec.get("attach")
    prelude = [f"INSTALL {ext}; LOAD {ext};" for rx, ext in EXTENSIONS if rx.search(key)]
    if spec.get("read"):
        return " ".join(prelude), f"SELECT * FROM {spec['read']}"
    prelude.append(f"ATTACH {quote(spec['attach'])} AS src (READ_ONLY); USE src;")
    query = f"SELECT * FROM src.{ident(spec['table'])}" if spec.get("table") else re.sub(r";+$", "", spec["sql"].strip())
    return " ".join(prelude), query


@contextlib.contextmanager
def opened(prelude, cwd):
    """A fresh source session whose relative paths resolve against cwd."""
    with contextlib.chdir(cwd):
        con = duckdb.connect()
        try:
            if prelude:
                # pi-lens-ignore: python-sql-injection
                con.execute(prelude)
            yield con
        finally:
            con.close()


def snapshot(sources, cwd):
    """{name: Parquet bytes}, one ordered snapshot per source."""
    tables = {}
    with tempfile.TemporaryDirectory(prefix="featherbi-") as tmp:
        for name, spec in sources.items():
            file = Path(tmp, f"{name}.parquet")
            prelude, query = plan(spec)
            # A fixed row order and fixed Parquet options keep the snapshot identical between builds.
            # __row is the row number after ORDER BY ALL.
            sql = (
                f"COPY (SELECT *, row_number() OVER () AS __row FROM ({query} ORDER BY ALL) ORDER BY __row) TO {quote(file)} "
                "(FORMAT parquet, PARQUET_VERSION v1, COMPRESSION zstd, ROW_GROUP_SIZE 122880)"
            )
            try:
                # pi-lens-ignore: python-sql-injection
                with opened(prelude, cwd) as con:
                    con.execute(sql)
            except duckdb.Error as e:
                raise ValueError(f'source "{name}": DuckDB could not read the source: {e}') from None
            tables[name] = file.read_bytes()
    return tables


INT_WIDE = re.compile(r"^U?(BIG|HUGE)INT$|^BIGNUM$")
NUMERIC_TYPE = re.compile(r"^(DECIMAL\(\d+,\d+\)|U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|DOUBLE|FLOAT|REAL|BIGNUM)$")
TIME_TYPE = re.compile(r"^(DATE|TIMESTAMP(_S|_MS|_NS)?)$")


def profile(exprs, cwd):
    """`profile` arguments are table expressions; a bare path is read as a file."""
    out = []
    for expr in exprs:
        prelude, query = plan({"read": expr if "(" in expr else quote(expr)})
        try:
            with opened(prelude, cwd) as con:
                out.append(_profile(con, expr, query))
        except duckdb.Error as e:
            raise ValueError(f"{expr}: DuckDB could not read the source: {e}") from None
    return out


def _profile(con, expr, query):
    q = lambda sql: rows(con, sql, exact=False)
    schema = q(f"SELECT column_name AS name, column_type AS type FROM (DESCRIBE {query})")
    n = int(q(f"SELECT count(*)::BIGINT AS n FROM ({query})")[0]["n"])
    # Above 5 M rows the per-column statistics use a fixed-seed 1 M-row sample; count stays exact.
    sampled = n > 5_000_000
    base = f"(SELECT * FROM ({query}) USING SAMPLE 1000000 ROWS (reservoir, 42))" if sampled else f"({query})"
    total = 1_000_000 if sampled else n
    samples = {}
    for col in schema:
        name, typ = col["name"], col["type"]
        c = ident(name)
        samples[name] = [r["v"] for r in q(f"SELECT DISTINCT {c} AS v FROM ({query}) WHERE {c} IS NOT NULL ORDER BY v LIMIT 5")]
        approx = total > 100_000
        minmax = f"min({c})::VARCHAR AS min, max({c})::VARCHAR AS max" if INT_WIDE.search(typ) else f"min({c}) AS min, max({c}) AS max"
        s = q(
            f"SELECT (count(*) - count({c}))::DOUBLE / nullif(count(*), 0) AS nulls, "
            f"{f'approx_count_distinct({c})' if approx else f'count(DISTINCT {c})'}::BIGINT AS distinct, {minmax} FROM {base}"
        )[0]
        is_tz = typ == "TIMESTAMP WITH TIME ZONE"
        is_time = is_tz or TIME_TYPE.search(typ)
        col.update(nulls=s["nulls"] if s["nulls"] is not None else 0, distinct=int(s["distinct"]))
        if approx:
            col["distinct_approx"] = True
        if is_time or NUMERIC_TYPE.search(typ):
            col.update(min=s["min"], max=s["max"])
        if typ == "VARCHAR":
            # 51 rows tell exactly whether the column has <= 50 distinct values, even when `distinct` is approximate.
            top = q(f"SELECT {c} AS value, count(*)::BIGINT AS count FROM {base} WHERE {c} IS NOT NULL GROUP BY ALL ORDER BY count DESC, value LIMIT 51")
            if len(top) <= 50:
                col["top"] = top[:10]
        if is_time:
            d = c if is_tz else f"{c}::TIMESTAMP"
            g = q(f"SELECT median(g)::VARCHAR AS step FROM (SELECT d - lag(d) OVER (ORDER BY d) AS g FROM (SELECT DISTINCT {d} AS d FROM {base} WHERE {c} IS NOT NULL))")
            if g and g[0]["step"]:
                col["step"] = g[0]["step"]
    return {"source": expr, "schema": schema, "count": n, **({"sampled": True} if sampled else {}), "samples": samples}
