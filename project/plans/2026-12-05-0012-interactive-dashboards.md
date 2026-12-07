# Plan 0012: Interactive dashboards — download, query panel, free charts

Status: **proposed, revision 2** (2026-12-05), revised after two independent reviews (`fix-first` each). Source: [spec 0012](../specs/2026-12-05-0012-interactive-dashboards.md) **proposed, revision 2**. This plan is ready to execute only for the parts the owner approves, and two decisions in the spec are still open with him (§2's switch, §3's map source). Planning contract v1; installed skill provenance unknown. It creates no issue and authorizes no implementation.

## Goal

Four additions to the built dashboard in the order the owner values them: download, the query panel that replaces Explore, the free ECharts tile with maps, the Vega-Lite tile; and Tabulator and Grid.js in place of AG Grid. Each loads only what a dashboard uses. Each lands with an example.

## Source and constraints

Spec 0012's acceptance criteria 1–9 and its "Measured facts". [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md): MVP first, one trusted author; a library is loaded by a page only when that page uses it. [ADR 0003](../adr/0003-replaceable-page-shell.md): a change to the shell contract bumps its version. The capture checkpoint: vocabulary goes into `CONTEXT.md` in task 1; one ADR is warranted and is in task 1.

Technology, from the probes: the engines write CSV, Parquet and XLSX (the last through the pinned `excel` extension, 667 KB upstream and 871 KB Haybarn). Tabulator pages from a SQL callback and draws an ARIA grid of `div`s. `ruamel.yaml` round-trips a file with its comments when it is given the file's indentation. CodeMirror has no UMD build: one prebuilt ESM bundle is made by a `tools/` script. Vega ships as three UMD files. ECharts throws on a cartesian series without axes.

Measured sizes, minified, uncompressed, 2026-12-05: AG Grid 1,373 KB + 196 KB CSS (leaves); Tabulator 410 KB + 26 KB CSS; Grid.js 52 KB; CodeMirror with SQL and completion about 400 KB unbundled; Vega 550 KB, Vega-Lite 246 KB, vega-embed 57 KB; the `excel` extension 667–871 KB.

## Requirement-to-task map

| Spec criterion | Task |
|---|---|
| 1 download | 2 |
| 8 `table` in Tabulator | 3 |
| 4 shell v4, Explore gone; 2 panel: editor, run, table, filters, errors | 4 |
| 2 panel: chart view; 7 ECharts for the panel | 5 |
| 5 free ECharts tile | 6 |
| 5 maps | 7 |
| 3 keep as tile | 8 |
| 6 Vega-Lite; 7 Vega only when used | 9 |
| 9 examples | 10 |
| 1–9 | 11 |

One owner, in this order: 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11. Task 7 and task 8 can swap; task 9 can run beside 7 and 8. Task 10 starts per example when its feature is merged.

## Tasks

### 1. Decisions and vocabulary

`project/adr/0009-tables-without-ag-grid.md` (new): AG Grid leaves the page; Tabulator draws the paging `table` tile, Grid.js the query panel's result. Alternatives weighed: Glide Data Grid (canvas, React), TanStack Table (headless), Grid.js alone (no paging from SQL). That Tabulator draws an ARIA grid, not a `<table>`, is said. `project/adr/0003-replaceable-page-shell.md` gets an amendment: the shell contract is v4 from spec 0012 (Explore's members leave; a panel host, its launcher and a tile toolbar slot come).

`CONTEXT.md`: **query panel**, **keep as tile**, **free ECharts tile**, **map geometry**; **Explore** says it is replaced by the query panel; **Shell** says v4.

- Files: the two ADRs, `CONTEXT.md`.
- Validation: documentation (`no-new-test`); the spec's links resolve.
- Done when the four terms and the two amendments are in.

### 2. Download of a tile's data (spec §1, criterion 1)

