"""Regenerates the Iceberg and Delta fixtures (the rest: make.sql). Needs deltalake, pyiceberg, pyarrow.
Run inside fixtures/formats: python make.py"""
import pathlib, shutil
# Not project dependencies: installed by hand for the one run that regenerates the fixtures.
import pyarrow as pa  # pyright: ignore[reportMissingImports]
from deltalake import write_deltalake  # pyright: ignore[reportMissingImports]
from pyiceberg.catalog.sql import SqlCatalog  # pyright: ignore[reportMissingImports]

t = pa.table({"id": [1, 2, 3, 4, 5], "name": ["a", "b", "c", "d", "e"], "amount": [10.5, 20.0, 30.25, 40.0, 50.0]})
here = pathlib.Path(".").resolve()
# pi-lens-ignore: unchecked-throwing-call-python
shutil.rmtree("delta", ignore_errors=True)
write_deltalake("delta", t)
# pi-lens-ignore: unchecked-throwing-call-python
shutil.rmtree("iceberg", ignore_errors=True)
pathlib.Path("iceberg").mkdir()
cat = SqlCatalog("c", uri="sqlite:////tmp/ice-cat.db", warehouse=f"file://{here}/iceberg")
cat.create_namespace_if_not_exists("ns")
cat.create_table("ns.items", t.schema).append(t)
# DuckDB's iceberg_scan finds the current metadata through a version hint.
meta = pathlib.Path("iceberg/ns/items/metadata")
latest = sorted(meta.glob("*.metadata.json"))[-1]
(meta / "version-hint.text").write_text(latest.name.removesuffix(".metadata.json"))
