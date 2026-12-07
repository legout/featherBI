# Plan 0012: Interactive dashboards — download, query panel, free charts

Status: **proposed, revision 1** (2026-12-05). Source: [spec 0012](../specs/2026-12-05-0012-interactive-dashboards.md), **proposed** — this plan is ready to execute only for the parts the owner approves. Planning contract v1; installed skill provenance unknown. It creates no issue and authorizes no implementation until the owner approves the spec and this plan.

## Goal

Four additions to the built dashboard in the order the owner values them: download, the query panel that replaces Explore, the free ECharts tile with maps, the Vega-Lite tile; and Tabulator and Grid.js in place of AG Grid. Each only loads what a dashboard uses. Each lands with an example.

## Source and constraints

Spec 0012's acceptance criteria 1–9. [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md): MVP first, one trusted author; a library is loaded by a page only when that page uses it. The capture checkpoint: vocabulary (`query panel`, `keep as tile`, `free ECharts tile`, `map geometry`) is to be added to `CONTEXT.md` in task 1; one ADR is warranted and is in task 1 — AG Grid leaves and two table libraries enter, which is costly to reverse once examples and tests depend on them.

Technology: the page's query engine writes CSV and Parquet and reads Parquet; Excel needs the `spatial` or an `xlsx` extension of the engine (task 2 measures which). The preview server (`src/featherbi/preview.py`) gets one endpoint that writes YAML; `ruamel.yaml` round-trips the config with its comments.

Measured sizes, minified, uncompressed, from the CDN on 2026-12-05: AG Grid 1,373 KB + 196 KB CSS (leaves); Tabulator 410 KB + 26 KB CSS; Grid.js 52 KB; CodeMirror 6 with SQL and completion about 400 KB (view 200, state 50, language 42, autocomplete 41, commands 34, lang-sql 28); Vega 550 KB, Vega-Lite 246 KB, vega-embed 57 KB. Gzipped, Tabulator is about 112 KB.

## Requirement-to-task map

| Spec criterion | Task |
|---|---|
| 1 download | 2 |
| 2, 3 query panel, keep as tile | 4, 5 |
| 4 Explore gone | 3, 4 |
| 5 free ECharts, maps | 6, 7 |
| 6 Vega-Lite | 8 |
| 7 libraries only when used | 4, 6, 8 (each adds its loader); checked in 10 |
| 8 tables in Tabulator and Grid.js | 3 (Tabulator), 4 (Grid.js) |
| 9 examples | 9 |
| all | 10 |

Tasks 2, 3, 4 and 6 touch `renderer.js` in different places and run in this order, one after the other, one owner. Task 7 depends on 6. Task 8 can run beside 7. Task 9 can start when its example's feature is merged. Task 10 last.

## Tasks

### 1. Decisions and vocabulary

`project/adr/0009-tables-without-ag-grid.md` (new): AG Grid leaves the page; Tabulator draws the paging `table` tile, Grid.js the query panel's result; the three alternatives weighed (Glide Data Grid: React, canvas, not an HTML table; TanStack Table: headless; Grid.js alone: no paging from SQL). Status proposed until the owner approves the spec.

`CONTEXT.md`: **query panel** (the page's SQL panel over the snapshot tables, replacing Explore), **keep as tile** (write the panel's query into the YAML as a new tile, through the preview server), **free ECharts tile** (an `echarts` tile with `option` and `bind` instead of a preset), **map geometry** (a GeoJSON file the build embeds under a `map:` name). The **Explore** entry says it is replaced by the query panel.

- Files: `project/adr/0009-tables-without-ag-grid.md`, `CONTEXT.md`.
- Validation: none beyond reading; documentation (`no-new-test`).
- Done when both files say the above and spec 0012's links resolve.

### 2. Download of a tile's data (spec §1, criterion 1)

