"""Source phase: the DuckDB binding reads each source and writes one snapshot table as Parquet."""

import contextlib
import datetime
import decimal
import glob
import importlib.resources  # pi-lens-ignore: python.lang.compatibility.python37.python37-compatibility-importlib2 -- Python >= 3.13
import json
import re
import tempfile
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import duckdb

from .connections import PRIVATE, guidance, install, item_path

# Secrets come only from the environment or DuckDB secrets, never from the config.
CREDENTIAL_KEY = re.compile(r"password|passwd|secret|key_id|token", re.IGNORECASE)

# The file types an openable source accepts (spec 0015 §1); one type per source, taken from `sample`.
OPEN_EXT = (".csv", ".tsv", ".parquet", ".json", ".ndjson", ".xlsx")
# Fixed Parquet options keep the snapshot identical between builds.
PARQUET = "(FORMAT parquet, PARQUET_VERSION v1, COMPRESSION zstd, ROW_GROUP_SIZE 122880)"
# A Delta table of a OneLake item, as `table` names it: `name` or `schema.name`.
TABLE = re.compile(r"[\w-]+(?:\.[\w-]+)?")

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


def item_read(lake, path):
    """`read_parquet(…)` for a checked item-relative Files/ path, `delta_scan(…)` for a Tables/ path: a Delta table is read through
    its log at its current version, never as a folder of files (spec 0020 A2)."""
    return f"{'delta_scan' if path.startswith('Tables/') else 'read_parquet'}({quote(lake['scope'][0] + path)})"


def source_read(spec, connections, where):
    """A `connection` source's read expression: `file` is one of a OneLake item's Parquet files, `table` a Delta table."""
    lake = connections.get(spec["connection"])
    if not lake or lake["type"] != "onelake":
        raise ValueError(f'{where}: connection "{spec["connection"]}" is not a OneLake connection')
    if "file" in spec:
        return item_read(lake, item_path(spec["file"], f"{where}: `file`", "Files"))
    table = spec["table"]
    if not isinstance(table, str) or not TABLE.fullmatch(table):
        raise ValueError(f'{where}: `table` must be a table or schema.table of letters, digits, `_` and `-`')
    return item_read(lake, "Tables/" + table.replace(".", "/"))


@contextlib.contextmanager
def opened(prelude, cwd, connections):
    """DuckDB cannot open :memory: read-only. Initialise an empty private catalog first."""
    with tempfile.TemporaryDirectory(prefix="featherbi-source-") as tmp, contextlib.chdir(cwd):
        catalog = Path(tmp, "source.duckdb")
        duckdb.connect(catalog).close()
        # A longer-lived, more specific user secret must not override the selected OneLake, Azure or GCS identity.
        config = {}
        if any(spec["type"] in PRIVATE for spec in connections.values()):
            config["secret_directory"] = str(Path(tmp, "secrets"))
        con = duckdb.connect(catalog, read_only=True, config=config)
        try:
            install(con, connections)
            if prelude:
                # pi-lens-ignore: python-sql-injection
                con.execute(prelude)
            yield con
        except duckdb.Error as e:
            if connections:
                raise ValueError(guidance(e, connections) or "private source query failed; check SQL, connection scopes and permissions") from None
            raise
        finally:
            con.close()


def sample_files(spec, source, cwd):
    """An openable source's `sample` files: a path, a glob or a list, relative to the config file, in a fixed order.
    Every entry must match a file (spec 0015 §1–2: the build reads the sample and checks it); a missing one names
    itself, so a mistyped weekly export cannot become a partial snapshot."""
    sample = spec["open"]["sample"]
    files = []
    for entry in [sample] if isinstance(sample, str) else sample:
        found = glob.glob(str(Path(cwd, entry)))
        if not found:
            raise ValueError(f'source "{source}": `open.sample` matched no files: {entry}')
        files += found
    return sorted(files)


def open_query(spec, files):
    """An openable source's query: `read` once per file ({{file}} bound to it), stacked with UNION ALL BY NAME, then
    `combine` over the stack as {{rows}} (spec 0015 §1)."""
    read = spec["read"]
    # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL; the file paths are quoted literals
    stack = "(" + " UNION ALL BY NAME ".join(f"SELECT * FROM {read.replace('{{file}}', quote(str(f)))}" for f in files) + ")"
    combine = spec["open"].get("combine")
    # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL
    return combine.replace("{{rows}}", stack) if combine else f"SELECT * FROM {stack}"


def live_url(value, where):
    try:
        url = urlsplit(value if isinstance(value, str) else "")
        if url.port == 0 or not isinstance(value, str) or any(c.isspace() for c in value):
            raise ValueError
        local = url.hostname in ("localhost", "127.0.0.1", "::1")
        if url.hostname and url.username is None and not url.fragment and (url.scheme == "https" or (local and url.scheme == "http")):
            return url
    except ValueError:
        pass
    raise ValueError(f"{where}: use an HTTPS URL without credentials (HTTP only on loopback)")


