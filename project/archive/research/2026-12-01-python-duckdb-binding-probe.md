# Python DuckDB binding: snapshot and validation probe

**Result:** pass for the bounded P0 feasibility question on Linux ARM64. Evidence: [#182 oracle report](https://github.com/legout/featherBI/issues/182#issuecomment-7341706825). This does not qualify the Python builder, the wheel, other extensions or x86_64, and is not an OS-sandbox claim. Source: [spec 0010](../../specs/2026-12-01-0010-standalone-python-builder.md) and [plan 0010 P0](../../plans/2026-12-01-0010-standalone-python-builder.md).

## Setup

The oracle used detached `c24abe3357ca1d1a4f6ecce2d1e4d874efaf2650`, whose changes from integrated baseline `35b0531` are documentation only. Node v26.14.0, CPython 3.14.4 and Python `duckdb==2.0.1`; Python and the DuckDB CLI reported `v2.0.1`, engine commit `8d78114e90`, platform `linux_arm64`. In each source engine Excel extension `81bb84b115` and built-in Parquet `v2.0.1` were loaded. The Excel cache was copied into a disposable HOME; no persistent extension install or repository change was made.

## Profile and snapshot

Both the current Node builder and Python binding processed the existing `fixtures/formats/items.csv` and extension-backed `items.xlsx`. In a temporary environment, the oracle used `uv venv --python /usr/bin/python3 .venv` and `uv pip install --python .venv/bin/python --only-binary=:all: duckdb==2.0.1`; the Node CLI ran `profile` on `read_csv('items.csv')` and `read_xlsx('items.xlsx')`, then built a two-source config with `--split`.

| Source | Column types, in order | Rows | Sum after Parquet readback, Node / Python |
|---|---|---:|---:|
| CSV | `id BIGINT, name VARCHAR, amount DOUBLE` | 5 | 150.75 / 150.75 |
| XLSX | `id DOUBLE, name VARCHAR, amount DOUBLE` | 5 | 150.75 / 150.75 |

Python generated Parquet with the builder's `row_number() OVER ()` / `ORDER BY ALL` / `ORDER BY __row` shape and the same Parquet format, compression and row-group options. An independent DuckDB CLI process read each of the four files in physical file order. All had `(id,name,amount,__row)` rows `(1,a,10.50,1)`, `(2,b,20.00,2)`, `(3,c,30.25,3)`, `(4,d,40.00,4)`, `(5,e,50.00,5)` and total `150.75`, matching the fixture README rather than using either implementation as its own oracle.

## Validation isolation

A source connection remained open with a temporary table and an attached database. A separate connection created a snapshot database containing only the two Parquet-derived tables; after closing its writer, a fresh Python connection opened it read-only and, before tile SQL, executed:

```sql
SET autoload_known_extensions=false;
SET autoinstall_known_extensions=false;
SET enable_external_access=false;
SET lock_configuration=true;
```

The validator reported `read_only`, both auto-extension options false, external access false, and configuration locked; attempting to enable autoload failed. It returned `150.75` for both snapshot aggregates, showed only the snapshot database/tables, and could not see the source-only temporary table or attached database. An `UPDATE` failed in read-only mode; reopening the database confirmed the five original rows. The existing external-file validation query failed with a filesystem-disabled permission error against an existing readable file; a format-correct CSV read was also denied. `read_xlsx` in a fresh locked validator failed because the extension function was not in the catalog and could not auto-load.

One initial invocation exited nonzero after the intended denials because an extra `duckdb_extensions()` diagnostic attempted to enumerate the on-disk extension repository under the lock. The oracle did not relax the lock; a focused follow-up checked Excel-function denial and persisted rows and exited successfully.

## Conclusion and limits

The tested local CSV and Excel paths and snapshot-only validation behavior matched the stated P0 oracle on this host. Probe files, venv and outputs were discarded. Python binding feasibility for all sources, extension availability on other hosts, exact wheel parity and Linux x86_64/ARM64 installed-wheel qualification remain separate work. The probe permits the P1 design to proceed once its explicit runtime dependency approvals and the factory's execution gates are satisfied; it does not authorize publishing.