- Files: `src/featherbi/assets/renderer.js` (a `download(sql, params, name)` helper and the toolbar button in `mountTable`, `mountSqlTable`, the ECharts mount and later the query panel), `src/featherbi/assets/shell.js` (a toolbar slot for a tile's buttons), `src/featherbi/assets/vendor.lock.json` (the engine extension that writes Excel, when one is needed), `src/featherbi/render.py` (to inline that extension for `--offline`).
- Consumes: the tile's expanded SQL and params, as the tile runs them.
- Produces: one button per tile, three formats; a file `<name> - <title>.<ext>`.
- Behavior: the statement is the tile's SQL wrapped as `COPY (…) TO '<file>' (FORMAT <csv|parquet|xlsx>, HEADER)`; the engine returns the bytes and the page saves them. The `table` tile downloads every row of the current filter, not the visible page. Where the engine cannot write a format, the menu leaves it out. A failure is an alert naming the tile; nothing is written.
- First step, before any code: measure in both engines (upstream duckdb-wasm 1.33.1-dev127, Haybarn 2.0.1-rc3) which of `csv`, `parquet`, `xlsx` `COPY … TO` writes from WebAssembly, and what extension Excel needs. If Excel needs an extension the engine cannot load offline, Excel is left out of v1 and the spec's §1 says so (a spec change: back to the owner).
- Validation, normal risk: in Chromium, on the `sales-ecommerce` example, download the `SQL rows` table as each format; open the Parquet with the DuckDB CLI (`SELECT COUNT(*)`), the CSV with `head`, the Excel with `read_xlsx`; check that the count equals the row count in the tile's title, and with a filter set equals the filtered count. `node --test` over the written files is not needed: the DuckDB CLI is the oracle. One focused Playwright case that the button exists on a table and not on a KPI (`new-test`, in `tests/download.spec.mjs`).
- Done when the three files can be opened with the right row count and the button is on the tiles of §1 only.

### 3. The `table` tile in Tabulator (spec §5, criterion 8)

- Files: `src/featherbi/assets/renderer.js` (`mountTable`, `mountSqlTable`, `loadGrid`, `gridBody`, `gridTheme`), `src/featherbi/assets/app.css` source (`tools/app.css`, the table styles), `src/featherbi/assets/vendor.lock.json`, `src/featherbi/assets.py` (the vendor entry), `tests/table*.spec.mjs`, `tests/journey.spec.mjs` (the SQL-table cases).
- Consumes: what the tile has today — declared columns, the paging SQL with `__row`, the date column, `click`, the row count.
- Produces: the same `table` tile, drawn by Tabulator.
- Behavior: sort by a click on the head (the sort goes into the paging SQL, as today), resizable columns, rows paged from SQL while scrolling (Tabulator's `remote` or `progressive` pagination with a `paginationDataReceived`-style loader that runs the tile's SQL), a row click filters by `click`, the date column in the locale's form, the count in the title. Light and dark follow the page's theme. The table stays an HTML `table` with `th`.
- Prefactoring inside this task: the paging query and the sort translation are factored into one function both grid mounts use, so the library swap is a swap of the drawing.
- Validation, normal risk: the existing SQL-table cases of `tests/journey.spec.mjs` (region totals in SQL order, a row click filters and a second click clears, a DATE row click, BIGINT identifiers exact, the 1,000-row cap with and without the note) are the oracle; they must pass unchanged against Tabulator. One new case where a test asserted AG Grid's own behaviour moves to the new surface, not more. The four designs' table screenshots in `tests/design.spec.mjs` are re-checked by their existing assertions (column heads visible, no overflow).
- Done when those cases pass on Tabulator in Chromium and in the Firefox smoke run, and `ag-grid` is gone from the lock, `assets.py` and the page.

### 4. The query panel with CodeMirror and Grid.js (spec §2, criteria 2 and 4)

- Files: `src/featherbi/assets/renderer.js` (the panel replaces the Explore block; `openQuery`, `runQuery`), `src/featherbi/assets/shell.js` (the header's launcher and a panel host), `src/featherbi/render.py` and `src/featherbi/assets.py` (CodeMirror, its SQL language and completion, Grid.js as lazy libraries: a page loads them on the first open of the panel), `src/featherbi/schema/dashboard.schema.json` and `src/featherbi/config.py` (`explore` and its keys go), `src/featherbi/assets/vendor.lock.json` (perspective and its patched bundle leave; `tools/patch-perspective.mjs` leaves), `skill/featherbi/references/config.md`, `skill/featherbi/references/shell.md`, `skill/featherbi/SKILL.md` (Explore is gone; the panel is described).
- Consumes: the snapshot's tables and columns (from `page`'s model), the engine's `query`, the filter state and `expand`.
- Produces: `actions.openQuery()` for the shell; the panel's table and chart; for task 5 the current statement and chart choice.
- Behavior: the editor completes keywords, table names and, after `table.`, columns. `Ctrl+Enter` and **Run** run the statement. A statement with a `{{filters:<table>}}` placeholder runs with the page's filters; without, unfiltered; one line under the editor says which. The result: **Table** (Grid.js, up to 1,000 rows, sortable by a head, the download of task 2) and **Chart** (bar of the first two columns by default; bar, line, area, scatter, pie; category, value and series chosen from the columns; a chart needs a numeric column). A failed statement shows the engine's message and keeps the last result.
- Validation, normal risk: in Chromium on `sales-ecommerce`: type `SELECT ch` and accept the completion to `channel`; run `SELECT channel, SUM(revenue) AS r FROM orders GROUP BY 1` and see four rows in the table, sorted by a click; set the channel filter and run `SELECT COUNT(*) AS n FROM orders WHERE {{filters:orders}}` and see the filtered count, with the line saying "with the page's filters"; run a statement with a syntax error and see the message. One focused case in `tests/query-panel.spec.mjs` (`new-test`): the completion, the filtered count and the error. The page makes no request for CodeMirror before the panel opens (the request list of the case).
- Done when the panel works, `explore` is gone from the schema and the skill, and no example or test mentions Explore.

### 5. Keep as tile (spec §2, criterion 3)

- Files: `src/featherbi/assets/renderer.js` (the **Keep as tile** button in the panel), `src/featherbi/preview.py` (an endpoint `POST /__featherbi/tile` that takes the tile and the config path, appends the tile to the YAML with `ruamel.yaml` so comments and style stay, then lets the page reload as `--notify` does), `src/featherbi/cli.py` (nothing new: `serve` runs it).
- Consumes: the panel's statement and chart choice (task 4).
- Produces: a new tile at the end of the last section or of `tiles`.
- Behavior: **Table** shown gives a `table` tile of the statement; **Chart** shown gives an `echarts` tile with the chosen preset when the chart is one of the bar, line, area, scatter, pie presets, else a free tile (task 6) with the panel's option. Titles `Query 1`, `Query 2`. The statement is a block scalar. Opened from a file, the button is missing and the panel says keeping needs the preview. The endpoint answers only a request whose config is the one `serve` was started with, and only from the page it serves (the same check as `--notify`).
- Validation, high risk (it writes a file): in `python-tests/preview.test.mjs` (`new-test`): a config with a comment and a quoted style, a POST with a tile, the file keeps the comment and the style and ends with the new tile; a POST with another config's path is refused and the file is unchanged; a POST with a malformed tile is refused and the file is unchanged. In Chromium by hand: keep a chart as a tile and see it on the page after the reload.
- Done when the YAML keeps what it had and gains the tile, and the page shows it.

### 6. The free ECharts tile (spec §3, criterion 5)

- Files: `src/featherbi/validate.py` (an `echarts` tile has `preset` or `option` with `bind`, not both, not neither; `bind` names columns of the query), `src/featherbi/render.py` (the tile carries `option` and `bind`), `src/featherbi/assets/renderer.js` (`chartOption` gets a branch that binds columns into the series' `data` for cartesian, pie and geo series; `click`, `brush`, `zoom` as for a preset), `src/featherbi/schema/dashboard.schema.json`.
- Consumes: the tile's rows as a preset does.
- Produces: any ECharts chart over the query's rows.
- Behavior: `bind` maps `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon` to columns. Cartesian series get `[x, y]` rows; pie `{name, value}`; geo scatter `[lon, lat, value]`. A `color` binding splits the rows into one series per distinct value. `click: [<column>]` filters by the clicked category. An unknown binding name or column is a build error naming tile and column.
- Validation, normal risk: one example config with three free tiles (a bar, a pie, a scatter with `color`) built and opened in Chromium; a click on a bar filters the KPI; the build rejects `bind: {x: nosuch}` with the tile named (`new-test` in `tests/validate.test.mjs`).
- Done when the three charts draw and filter, and the error names the column.

### 7. Map geometries (spec §3, criterion 5)

- Files: `src/featherbi/assets/maps/world.json`, `europe.json`, `germany.json` (GeoJSON, from Natural Earth via DataV's GeoAtlas, their licence noted in a `maps/README.md`), `src/featherbi/render.py` (a dashboard with a tile whose option names `map: <name>` embeds that geometry under `map:<name>`), `src/featherbi/validate.py` (an unknown name is an error listing the three), `src/featherbi/assets/renderer.js` (registers the embedded geometries before the first chart).
- Depends on: 6.
- Validation, low risk (data) and normal (the one registration): a free tile with `series: [{type: "map"}]` and `geo: {map: "germany"}` over a query with a column of German state names draws; `map: france` fails the build naming the three. In the example of task 9.
- Done when the map draws and the unknown name is refused.

### 8. The Vega-Lite tile (spec §4, criteria 6 and 7)

- Files: `src/featherbi/validate.py` (`type: vega`, `spec` without `data`, every `encoding.field` a column), `src/featherbi/render.py` and `src/featherbi/assets.py` (vega, vega-lite and vega-embed as a lazy group: embedded for `--offline`, from the CDN with SRI otherwise, requested only when a `vega` tile exists), `src/featherbi/assets/renderer.js` (`mountVega`: `vegaEmbed` with the rows as data; `click` on a mark filters by the declared field; the page's theme as the config when the spec sets none), `src/featherbi/schema/dashboard.schema.json`, `src/featherbi/assets/vendor.lock.json`.
- Can run beside 7.
- Validation, normal risk: a `vega` tile over the `sales-ecommerce` data draws a bar chart; a click on a bar filters the KPI; `data` in the spec is a build error. One case in `tests/vega.spec.mjs` (`new-test`). A page without a `vega` tile makes no request for Vega (the request list).
- Done when the chart draws and filters and the two refusals hold.

### 9. Examples (spec, criterion 9)

- Files: `examples/query-panel/` (a small dashboard made for the panel; its README walks: open, complete, run, filter, keep as tile), `examples/free-echarts/` (a bar, a pie, a scatter with `color`, and a map of Germany), `examples/vega-lite/` (three charts: a bar, a layered line and point, a color by channel), `examples/sales-ecommerce/README.md` (a line on the download), `examples/README.md`, `tests/examples.spec.mjs` (the three new folders join `FEATURES` and its test).
- Depends on: the feature each shows.
- Validation: the existing feature-examples test builds and opens them (`existing-check`); the kept-as-tile journey is walked once by hand and written down in the README.
- Done when the three examples build, open and are named in the index.

### 10. Final verification

- The journeys of spec 0012's criteria 1–9, on the real surface, once, in Chromium; the Firefox smoke run (`journey`, `outputs`, `explore` — renamed to the panel's case — and `remote`) for the browser-specific paths.
- The claim "only when used": open a default page with none of the new tiles and list its requests: no CodeMirror, no Grid.js, no Tabulator without a table, no Vega. Then one page with each and the requests are there.
- `npm test` on GitHub is the gate; one `--offline` build of the example with a `vega` tile and the map opened with the network blocked.
- Then: the skill says the panel, the free tile and the Vega tile; `CHANGELOG.md` names Explore's removal and the table change, as a breaking change for `explore:`.

## Residual risks and manual checks

- Excel from WebAssembly is not yet shown to work in both engines; task 2 measures it first and the spec may lose Excel (owner decision).
- Tabulator's paging from SQL is the part most likely to behave differently from AG Grid under fast scrolling; the row-count and cap cases of `journey.spec.mjs` are the check.
- Writing YAML from the page touches the author's file; the preview test's three cases cover the two ways it could go wrong (another config, a malformed tile) and the hand check covers the result.
- No `verify-featherbi` recipe exists; the journeys above stand in for it.

## Handoff

Contract version 1; installed skill provenance unknown. After the owner's approval of spec 0012 and this plan: one session builds tasks 1–10 in order (2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10, with 8 beside 7), each task its own commits and its own focused check; the full suite runs on GitHub.
