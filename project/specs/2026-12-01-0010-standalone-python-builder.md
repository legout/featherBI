# Spec 0010: Standalone Python builder

Status: **approved design, revision 1**. On 2026-12-01 the owner replied “ja. passt” to the proposed Python/PyPI CLI, compatibility and Linux-first scope, including the feasibility gate below. The owner then confirmed this written revision (“ja”). It does not authorize implementation, integration or publication.

Related: [ADR 0006](../adr/0006-standalone-python-builder.md), [spec 0001](2026-11-24-0001-featherbi-v1.md), [spec 0002](2026-11-24-0002-remote-snapshot.md), [spec 0008](2026-11-30-0008-brush-and-zoom.md). Specs 0003–0007 still govern their respective features. Proposed spec 0009 (Pair Mode and custom tiles) is outside this migration.

## Goal and scope

A human, CI job or agent can install one version of featherBI and use the same CLI to turn existing dashboard sources into a portable dashboard. The author need not install Node, npm, npx, a standalone DuckDB executable, a skill, or an agent. The recipient still uses the existing browser runtime; the migration changes the builder, not the dashboard UI or how a dashboard is opened.

## User contract

- Publishable Python wheel with a `featherbi` entry point. The intended public invocation is `uvx featherbi build dashboard.yaml`; for CI, document `uvx featherbi@<version> build dashboard.yaml`. The installed wheel carries the templates, schema and prebuilt browser assets. A checkout is unnecessary. The first release is qualified on Linux x86_64 and ARM64; macOS and Windows are not claimed until verified.
- Keep `profile <file or DuckDB table expression>…` and its JSON result, `build <dashboard.yaml>`, and all documented options: `--out`, `--offline`, `--split`, `--shell`, `--remote`, `--expires`. Expose `--help` and `--version`; the latter reports the installed package version. Preserve config syntax and defaults, output paths and layouts, path resolution, and failure exit status and diagnostics. Exact diagnostic wording is not a compatibility promise; the failing source, tile or option must still be identifiable.
- Preserve the existing source and output contracts, including the distinction between supported and unqualified remote sources and stores. `--offline` means the output opens with the network blocked, not that every build can run without network access. The current disallowed mode combinations, safeguards for existing output, and credential handling stay in force.
- Document the standalone install/build flow with a copyable example, reference docs and version pinning. In the corresponding release revision, `SKILL.md` directs agents to that same CLI version. The skill is authoring guidance, not a second implementation or a prerequisite for the CLI.

## Data flow and validation

1. **Read sources.** The proposed builder uses the Python DuckDB binding to profile sources and produce the same ordered Parquet snapshots. Extension loading and author credentials belong to this phase; source SQL and credentials are not shipped. The presigned links intentionally produced by `--remote` still follow spec 0002.
2. **Check tiles against snapshots.** Populate a fresh snapshot-only database and validate tile SQL via a separate read-only connection. No source connections are reused. Existing restrictions on external access and automatic extension installation/loading must remain enforced and locked before tile SQL executes. A validation failure does not write or upload a new dashboard.
3. **Render unchanged browser assets.** Keep the browser filter implementation and shell contract. Port only the build-side filter/model behavior now shared through `filters.mjs`, and check matching behavior at the CLI and browser boundaries. Do not invoke Node or embed a JavaScript interpreter at build time.
4. **Reproduce results.** For repeatable local inputs and fixed builder, DuckDB and resolved asset versions/bytes, repeated builds of default, offline and split outputs are byte-identical as before. Expiring remote URLs retain the clock-dependent behavior of spec 0002. Node-to-Python compatibility means equivalent data and observable dashboard behavior, not identical serialization or HTML bytes between implementations.

## Feasibility gate and cutover

- Before porting the builder, use DuckDB 2.0.1 to compare the binding with the current tool on one local source and one extension-backed source from the existing supported fixtures. Check the profile and Parquet contents against known fixture values; demonstrate that valid tile SQL works and external access is rejected in the snapshot-only validation connection. If the binding cannot preserve these behaviors, stop and bring the observed limitation and the `duckdb-cli` PyPI fallback back to the owner. Do not silently drop a source or relax validation.
- Use an integrated, fixed Node baseline containing the delivered Spec 0008 behavior. Keep Node as a comparison builder only during migration, then update existing CLI and browser checks, human docs and the skill to the Python entry point. Do not support or publish two builders. Node may remain for development asset tooling and browser checks. Publishing requires a separate owner grant.

## Acceptance

1. **Installed, agent-free.** On Linux x86_64 and ARM64, install the built wheel in a clean environment with neither Node nor `duckdb` on `PATH`. From outside the checkout, `--help` and `--version` work, `profile` reports a fixture's known columns and row count, and `build` processes the existing YAML without edits. Open the `--offline` result with networking blocked and filter it to a known value; the displayed result matches the fixture.
2. **Existing configs and modes.** Apply existing config, source and output checks to the Python CLI. They still cover output path rules, default and split output, a supplied shell, and failure without damage to pre-existing output. Recheck the previously qualified SeaweedFS upload-to-browser journey; AWS S3 is not newly qualified by this change.
3. **Snapshot boundary and filter parity.** An existing valid filtered tile builds and displays the expected result. Invalid SQL or a tile that tries to access external data fails with a tile diagnostic before new output. Open-ended ranges and integers beyond `2^53` retain their meaning through validation, the generated page and displayed results.
4. **Repeatability and one builder.** Repeat runs with the same local inputs produce identical output bytes in each local output mode. At cutover the docs, released skill instructions and existing build journeys use the Python CLI; none requires the Node builder.

## Capture checkpoint

- **Vocabulary:** [CONTEXT.md](../../CONTEXT.md) distinguishes Builder, Skill and Dashboard config.
- **Decision:** [ADR 0006](../adr/0006-standalone-python-builder.md) records the single implementation and distribution path, conditional on the binding feasibility gate.
- **Behavior:** This revision records the approved scope and acceptance examples; no public Python API, browser redesign, Pixi distribution, Pair Mode or custom tiles.
- **Uncertainty:** Binding parity and installed-wheel support on the two target architectures are not yet observed. The integrated comparison SHA is picked after Spec 0008 delivery. Planning contract v1; installed provenance unknown.
