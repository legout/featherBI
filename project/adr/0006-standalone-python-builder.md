# ADR 0006: featherBI is a standalone Python CLI

Status: accepted design (owner, 2026-12-01, “ja. passt” to the Python/PyPI proposal). This succeeds [ADR 0002](0002-repository-is-the-skill.md) at the cutover defined by [spec 0010](../specs/2026-12-01-0010-standalone-python-builder.md); it does not describe the current runtime or authorize publication.

The authoring experience should not require an agent or a Node installation. Use one Python builder distributed via PyPI and runnable with `uv`; the optional skill teaches agents to use the same versioned CLI rather than shipping a second builder. This retains the lesson of ADR 0002: one repository, one implementation and one release process, without a setup command or a revived npm package. The browser continues to run the existing dashboard assets, which the wheel ships prebuilt.

Prefer the embedded Python DuckDB binding so the builder needs no executable on `PATH` and can use the engine directly. Its use is contingent on the snapshot and validation equivalence gate in spec 0010. A Python wrapper around the PyPI `duckdb-cli` package is a fallback for owner review if that gate fails. Keeping Node and using Pixi to bundle its prerequisites avoids a rewrite, but does not meet the Python/PyPI distribution goal.