def live_source(name, spec):
    where = f'source "{name}": live'
    formats = {"ducklake", "iceberg", "delta", "parquet"}.intersection(spec) if isinstance(spec, dict) else set()
    if len(formats) != 1:
        raise ValueError(f"{where}: give exactly one format: ducklake, iceberg, delta or parquet")
    fmt = formats.pop()
    url = live_url(spec[fmt], f"{where}.{fmt}")
    if fmt == "parquet" and (not url.path.endswith(".parquet") or "*" in url.path or "[" in url.path):
        raise ValueError(f"{where}.parquet: name one .parquet file, not a glob")
    if fmt == "ducklake" and (not isinstance(spec.get("table"), str) or not spec["table"].strip()):
        raise ValueError(f"{where}.ducklake needs a table")
    allowed = {"ducklake": {"table"}, "parquet": {"hive"}, "iceberg": set(), "delta": set()}[fmt]
    for key in spec.keys() - {fmt} - allowed:
        raise ValueError(f"{where}.{key} is not allowed with {fmt}")
    return {"format": fmt, "url": spec[fmt], **{k: spec[k] for k in allowed if k in spec}}


def delta_source(con, url):
    """GET discovers the end of the log by HTTP status. DuckDB interprets every action."""
    root, sep, query = url.partition("?")

    def location(path):
        return root.rstrip("/") + "/" + path + sep + query

    def optional(file):
        try:
            # pi-lens-ignore: S310 -- live_url checked the scheme and host; file is a fixed name or numeric version.
            with urllib.request.urlopen(location("_delta_log/" + file), timeout=60) as response:
                body = response.read().decode()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise ValueError(f"{file}: HTTP {e.code}") from None
        except OSError:
            raise ValueError(f"{file}: network error") from None
        if not body.strip():
            raise ValueError(f"{file}: empty Delta log")
        return body

    sql = importlib.resources.files("featherbi").joinpath("assets/delta.sql").read_text(encoding="utf-8")
    params = []
    marker = optional("_last_checkpoint")
    version = -1
    if marker is not None:
        version, parts, v2 = con.execute("SELECT (j->>'version')::BIGINT AS version, (j->>'parts')::INT AS parts, (j->>'v2Checkpoint') IS NOT NULL AS v2 FROM (SELECT ?::JSON AS j)", [marker]).fetchall()[0]
        if v2:
            raise ValueError("unsupported Delta feature: v2Checkpoint")
        if version is None or version < 0 or (parts is not None and parts < 1):
            raise ValueError("invalid _last_checkpoint")
        prefix = f"_delta_log/{version:020}.checkpoint"
        names = [f"{prefix}.{i:010}.{parts:010}.parquet" for i in range(1, parts + 1)] if parts else [prefix + ".parquet"]
        params.append(json.dumps([location(path) for path in names]))
        sql = sql.replace("/*checkpoint*/", "SELECT 0 AS version, to_json(t) AS action FROM read_parquet(?::JSON::VARCHAR[]) t UNION ALL")

    commits = []
    while (body := optional(f"{version + 1:020}.json")) is not None:
        commits.append(body)
        version += 1
    if version < 0:
        raise ValueError("HTTP 404: missing Delta log")
    params.append(json.dumps(commits))
    # pi-lens-ignore: python-sql-injection -- only the fixed checkpoint clause varies; all inputs are bound
    rows = con.execute(sql, params).fetchall()
    features = [feature for feature, *_ in rows if feature]
    if features:
        raise ValueError("unsupported Delta feature: " + ", ".join(features))
    columns = [(ident(col), typ) for _, _, col, typ, _ in rows if col is not None]
    if not columns:
        raise ValueError("missing Delta schema")
    paths = ", ".join(quote(location(path)) for _, path, *_ in rows if path is not None)
    empty = ", ".join(f"NULL AS {col}" for col, _ in columns)
    projection = ", ".join(f"CAST({col} AS {typ}) AS {col}" for col, typ in columns)
    scan = f" UNION ALL BY NAME FROM read_parquet([{paths}], union_by_name = true)" if paths else ""
    # pi-lens-ignore: S608 -- names and URLs quoted above; delta.sql builds types from a closed grammar
    return f"(SELECT {projection} FROM (SELECT {empty} WHERE false{scan}))"