- Files: `src/featherbi/assets/renderer.js` (a `download()` and the toolbar button in `mountTable`, `mountSqlTable`, the ECharts mount), `src/featherbi/assets/shell.js` (the toolbar slot — the shell contract change of task 4 starts here), `src/featherbi/assets/vendor.lock.json` (the `excel` extension for both engines, pinned with its hash), `src/featherbi/render.py`, `src/featherbi/assets.py` (the extension is inlined for `--offline`), `tests/download.spec.mjs` (new).
- Consumes: the tile's SQL and params as it runs them; for a source `table` the declared columns, without `__row`.
- Produces: one button per tile, three formats, a file `<name> - <title>.<ext>`.
- Behavior: CSV as `COPY (…) TO '<file>' (FORMAT CSV, HEADER)`; Parquet without `HEADER`; Excel as `COPY (…) TO '<file>' (FORMAT XLSX, HEADER true)` after `LOAD excel`, which the page fetches (hash-checked, as the Parquet extension) at the first Excel download. For Excel the statement casts the columns Excel would change to `VARCHAR`: integers beyond ±(2^53 − 1), DATE as `YYYY-MM-DD`, TIMESTAMP as the tile's text. A failure is an alert naming the tile.
- Validation, normal risk (`new-test`, `tests/download.spec.mjs`): on `room-sensors`, whose `Readings per sensor` table is a source table with SQL paging, click Download as CSV with a sensor filter set (S1), read the file with `page.waitForEvent("download")`: it has 10,080 rows — the count the tile's title names for that filter, hand-counted from `make.sql`: one reading per minute for seven days — its columns are the declared ones in order (no `__row`), and a Parquet download is non-empty and starts with `PAR1`. The digits beyond 2^53: a one-row BIGINT fixture in the same test's own config, as text. One case that a KPI has no button. The Excel file is opened once by hand with `read_xlsx` (the DuckDB CLI) and the result written into the PR.
- Done when that case passes and the three files open with the right rows.

### 3. The `table` tile in Tabulator (spec §5, criterion 8)

- Files: `src/featherbi/assets/renderer.js` (`mountTable`, `mountSqlTable`, `loadGrid`, `gridBody`, `gridTheme`; the paging SQL and its sort translation factored into one function), `tools/app.css`, `src/featherbi/assets/vendor.lock.json`, `src/featherbi/assets.py`, `src/featherbi/schema/dashboard.schema.json` (nothing new: `type: table` stays), `tests/journey.spec.mjs`, `tests/pivot-table.spec.mjs`, `tests/long-values.spec.mjs`, `tests/volume.spec.mjs`.
- Consumes: the declared columns, the paging SQL with `__row`, the date column, `click`, the row count.
- Produces: the `table` tile in Tabulator, as two paths: a tile over a source with `progressiveLoad: "scroll"`, `ajaxRequestFunc` and remote sort; a tile with `sql` with up to 1,001 fetched rows sorted locally.
- Behavior: the ARIA grid of spec §5; a row that can be clicked is focusable (`tabindex="0"`) and Enter triggers what the click does; a column head resizes from the keyboard (a width field in its menu). Light and dark follow the page. The `.ag-*` CSS and `--ag-*` variables leave with the library.
- Validation, normal risk: the existing cases keep their expected values; their locators move from `[role="row"][aria-rowindex=…]` to the n-th `gridcell` of a column and from `.ag-*` to the table's roles — `journey.spec.mjs` (region totals in SQL order, a row click filters and a second clears, a DATE row click, BIGINT identifiers exact, the 1,000-row cap with and without the note), `pivot-table.spec.mjs`, `long-values.spec.mjs`, `volume.spec.mjs`. One case added to `journey.spec.mjs` (`new-test`): scrolling a source table past its first SQL block loads the next (the n-th row beyond the block size is shown and is the one the SQL orders there).
- Done when those cases pass in Chromium and the Firefox smoke run, Enter on a focused row filters, and `ag-grid` is gone from the lock, `assets.py`, the CSS and the page.

### 4. Explore out, shell v4, the panel's editor and table (spec §2 and "The shell contract", criteria 2 and 4)

