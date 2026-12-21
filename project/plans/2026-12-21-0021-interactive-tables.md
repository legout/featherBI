# Plan 0021: Interactive DuckDB-backed tables, Query schema browser and Pivot upgrade

Status: **approved** (owner, 2026-12-21: "Freigabe", together with [ADR 0011](../adr/0011-unified-duckdb-tables-on-tanstack-table-core.md) and [spec 0021](../specs/2026-12-21-0021-interactive-tables.md) revision 1).
Ticket publication: authorized by owner (2026-12-21: "GitHub-Issues für den Foreman anlegen"). Separate gates remain for pushing the approved docs commit to `main`, worker execution, PR merges and release.
Source: [spec 0021 revision 1](../specs/2026-12-21-0021-interactive-tables.md) (approved 2026-12-21), [ADR 0011](../adr/0011-unified-duckdb-tables-on-tanstack-table-core.md) (accepted 2026-12-21).
Contract: `planning-contract` v1 (provenance: local skill).

## Capture checkpoint

- **Decisions reconciled:** ADR 0011 accepted; ADR 0009 marked superseded; ADR 0001 §4 and ADR 0003 amended (2026-12-21).
- **Vocabulary:** **Table filter** (T3), **Column summary** (T4), and **Row viewer** (T5) go into `CONTEXT.md` with the tasks that ship them.
- **Shell contract:** stays `shell: 7`.
- **Accepted-source baseline gate:** push the local commit carrying ADR 0011, Spec 0021, Plan 0021 and the ADR 0001/0003/0009 reconciliations to `main` before the Foreman dispatches `#413`.

## Sequence and shared gates

One issue and one PR per task, sequentially **T0 → T1 → T2 → T3 → T4 → T5 → T6 → V** (all touch `assets/tables.mjs`, `assets/table-sql.mjs`, `assets/renderer.js`, `assets/labels.json`, or `tools/app.css`, so no parallel writers).

- **Local checks:** each task's focused Node / Playwright checks in Chromium (plus `--offline` in Firefox on T2, T6 and V).
- **CI gate:** `detect`, `npm test` (Chromium + Firefox smoke), and `npm run test:python`.
- **UI review gate:** every `ui` PR receives a fresh reviewer with the ADR 0007 review contract pasted into the brief.

## Canonical tickets

The GitHub issues own each task's canonical goal, checklist, touched files, validation and dependency metadata:

| Task | Issue | Lane & labels | Depends on | Spec 0021 acceptance |
| --- | --- | --- | --- | --- |
| T0 — Extract table module seam and asset inlining | [#413](https://github.com/legout/featherBI/issues/413) | `lane:standard` | none | Baseline refactor seam |
| T1 — Config schema, build validation and `@tanstack/table-core` lock entry | [#414](https://github.com/legout/featherBI/issues/414) | `lane:standard` | #413 | 1 (build), 10 |
| T2 — Unified `@tanstack/table-core` DuckDB CTE table and remove Tabulator | [#415](https://github.com/legout/featherBI/issues/415) | `lane:deep`, `ui` | #414 | 1, 9 (core/offline) |
| T3 — Global search, column filter pills and dashboard promotion | [#416](https://github.com/legout/featherBI/issues/416) | `lane:deep`, `ui` | #415 | 2, 3, 5 (filtered download) |
| T4 — Lazy column header summaries and clickable mini-SVG charts | [#417](https://github.com/legout/featherBI/issues/417) | `lane:standard`, `ui` | #416 | 4 |
| T5 — Column menu, YAML `fields` & `footer`, row viewer, checkbox selection & TSV copy | [#418](https://github.com/legout/featherBI/issues/418) | `lane:standard`, `ui` | #417 | 5, 6 |
| T6 — Query panel table & schema browser, Pivot upgrade, remove Grid.js & docs | [#419](https://github.com/legout/featherBI/issues/419) | `lane:standard`, `ui`, `docs` | #418 | 7, 8, 9 (print/offline) |
| V — Verify integrated interactive tables, Query panel and Pivot | [#420](https://github.com/legout/featherBI/issues/420) | `lane:standard`, `ui` | #419 | 1–10 (read-only) |

## Follow-up (separate work item)

After Spec 0021 ships, shape **Spec 0022: Fluid Chart Interaction** (ECharts 6.1 native `transformable` brush/scrubbing, explicit Pan + 2D Y-panning, Zoom Undo & `+`/`−`, Slider DataShadow overview, date range presets, legend double-click isolate, synchronized crosshairs, `visualMap.calculable`, PNG export, Vega-Lite toolbar parity).
