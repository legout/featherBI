# Plan 0009: Pair Mode and custom tiles

Status: **approved for planning and issue creation** by the owner on 2026-12-01 ("ja" to the P0–P5 plan and issue-creation request); not approved for execution. Source: [spec 0009 revision 1](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md), approved by the owner on 2026-12-01 as a planning basis; [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md), architectural direction accepted on the same date. The owner selected the [spec 0010](../specs/2026-12-01-0010-standalone-python-builder.md) Python-builder cutover **first**. This plan does not authorize implementation, integration, dependencies, release or publication.

**Readiness gate:** the Python cutover and installed-wheel verification [#186](https://github.com/legout/featherBI/issues/186) are not complete. Spec 0009 also leaves exact custom-tile/asset and recovery interfaces open. P0 is a bounded investigation and contract-resolution gate; P1–P4 must not start until its findings are reconciled into the spec, the owner approves any material amendment, and the actual post-cutover interfaces and paths are confirmed. If those prerequisites change the tasks, revise this plan before dispatch. Research evidence alone is not an implementation grant.

Capture checkpoint: `CONTEXT.md` has the planned Pair Mode, custom tile and local-undo terminology and distinguishes the current v2 shell from planned v3; ADR 0005 records the decision. Behavior and remaining uncertainty are in spec 0009. Planning contract v1; installed provenance unknown.

## Goal and boundaries

A source-based local pair session previews safe successful builds and supplies recovery copies without automatically overwriting sources. A custom tile works independently of Pair Mode, with named SQL results, validated two-way filters, shell v3 and portable offline packaging. Trusted custom JavaScript is **not** sandboxed. The produced HTML does not depend on the pair process. Do not edit standalone HTML without sources or expand the existing remote snapshot contract.

**Predicted post-cutover paths** below come from approved plan 0010: the Python package is `src/featherbi/` with `cli.py`, `config.py`, `filters.py`, `validate.py`, `render.py`, `assets.py` and packaged `assets/`, `templates/`, `schema/`; the skill remains authoring guidance. They are not yet verified code. Verify them against #186's actual integrated SHA before execution; if different, amend the plan rather than inventing a second builder. No new runtime dependency without owner approval. Do not reintroduce a Node prerequisite to the installed builder.

## Requirement → task map

| Spec 0009 | Task |
|---|---|
| asset discovery/fallback feasibility, API/version/lifecycle and explicit-apply contract | P0 |
| custom tile, named results, filters, errors, trusted-code warning, shell v3; acceptance 5, 6, 8, 10 | P1 |
| static assets, declared lookup, portable offline build, missing-asset failure; acceptance 7 | P2 |
| local preview, snapshot reuse/refresh and stale builds, state/tab retention, loopback boundary; acceptance 1–3, 9 | P3 |
| session recovery copies and multiple steps, no overwrite; acceptance 4 | P4 |
| integrated CLI/browser journeys and documented limitations; acceptance 1–10 | P5 |

## Tasks

### P0 — Resolve Python asset and integration contracts (research / owner gate)

- [ ] **Prerequisite:** #186 passes on the single Python builder. Inspect the integrated package, schema, existing shell and tests. Determine the actual supported static import and CSS-asset forms, explicit `api.asset(name)` fallback and missing-resource diagnostics, custom module manifest/action/resize contracts, and source-identity/recovery interaction. Use a disposable focused prototype only for the unverified packaging seam; no permanent product implementation or new dependency. Record commands, limitations and results in `project/research/2026-11-30-0009-pair-packaging-gate.md`; reconcile `project/specs/2026-11-30-0009-pair-mode-and-custom-tiles.md`, `project/adr/0005-custom-tiles-and-pair-mode.md` and this plan if findings require an amendment.
- [ ] **Evidence / completion:** demonstrate a literal relative static module graph and CSS image through the **installed Python builder candidate**, single `file://` HTML, network blocked, and a named missing dependency that produces no output; or report a concrete blocker. This does not claim arbitrary JS graph discovery. Any runtime dependency or material contract/scope change requires the owner's separate approval. Owner approval of the reconciled written contract is the gate to P1–P4. Do not build on speculative paths or APIs.

### P1 — Standalone custom tile and shell v3

- [ ] **Prerequisite:** P0 and contract gate. Own expected `src/featherbi/{config,validate,render}.py`, `src/featherbi/schema/dashboard.schema.json`, `src/featherbi/assets/{renderer,shell}.js`, `src/featherbi/references/shell.md` (or actual post-cutover reference location), `tests/fixtures/plain-shell.js`, `tests/custom-tile.spec.mjs`, `tests/shell.spec.mjs`, `CONTEXT.md`, `CHANGELOG.md`. Confirm all paths at dispatch. Introduce v3-only shell for all builds; reject v2 before output, migrate default/plain shells. Build a single-file custom JS tile with two named SQL queries, generation-safe lifecycle and validated bidirectional filter actions, including exact BIGINT result identity. Surface tile-attributed errors without altering shell ownership. Document trusted-code and migration boundaries.
- [ ] **Validation (`new-test`, high-risk public contract and async state):** hand fixture plus adjacent BIGINT counters establish correct row and filter selection; an older aborted update rejecting after a newer success must not replace the current result with an error. Extend existing shell behavior tests for v2 rejection and non-custom dashboards. Focused `npx playwright test tests/custom-tile.spec.mjs tests/shell.spec.mjs --workers=1` (or the post-cutover equivalent agreed at P0), both browsers. Test-first per project rules; independent reviewer on public v3 contract and stale-result handling. **Done:** green focused behavior, review pass and required CI.

### P2 — Offline custom assets

- [ ] **Prerequisite:** P1 and P0-approved dependency strategy. Own expected `src/featherbi/{assets,config,validate,render}.py`, package schema/assets, `tests/custom-tile.spec.mjs` and the matching Python build-validation tests; update custom-tile authoring reference. Follow supported static relative imports and CSS assets; provide the explicitly declared lookup/bundle fallback; missing or unverifiable known resources fail before output. Online may use external resources; offline embeds declared required bytes. Do not claim arbitrary runtime URLs are statically detectable.
- [ ] **Validation (`new-test`, high-risk external resource boundary):** a named two-module + CSS-image fixture, expected text and image, opens offline with network blocked; missing dependency yields a named error and no output. Check integrity failure using a known bad digest, and preserve no-overwrite behavior. Focused custom-tile browser and Python builder tests named by P0; reviewer checks input provenance and dependency boundary. **Done:** green focused checks, review pass and CI.

### P3 — Local pair preview

- [ ] **Prerequisite:** P2. Own expected `src/featherbi/{cli,config,sources,render,preview}.py`, package preview browser resources, skill workflow/reference, `tests/pair-preview.spec.mjs` and focused Python CLI tests. Start only on loopback; serve only the preview and required resources. Snapshot identity/reuse and explicit refresh follow the approved contract; invalid source definitions or failed builds keep the last successful preview and identify it as stale. Publish only the latest completed generation. Preserve valid filters and the uniquely titled selected tab across reload; pair process is not required by the exported artifact.
- [ ] **Validation (`new-test`, high-risk concurrent publication and local read boundary):** real CLI/browser journey: snapshot A → presentation change still A → explicit refresh B → failing source leaves B visibly stale; select tab, insert preceding section and verify same title remains selected. A superseded build must not overwrite the latest result. Verify listener binds loopback and an unrelated page cannot write files or command the agent. Focused `tests/pair-preview.spec.mjs` plus Python CLI tests, or post-cutover equivalents; reviewer checks local boundary and latest-state behavior. **Done:** green checks, review pass and CI.

### P4 — Session recovery copies

- [ ] **Prerequisite:** P3. Own expected `src/featherbi/{cli,preview,pair_history}.py`, skill pair workflow, `tests/pair-undo.spec.mjs` and Python history tests. A logical agent edit records prior file existence/content before writing; an undo request produces a separate private, non-overwriting recovery copy and manifest, never alters current sources. Handle multiple steps and files that did not previously exist. Any later application is separately authorized; do not claim a race-free overwrite guarantee or silently delete recovery copies. Resolve exact capacity/metadata semantics through P0's contract gate.
- [ ] **Validation (`new-test`, high-risk user-data preservation):** two sequential edits to one file plus an independent external edit yield distinct selected recovery contents; current files are byte-identical before/after undo. An existing recovery-path collision or failed checkpoint must not overwrite user files. Focused Python history tests plus one real pair journey; reviewer checks the filesystem boundary. **Done:** green checks, review pass and CI.

### P5 — Integrated verification (verify-only)

- [ ] **Prerequisite:** P1–P4 on integrated main. Exercise spec 0009 acceptance 1–10 through the installed Python CLI, local preview and browser; reuse exact-content CI and focused evidence when it proves a criterion. Include the two-query custom tile with exact BIGINT filter, stale-update/error handling, supported asset graph and declared-asset lookup offline with network blocked, v2 rejection, snapshot A→B refresh/failure, selected-tab identity, and two-step recovery with independent source edit. Check loopback access without exposing the preview to the LAN. Verify in Chromium and Firefox where behavior is browser-dependent; state any gap and do not claim arbitrary custom JS is safe or network-free. No physical-device claim unless actually tested.
- [ ] **Done:** per-criterion evidence and output identity reported; no PR. The project requires CI (`npm test` and migrated Python checks as specified by plan 0010); do not duplicate it solely for a final label. No project `verify-*` recipe was found in the current checkout; use these bounded real journeys rather than creating a recipe without a separate request.
