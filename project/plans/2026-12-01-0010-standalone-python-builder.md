# Plan 0010: Standalone Python builder

Status: **approved** by the owner on 2026-12-01 (“ja freigabe. to issues”) for the P0–P4 plan and preparation of GitHub issues. Source: [Spec 0010 revision 1](../specs/2026-12-01-0010-standalone-python-builder.md), design approved on 2026-12-01 (“ja. passt”), written revision confirmed (“ja”). Architecture: [ADR 0006](../adr/0006-standalone-python-builder.md). This approval does not authorize implementation, integration or publication.

Capture checkpoint: Builder/Skill vocabulary in [CONTEXT.md](../../CONTEXT.md); standalone CLI decision in ADR 0006; compatibility and exclusions in Spec 0010. Binding feasibility and Linux wheel qualification remain unverified. Planning contract v1; installed provenance unknown.

## Order and scope

P0 proves the binding on the existing fixtures. P1–P3 follow serially on one integration branch from a fixed `main` SHA containing accepted Spec 0008 behavior. The prerequisite closed after plan preparation: [#173](https://github.com/legout/featherBI/issues/173) accepted integrated `main` at `35b05311ed02822c6f6ddc4a7580a30e33b7a24f` (including #172). Use that SHA for the comparison baseline. P0 may run independently against the existing source and validation fixtures. No changes to the proposed Pair Mode/custom tiles work.

One runtime and one distribution: `uv_build`, `pyproject.toml`, committed `uv.lock`, and the `featherbi` console entry point. Use the DuckDB 2.0.1 Python binding initially, conditional on P0. Request owner approval before adding new runtime dependencies; propose one safe YAML 1.2 loader (e.g. `ruamel.yaml`) and no CLI, web or chart framework. Qualify the declared minimum CPython on both target architectures. Test the Python candidate off the public path until P3; never publish both builders.

| Spec 0010 requirement | Tasks |
|---|---|
| A1: standalone wheel, help/version, profile and offline browser journey on both Linux architectures | P1, P2, P4 |
| A2: preserve configs, flags and output/remote contracts | P1, P2, P3, P4 |
| A3: snapshot boundary and filter parity | P0, P1, P2 |
| A4: byte-identical repeat builds with one toolchain, one supported CLI | P2, P3, P4 |

## Tasks

### P0 — Prove the DuckDB binding (disposable probe)

- [ ] In a temporary directory, use Python `duckdb==2.0.1` against `fixtures/formats/items.csv` and extension-backed `items.xlsx`; run the same inputs through the current builder for comparison. For each, profile the known columns and five rows, write Parquet, then independently read back five ordered rows with `__row = 1…5` and total 150.75 ([fixture README](../../fixtures/formats/README.md)).
- [ ] Populate a separate snapshot database, open it read-only and lock the external-access and extension settings before tile evaluation. Run a valid aggregate yielding 150.75 and the prohibited external-file case from `tests/validate.test.mjs`; the latter must be rejected even when the file is present and readable. Confirm the validation connection cannot see the source session/attachments or mutate the snapshot. Do not treat engine settings as an OS sandbox.
- [ ] **Exit gate:** Record versions, commands, observed values and failure outcome in `../archive/research/2026-12-01-python-duckdb-binding-probe.md`; discard probe code. Go to P1 only if the stated behavior holds and the baseline is ready. Otherwise show the limitation and return to the owner with the `duckdb-cli` alternative. A probe pass does not qualify every extension or platform.

### P1 — Build and profile a local dashboard in Python

- [ ] Own `pyproject.toml`, `uv.lock`, `.gitignore` and `src/featherbi/{__init__,cli,config,sources,validate,filters,render}.py`. Introduce the console commands, existing YAML/schema checks for the local journey, named errors, ordered Parquet, and P0’s separate validation connection. With approved dependencies, use `uv add` to capture them in the lock. Stage page resources at `src/featherbi/` (`assets/`, `templates/`, `schema/`, `themes/`, license); copy verbatim only on the migration branch until P3 removes the old copies. Open resources relative to the installed package, sources relative to YAML, and explicit output paths relative to the caller as before. No public Python API or runtime JavaScript interpreter.
- [ ] **Exit gate — focused existing checks:** Aim the existing profile and source fixture assertions from `tests/sources.test.mjs` and snapshot rejection cases from `tests/validate.test.mjs` at the candidate for the covered slice; reuse the hand-checked figures. From another directory, exercise `uv run --locked --project /path/to/checkout featherbi build /path/to/dashboard.yaml` on a basic existing config; the expected rendered KPI proves snapshots, validation and resource lookup are connected. Keep the existing Node CI gate working during the transition.

### P2 — Preserve the remaining builder contracts

- [ ] Complete `src/featherbi/{cli,config,sources,validate,filters,render}.py`; add `theme.py`, `assets.py` and `remote.py` for the existing theme, offline asset and signed-upload behavior. Preserve all sources and CLI modes, type/JSON behavior of `profile`, the shell override, asset digests, split safeguards, and S3 upload/preflight/expiry behavior. Error paths must not publish a new page or damage an existing output where the old builder rejects the build. Keep browser filter logic unchanged; port just the model and SQL expansion needed for build validation.
- [ ] **Exit gate — focused existing checks:** Repoint the assertion-bearing cases in `tests/{sources,validate,theme,outputs,remote}.test.mjs` and the range/brush browser checks at the candidate; port the tests that import removed Node internals rather than copying the suite. Reuse the existing reference figures, adjacent BIGINT cases and repeat-build assertions. Use the remote tests for request semantics, no secrets in output, and no new page on failed preflight. Compare against the pinned baseline, not expected values generated by the candidate. Keep the Node default until the cutover.

### P3 — Switch the repo and skill to the one builder

- [ ] Own `skill/featherbi/`, `README.md`, `PRODUCT.md`, `CHANGELOG.md`, `AGENTS.md`, `tools/{build-css.mjs,app.css,patch-perspective.mjs}`, `package.json`, `.github/workflows/ci.yml` and the CLI call sites under `tests/`. Remove the Node authoring entry point and modules after switching callers. Keep one copy of the package data; move the renderer's browser `filters.mjs` into package assets unchanged. Update the asset tooling paths. Relocate the vendored YAML parser to `tests/vendor/yaml/` only if still needed by Node fixture readers; it is not part of the production builder.
- [ ] Use a shared development CLI invocation for the JS tests that resolves the root `uv` project while setting each fixture's working directory. Preserve `tests/same-page.mjs` and its spec's coverage without requiring a live legacy builder in the normal test path: capture the existing historical reference payload digests (and CSS/ARIA references wherever exercised) from the pinned old reference before cutover, with the source commit and fixture identity. Do not use the candidate as its own oracle or silently weaken the existing comparison; if a byte-comparison conflicts with approved serialization changes, bring the exact difference and an equivalent comparison proposal to the owner. Node and fixture tools may remain dev-only. Keep the required full CI gate (existing `npm test` browser and remaining Node checks; run migrated Python checks under `uv`).
- [ ] **Exit gate:** Required integrated CI passes on the new entry point. A targeted reference search shows no obsolete Node builder invocations in live user docs, the skill, or build journeys. README covers agent-free install and example; skill directs to the matching pinned CLI at release. No publishing or tag as part of this task.

### P4 — Verify the installed wheel (final, verify-only)

- [ ] Produce the candidate wheel with `uv build --wheel`. On Linux x86_64 and ARM64, in a clean environment with neither `node` nor `duckdb` on `PATH`, run `uvx --isolated --from /absolute/path/to/candidate.whl featherbi` from outside the checkout. Copy only the fixture config and its input data into that environment. Verify version against wheel metadata, help, a known profile, and build the fixture with `--offline`. Drive the exported page (a browser harness can run separately) with network blocked; use the existing fixture KPI and one filter result as the oracle. Show that the wheel, not a local editable checkout, supplied the assets.
- [ ] Re-run the previously qualified SeaweedFS 4.55 upload-to-browser journey once with the candidate CLI ([remote reference](../../skill/featherbi/references/remote.md)); confirm output reads the snapshot through the expiring link. Do not claim AWS S3 or untested platforms. Reuse integrated P2/P3 evidence for the other unchanged inputs and modes rather than rerunning the whole suite in P4.
- [ ] **Exit gate:** evidence for A1–A4, including wheel identity and both Linux architectures. If an architecture or the SeaweedFS journey cannot be exercised, report the gap; do not mark it qualified. No repo-specific verification recipe was found. Report readiness to the owner; publication is a separate decision.
