# ADR 0011: Unified DuckDB-backed interactive tables on `@tanstack/table-core`

Status: **accepted** (owner, 2026-12-21: "Freigabe", together with [spec 0021](../specs/2026-12-21-0021-interactive-tables.md) revision 1 and [plan 0021](../plans/2026-12-21-0021-interactive-tables.md)). Supersedes [ADR 0009](0009-tables-without-ag-grid.md); amends [ADR 0001](0001-dashboard-stack.md) §4 and [ADR 0003](0003-replaceable-page-shell.md) (table library sentence).

## Context

[ADR 0009](0009-tables-without-ag-grid.md) replaced AG Grid with two libraries: **Tabulator 6.7.1** (410 KB minified + 26 KB CSS) for `table` tiles and **Grid.js 6.2.0** (52 KB + CSS) for the Query panel's result table. In practice this left featherBI with three weak, divergent table implementations (Tabulator `source`, Tabulator `sql`, Grid.js Query result) that lack interactive exploration capabilities expected by analysts — notably the Marimo notebook table workflow: column data types, lazy inline summary statistics and mini-histograms, global search, structured per-column filter pills, column pinning/visibility/wrapping/resizing, row inspection, multi-row selection, TSV copy, and paging beyond 1,000 rows on SQL and live sources.

Marimo's own `DataTable` component (`marimo-team/marimo`) was evaluated for direct reuse and rejected: it is an internal React + Radix/shadcn + Jotai component with no standalone Web Component package, and its search, filtering, sorting, pagination and column-summary features rely on live Python-kernel RPCs (disabled in Marimo's static HTML exports). By contrast, featherBI already ships DuckDB 2.0.1 in the browser (DuckDB-WASM), so every analytical table operation can run locally in SQL inside one self-contained HTML file.

## Decision

1. **One headless state core: `@tanstack/table-core` v8 (pinned, MIT, zero runtime dependencies).**
   - Pinned in `src/featherbi/assets/vendor.lock.json` as its static published ES module (`@tanstack/table-core@8.21.3/build/lib/index.mjs`, 139 KB raw / ~25 KB compressed over CDN, zero transitive dependencies, stable SRI hash). Loaded lazily via the import map only when a page has a `table` tile or opens the Query panel, and inlined automatically by `--offline`.
   - Manages table UI state (multi-column sorting, local column filters, pagination, column visibility, left/right column pinning, column sizing, row/cell selection) in manual/server-backed mode while DuckDB-WASM executes the actual sorting, filtering, searching, paging, footer aggregations and column summaries.
2. **Semantic HTML `<table>` rendered with DaisyUI 5 / Tailwind 4 tokens.**
   - One renderer-owned module (`src/featherbi/assets/tables.mjs`, inlined alongside `filters.mjs` by `render.py`) renders every `table` tile (`source:`, `sql:`, and `live`) and the Query panel's result table.
   - Because markup uses DaisyUI / theme CSS custom properties directly, tables automatically inherit all six built-in designs (including `report` print rules and `explorer` density), light/dark themes, custom themes, and 320 px / 200 % text reflow without third-party stylesheet overrides.
   - Accessible keyboard navigation, `scope="col"`, `aria-sort`, visible focus rings, and single-pointer alternatives for column resizing are built directly into the HTML table rather than patched onto a third-party `div` grid.
3. **Unified DuckDB CTE query pipeline.**
   - Every `table` tile (`source:` snapshot, `source:` live view, or `sql:`) and every Query-panel result runs through one parameterized SQL pipeline (`WITH __fb_base AS (...) SELECT ... WHERE <local search & column filters> ORDER BY ... LIMIT $n OFFSET $m`).
   - This removes the 1,000-row hard cap on `sql:` tables and Query results, and enables `source:` tables over `live` lakehouse sources (which previously failed because live views have no `__row` column).
4. **Remove Tabulator and Grid.js.**
   - `tabulator` and `gridjs` entries leave `vendor.lock.json`, `assets.py`, `render.py`, `renderer.js`, and the `.tabulator` CSS override block leaves `tools/app.css`. Net asset reduction is ~350 KB raw (~110 KB compressed) and zero third-party table CSS.

## Alternatives considered

- **Reuse Marimo's `DataTable` directly:** rejected. No standalone framework-free package; requires React + Radix + live Python kernel RPCs for search, filters and column summaries.
- **Keep and extend Tabulator 6.7.1:** rejected. Remains ~436 KB with its own `div`-grid CSS and no built-in keyboard navigation; filter pills, DuckDB column-summary SVGs, row viewer and DuckDB SQL filter translation would still have to be built by hand, and Grid.js would remain a second table stack.
- **Adopt `@jeyabbalas/data-table` (TypeScript + DuckDB-WASM):** rejected as a drop-in. It spawns its own `WorkerBridge` / DuckDB worker instead of sharing featherBI's single engine, live views and `{{filters:<table>}}` model; it is an early single-author package (0 npm dependents, pinned to an older dev duckdb-wasm) with its own `.dt-*` design system. Its lazy viewport-scoped header-histogram pattern is adopted conceptually.
- **Zero-dependency custom vanilla state core (without `@tanstack/table-core`):** viable, saves ~25 KB compressed, but re-implements subtle column-pinning offset math, column-sizing state, multi-sort cycling, visibility and selection models that `@tanstack/table-core` already provides with zero dependencies under MIT.
- **`@tanstack/table-core` v9:** rejected for now. v9.3.x adds a runtime dependency on `@tanstack/store` and is a fresh major rewrite; v8.21.3 is dependency-free, battle-tested, and ships one static SRI-safe ESM file.

## Consequences

- `vendor.lock.json` drops `tabulator` and `gridjs` (4 files) and adds one entry for `@tanstack/table-core` (1 file, 0 dependencies).
- The shell contract stays at `shell: 7` — all table markup, toolbars, popovers and drawers live inside the renderer-owned `handle.host` and `view.queryHost`.
- Existing Playwright tests that reached into `.tabulator*` CSS classes move to semantic ARIA roles (`table`/`grid`, `columnheader`, `row`, `cell`/`gridcell`), keeping the same hand-computed expectations.
- ADR 0009 is marked superseded by ADR 0011, ADR 0001 §4 and ADR 0003's library note name `@tanstack/table-core`, and `CONTEXT.md` gains the new terms with the tasks that ship them.
