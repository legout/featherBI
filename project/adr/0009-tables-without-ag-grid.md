# ADR 0009: Tables without AG Grid

Status: **superseded** by [ADR 0011](0011-unified-duckdb-tables-on-tanstack-table-core.md) (owner, 2026-12-21, with [spec 0021](../specs/2026-12-21-0021-interactive-tables.md)). Previously accepted (owner, 2026-12-05, with [spec 0012](../specs/2026-12-05-0012-interactive-dashboards.md)).

## Context

The `table` tile is drawn by AG Grid Community, 1.4 MB minified, loaded by every page that has a table. featherBI uses a fraction of it: column heads that sort, resizable columns, rows paged from SQL while scrolling, a row click. The owner wants the page smaller and two tables for two jobs: one that pages from SQL, one small one for the query panel's result.

## Decision

- **Tabulator** draws the `table` tile. It pages from a callback (`progressiveLoad` with `ajaxRequestFunc`, remote sort), which the tile over a source needs; it is 410 KB minified plus 26 KB CSS; it needs no framework.
- **Grid.js** draws the query panel's result. It is 52 KB, a real HTML table with sort, search and pagination — enough for up to 1,000 rows that are already in the page.
- **AG Grid leaves the repository** with its styles, its lock entry and the `.ag-*` CSS.
- Tabulator renders an ARIA grid of `div`s (`grid`, `row`, `columnheader`, `gridcell`), not a `<table>`. That is the contract the tile promises: roles, a click on a head sorts, a row that can be clicked is focusable and reacts to Enter. The page adds the keyboard behaviour; Tabulator draws none of it.

## Alternatives considered

- **Glide Data Grid**: canvas-based, very fast with millions of rows, but React-centred and not a DOM table — poor for selecting, copying and screen readers. A custom tile can still use it.
- **TanStack Table**: 24 KB, but headless: the table would be built by hand.
- **Grid.js alone**: no paging from SQL; a table over a source with more rows than a page needs it.
- **Keep AG Grid**: the size, and one library for two different jobs.

## Consequences

- A page loads Tabulator only when it has a table and Grid.js only when the query panel opens.
- The tests that reached into AG Grid's DOM (`.ag-*`, `aria-rowindex`) move to the ARIA roles; their expected values stay.
- "Charts and tables keep ECharts and AG Grid in every shell" in [ADR 0003](0003-replaceable-page-shell.md) reads "ECharts and Tabulator" from here.