- Files: `src/featherbi/assets/renderer.js` (the Explore block leaves; the panel's host, the editor and the Grid.js table; `openQuery`, `runQuery`), `src/featherbi/assets/shell.js` (the launcher, the panel host; `exploreTable`, `exploreHost`, `explore`, `openExplore`, `closeExplore` leave; `shell: 4`), `src/featherbi/cli.py` and `src/featherbi/render.py` (the builder requires `shell: 4`), `tests/fixtures/plain-shell.js`, `examples/shell-v3/shell.js` and its `README.md` (v4; the folder stays `shell-v3` until task 10 renames it to `shell`), `skill/featherbi/references/shell.md` (v4, with a migration table v3 → v4), `CHANGELOG.md`, `src/featherbi/config.py` and `src/featherbi/schema/dashboard.schema.json` (`explore` leaves; an unknown key stays ignored, so `explore: false` still builds), `src/featherbi/render.py` and `src/featherbi/assets.py` (CodeMirror, its SQL language and completion as one prebuilt bundle in `src/featherbi/assets/editor.bundle.js`, made by `tools/build-editor.mjs`; Grid.js; both loaded when the panel first opens; inlined for `--offline`), `src/featherbi/assets/vendor.lock.json` and `tools/patch-perspective.mjs` (perspective leaves), `src/featherbi/assets/perspective-charts.patched.js`, `tests/explore.spec.mjs`, `tests/patch-perspective.test.mjs`, `tests/shell.spec.mjs`, `tests/outputs.spec.mjs` (the offline-Explore case), `python-tests/local.browser.mjs` ("explicit explore true"), `playwright.config.mjs` (the Firefox `testMatch` names `explore`), `skill/featherbi/references/config.md`, `skill/featherbi/SKILL.md`, `skill/featherbi/references/domains/hr.md`, `examples/{custom-tile,custom-tile-assets,hr}/dashboard.yaml`, `examples/sales-ecommerce/dashboard-minimal.yaml` (`explore: false` leaves), `tests/query-panel.spec.mjs` (new).
- Consumes: the snapshot's tables and columns, the engine's `query`, the filter state and `expand`.
- Produces: `actions.openQuery()` and `actions.closeQuery()` for the shell; the panel's statement and its last successful result for tasks 5 and 8.
- Behavior: the editor starts with `SELECT * FROM <first table> LIMIT 100`; it completes keywords, table names and, after `orders.`, that table's columns (`sql({schema, defaultTable})`); `Ctrl+Enter` and **Run** run the statement, a trailing semicolon allowed; a statement with a `{{filters:<table>}}` placeholder runs with the page's filters, without it unfiltered, and one line says which; the result is a Grid.js table of up to 1,000 rows, sortable by a head, with task 2's download; a failed statement shows the engine's message and keeps the last result. With `--offline`, the bundle and Grid.js are inlined.
- A new dev dependency for the bundle (a bundler such as `esbuild`) needs the owner's approval by `AGENTS.md`; the task asks for it before it starts. If the owner declines, the bundle is built once outside the repository and committed, and `tools/build-editor.mjs` documents how.
- Validation, normal risk (`new-test`, `tests/query-panel.spec.mjs`): on `sales-ecommerce`: type `SELECT * FROM orders` then, in a new statement, `SELECT orders.ch` and accept the completion to `channel`; run `SELECT channel, COUNT(*) AS n FROM orders GROUP BY 1 ORDER BY 1` and see four rows in the table, sorted by a click on the head; set the channel filter and run `SELECT COUNT(*) AS n FROM orders WHERE {{filters:orders}}` and see the filtered count with the line "with the page's filters"; run `SELECT FROM` and see the message; run `SELECT COUNT(*) AS n FROM orders;` and see it work. The page's request list before the panel opens holds neither CodeMirror nor Grid.js. A v3 shell is rejected by the build with a message naming v4 (`tests/shell.spec.mjs`, `new-test`).
- Done when the panel's editor and table work, every file above no longer names Explore or Perspective, the v3 rejection names v4, and `tests/explore.spec.mjs` and `tests/patch-perspective.test.mjs` are gone.

### 5. The panel's chart view (spec §2, criteria 2 and 7)

- Files: `src/featherbi/assets/renderer.js` (the **Chart** view of the panel: type and column choice over the last result; ECharts loaded for the panel when no tile has loaded it), `src/featherbi/assets.py` and `src/featherbi/render.py` (an `--offline` page inlines ECharts when it has the panel, which every page has).
- Produces: the chosen type and columns for task 8.
- Behavior: bar of the first two columns by default; bar, line, area, scatter, pie; category, value and series chosen from the columns; a chart needs a numeric column, else the choice is missing and a line says why.
- Validation, normal risk: on `sales-ecommerce-minimal` (`dashboard-minimal.yaml`: one chart, no ECharts-less case) and on a new config with a `table` tile and a KPI only: run `SELECT channel, SUM(revenue) AS r FROM orders GROUP BY 1`, switch to Chart, see four bars; a click on a bar in the panel does not filter (the panel's chart is a view). The no-ECharts page loads ECharts at the switch (the request list). The same from an `--offline` build of that config.
- Done when the chart shows on a page that had no ECharts and from an offline build.

### 6. The free ECharts tile (spec §3, criterion 5)

- Files: `src/featherbi/validate.py` (`preset`, or `option` with `bind`: one of the two; `bind` names columns of the query; `encode`, `data`, `dataset`, `datasetIndex`, `links`, `nodes`, `source` rejected in `option`; `brush` and `zoom` rejected on a free tile with a message that says why), `src/featherbi/render.py`, `src/featherbi/schema/dashboard.schema.json`, `src/featherbi/assets/renderer.js` (`chartOption` gets the free branch: the bound rows into the series' `data`; axes added when every series is cartesian and none is named; `click` filters by the bound column of the clicked row).
- Produces: the tile task 8 writes.
- Behavior: `bind` maps `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon` to columns; `[x, y]` rows for cartesian series, `{name, value}` for pie and map, `[lon, lat, value]` for a scatter on `geo`; a `color` binding makes one series per distinct value. A click filters by the clicked row's bound column, through the existing option lookup, so exact integers stay exact.
- Validation, normal risk: a config with three free tiles — a bar with axes in the option, a bar without them, a pie — built and opened in Chromium; a click on a bar filters the KPI and the hash names the channel; `bind: {x: nosuch}` fails the build naming tile and column; `brush` on a free tile is refused (`new-test` in `tests/validate.test.mjs`). A case in `tests/free-echarts.spec.mjs` (`new-test`): the two bars and the pie draw; the click filters.
- Done when the three charts draw and filter, and the two refusals name what is wrong.

### 7. Map geometries (spec §3, criterion 5)

- Blocked until the owner names the source. Proposed: Natural Earth (public domain), admin-0 for world and Europe, admin-1 for Germany's states, converted to GeoJSON with the names the data uses.
- Files: `src/featherbi/assets/maps/{world,europe,germany}.json`, `src/featherbi/assets/maps/README.md` (source, version, licence, the region names), `src/featherbi/render.py` (a dashboard embeds a geometry under `map:<name>` when a tile's option names it), `src/featherbi/validate.py` (an unknown `map` name is an error listing the three), `src/featherbi/assets/renderer.js` (registers the embedded geometries before the first chart).
- Depends on: 6.
- Validation, normal risk: a free tile with `series: [{type: "map", map: "germany"}]` over a query with a column of state names draws, the states the data names are filled; `map: france` fails the build naming the three. In `tests/free-echarts.spec.mjs` (`new-test`), not only in an example.
- Done when the map draws and the unknown name is refused.

### 8. Keep as tile (spec §2, criterion 3)

- Depends on: 5 (the choice) and 6 (the tile it writes).
- Files: `src/featherbi/assets/renderer.js` (the **Keep as tile** button in the panel), `src/featherbi/preview.py` (an endpoint `POST /__featherbi/tile`: it takes a tile and the config path, reads the file's indentation, appends the tile with `ruamel.yaml` into a candidate file beside it, builds the dashboard from the candidate, and only on success replaces the author's file with `os.replace` and sets the reload; on failure the candidate is removed, the file is as it was, and the error goes back to the panel; it refuses a config that is not the one it serves and a request whose `Origin` is not its own), `python-tests/preview.test.mjs`.
- Behavior: **Table** shown gives a `table` tile of the last successful statement without its trailing semicolon; **Chart** shown gives a free `echarts` tile with the option the panel drew and `bind` from the chosen columns. Titles `Query 1`, `Query 2`. The statement is a block scalar. Opened from a file, the button is missing and the panel says keeping needs the preview.
- Validation, high risk (it writes the author's file) (`new-test`, in `python-tests/preview.test.mjs`): a config with a comment above `tiles:`, an inline comment, single and double quotes and the indentation the examples use (`- type:` under `tiles:`); a POST with a valid tile, then the file keeps all of that and ends with the new tile, and the page shows it; a POST with a tile whose SQL does not build leaves the file byte-identical and answers with the build's error; a POST with another config's path is refused and the file is unchanged; a POST with another `Origin` is refused. In Chromium by hand: keep a chart as a tile and see it after the reload.
- Done when the five cases pass and the kept chart is on the page.

### 9. The Vega-Lite tile (spec §4, criteria 6 and 7)

- Can run beside 7 and 8.
- Files: `src/featherbi/validate.py` (`type: vega`; `spec` without `data`; no field check), `src/featherbi/render.py` and `src/featherbi/assets.py` (vega, vega-lite and vega-embed as three UMD files in the lock with SRI; inlined for `--offline`; requested only when a `vega` tile exists), `src/featherbi/assets/renderer.js` (`mountVega`: `vegaEmbed(host, {…spec, data: {values: rows}})`; `click` on a mark filters by the declared field; the page's theme as the config when the spec sets none), `src/featherbi/schema/dashboard.schema.json`, `src/featherbi/assets/vendor.lock.json`, `tests/vega.spec.mjs` (new).
- Validation, normal risk (`new-test`): a `vega` tile over `sales-ecommerce` draws a bar chart with a `transform` field in use; a click on a bar filters the KPI; `data` in the spec is a build error; a page without a `vega` tile makes no request for Vega.
- Done when the chart draws and filters and the two checks hold.

### 10. Examples (spec, criterion 9)

- Files: `examples/query-panel/` (a dashboard made for the panel; its README walks open, complete, run, filter, keep as tile), `examples/free-echarts/` (a bar with axes, a bar without, a pie, a scatter with `color`, a map of Germany), `examples/vega-lite/` (a bar, a layered line and point, a `transform`), `examples/shell-v3` renamed to `examples/shell` (v4), `examples/sales-ecommerce/README.md` (a line on the download), `examples/README.md`, `tests/examples.spec.mjs`.
- Depends on: the feature each shows.
- Validation: the feature-examples loop in `tests/examples.spec.mjs` (`existing-check`) builds and opens the three new folders — the loop's list is extended, not only `FEATURES` — and a missing chart fails it (each example asserts one visible element of its chart or table). The kept-as-tile journey is walked once by hand and written into the README.
- Done when the three examples build, open and are named in the index.

### 11. Final verification

- The journeys of spec 0012's criteria 1–9 once, in Chromium; the Firefox smoke run for the browser-specific paths (its `testMatch` now names the panel's case instead of `explore`).
- "Only when used", once: a default page with none of the new tiles and the panel unopened lists no request for CodeMirror, Grid.js, Tabulator without a table, Vega or ECharts (when it has no `echarts` tile); one page with each lists them.
- One `--offline` build of the example with a `vega` tile, a table and the map, opened with the network blocked: the chart, the table and the panel's two views work.
- The gate is `npm test` on GitHub. Then the skill says the panel, the free tile and the Vega tile, and `CHANGELOG.md` names the shell contract v4, Explore's removal and the table change as breaking for a custom shell and `explore:`.

## Residual risks and manual checks

- The bundle step for CodeMirror may need a bundler as a dev dependency; the owner decides before task 4 starts.
- Tabulator's paging from SQL under fast scrolling is the part most likely to differ from AG Grid; the new "next block" case and the cap cases of `journey.spec.mjs` are the check.
- Two spec decisions are open with the owner: the panel's switch and what `--offline` embeds for it, and the source of the map geometries. Task 7 does not start before the second.
- No `verify-featherbi` recipe exists; the journeys above stand in for it.

## Handoff

Contract version 1; installed skill provenance unknown. After the owner's approval of spec 0012 revision 2 and this plan: one session builds tasks 1–11 in order (2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11), each task its own commits and its own focused check; the full suite runs on GitHub.