def stage_live(con, name, live):
    """Only the disposable validation database gets rows. Tile SQL still runs locked and read-only."""
    fmt, url = live["format"], live["url"]
    try:
        if fmt == "ducklake":
            # pi-lens-ignore: python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- ATTACH requires a quoted literal
            con.execute(f"ATTACH {quote('ducklake:' + url)} AS __fb_lake (READ_ONLY)")
            path = con.execute("SELECT data_path FROM ducklake_settings('__fb_lake')").fetchall()[0][0]
            live_url(path, f'source "{name}": live.ducklake data_path')
            source = f"__fb_lake.main.{ident(live['table'])}"
        elif fmt == "delta":
            source = delta_source(con, url)
        elif fmt == "iceberg":
            source = f"iceberg_scan({quote(url)}, allow_moved_paths = true)"
        else:
            source = f"read_parquet({quote(url)}, hive_partitioning = {live.get('hive', False)})"
        # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- fixed readers with quoted URLs and identifiers
        con.execute(f"CREATE TABLE {ident(name)} AS FROM {source}")
        if fmt == "ducklake":
            con.execute("DETACH __fb_lake")
    except (duckdb.Error, ValueError) as e:
        message = str(e).splitlines()[0].replace(url, url.split("?")[0])
        raise ValueError(f'source "{name}": live.{fmt}: {message}') from None


def snapshot(sources, cwd, connections):
    """({name: Parquet bytes}, {name: {contract, empty}} of the openable sources): one ordered snapshot per source."""
    tables, opens = {}, {}
    with tempfile.TemporaryDirectory(prefix="featherbi-") as tmp:
        # Every expression is resolved and checked before the first session opens, so a rejected path never reaches an identity.
        reads = {name: source_read(spec, connections, f'source "{name}"') for name, spec in sources.items() if "connection" in spec}
        for name, spec in sources.items():
            if "live" in spec:
                continue
            file = Path(tmp, f"{name}.parquet")
            prelude, query = plan({"read": reads[name]} if name in reads else spec)
            if "open" in spec:
                query = open_query(spec, sample_files(spec, name, cwd))
            # A fixed row order and fixed Parquet options keep the snapshot identical between builds.
            # __row is the row number after ORDER BY ALL.
            sql = f"COPY (SELECT *, row_number() OVER () AS __row FROM ({query} ORDER BY ALL) ORDER BY __row) TO {quote(file)} {PARQUET}"  # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL, as the snapshot always ran
            try:
                # pi-lens-ignore: python-sql-injection
                with opened(prelude, cwd, connections) as con:
                    # The snapshot's own row number: a second column of that name would be written as "__row_1", and the
                    # author's would take its place as the tables' tie-break (#447).
                    if any(str(column[0]).lower() == "__row" for column in con.execute(f"DESCRIBE {query}").fetchall()):  # pi-lens-ignore: S608, python-sql-injection -- trusted author SQL
                        raise ValueError(f'source "{name}": a column cannot be named __row, which the snapshot keeps for its row numbers; give it another name')
                    con.execute(sql)  # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL
                    if "open" in spec:
                        # The contract (spec 0015 §2): the prepared table's columns, fixed by the build for the page to check.
                        opens[name] = {"contract": rows(con, f"SELECT column_name AS name, column_type AS type FROM (DESCRIBE {query})"), "empty": None}  # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL
                        if spec["open"].get("start") == "empty":
                            empty = Path(tmp, f"{name}-empty.parquet")
                            # start: empty (spec 0015 §1): the page embeds the snapshot's shape with no rows.
                            con.execute(f"COPY (SELECT *, row_number() OVER () AS __row FROM ({query}) LIMIT 0) TO {quote(empty)} {PARQUET}")  # pi-lens-ignore: S608, python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query -- trusted author SQL
                            opens[name]["empty"] = empty.read_bytes()
            except duckdb.Error as e:
                raise ValueError(f'source "{name}": DuckDB could not read the source: {e}') from None
            tables[name] = file.read_bytes()
    return tables, opens


INT_WIDE = re.compile(r"^U?(BIG|HUGE)INT$|^BIGNUM$")
NUMERIC_TYPE = re.compile(r"^(DECIMAL\(\d+,\d+\)|U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|DOUBLE|FLOAT|REAL|BIGNUM)$")
TIME_TYPE = re.compile(r"^(DATE|TIMESTAMP(_S|_MS|_NS)?)$")


def profile(exprs, cwd, connections):
    """`profile` arguments are table expressions; a bare path is read as a file. With one OneLake connection selected, an item-relative
    `Files/…` or `Tables/…` path names one of its Parquet files or Delta tables."""
    lakes = [spec for spec in connections.values() if spec["type"] == "onelake"]
    reads = []
    for expr in exprs:
        if lakes and isinstance(expr, str) and expr.startswith(("Files/", "Tables/")):
            if len(lakes) > 1:
                raise ValueError("several OneLake connections are selected, so a Files/ or Tables/ path cannot say which item it is in; select one connection or give the full abfss:// path")
            reads.append(item_read(lakes[0], item_path(expr)))
        else:
            reads.append(expr if "(" in expr else quote(expr))
    out = []
    for expr, read in zip(exprs, reads, strict=True):
        prelude, query = plan({"read": read})
        try:
            with opened(prelude, cwd, connections) as con:
                out.append(_profile(con, expr, query))
        except duckdb.Error as e:
            raise ValueError(f"{expr}: DuckDB could not read the source: {e}") from None
    return out


def _profile(con, expr, query):
    def q(sql):
        return rows(con, sql, exact=False)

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
