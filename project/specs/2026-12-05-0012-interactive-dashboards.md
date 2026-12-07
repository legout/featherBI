# Spec 0012: Interactive dashboards — download, query panel, free charts

Status: **proposed, revision 2** (2026-12-05), revised after two independent reviews (`fix-first` each; the findings are folded in below). Written for the owner's review from the decisions of 2026-12-05 in chat. It is approved only where the owner says so; until then it authorizes no implementation. Where this spec and [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) disagree, the ADR wins. **Two decisions are open with the owner:** §2's switch for the panel and §3's source of the map geometries.

Related: [spec 0001](2026-11-24-0001-featherbi-v1.md) (tiles, Explore), [spec 0009](2026-11-30-0009-pair-mode-and-custom-tiles.md) (custom tiles, the preview), [spec 0011](2026-12-02-0011-ui-craft-from-design-skill-review.md) (UI rules), [ADR 0003](../adr/0003-replaceable-page-shell.md) (the shell contract), [ADR 0007](../adr/0007-ui-craft-rules.md). The plan is [plan 0012](../plans/2026-12-05-0012-interactive-dashboards.md).

## Goal

Four additions to the built dashboard, in this order of value to an author: a download of what a tile shows, a query panel that replaces Explore, a free ECharts tile for every chart ECharts can draw, and a Vega-Lite tile. Each is loaded only when a dashboard uses it. AG Grid leaves the page; Tabulator and Grid.js draw the tables.

## Owner decisions this spec is based on

- The query panel is wanted ("genau das brauchen wir"), with the result kept as a new tile of the dashboard by writing the YAML.
- Explore is replaced: its design and its handling do not fit the dashboard.
- The SQL editor is CodeMirror 6 with `@codemirror/lang-sql`, not Monaco.
- Tables: Grid.js for the query panel's result, Tabulator for the paging `table` tile; both replace AG Grid.
- Presets stay for the common charts; the free tile is for everything else. Vega-Lite gets no presets.
- Leaflet is not added.
- Map geometries may be put in the repository.
- Each addition comes with an example under `examples/`.

## Measured facts (2026-12-05, probes in both engines' offline builds and in the DuckDB CLI)

- `COPY … TO` writes CSV, Parquet and XLSX from both browser engines. CSV takes `HEADER`; Parquet refuses `HEADER`; XLSX needs the `excel` extension (667 KB upstream, 871 KB Haybarn; both engines' repositories serve it) and `HEADER true`. A CSV export ends lines with LF. XLSX writes BIGINT as a number, which Excel reads rounded to 15 digits, and DATE and TIMESTAMP as serial numbers.
- Tabulator 6.3.1 pages from a SQL callback (`progressiveLoad: "scroll"`, `ajaxRequestFunc`, remote sort) and renders an ARIA grid of `div`s (`grid`, `row`, `columnheader`, `gridcell`), not a `<table>`; it does not focus rows.
- `ruamel.yaml` keeps comments and quotes in round-trip mode; with its default settings it re-indents the whole file. With the file's own indentation it writes the file back unchanged except for the new tile.
- CodeMirror's `+esm` modules from jsDelivr pull two versions of `@codemirror/state` and fail; it needs one prebuilt bundle. Vega from `+esm` is 71 modules; its UMD builds are three files.
- An ECharts bar series without `xAxis`/`yAxis` throws in 6.1. A `map` series needs `series[].map`, not only `geo.map`.
- A preset `bar` over columns `channel, r` fails the build (`missing result columns "x", "y"`); a `table` tile whose SQL ends in `;` fails the build.
- The builder accepts an unknown config key without a word, so `explore: false` stays valid and is ignored.

## 1. Download of a tile's data

Every `table` tile, every `echarts` tile, every `vega` tile and the query panel's result get one button **Download**. It offers **CSV**, **Parquet** and **Excel**.

- The file holds what the tile shows for the current filters: the `table` tile its declared columns for every row of the current filter (not only the visible page, and without the internal `__row`); an `echarts` or `vega` tile the rows of its query; the query panel the result of its last successful run.
- Names: `<dashboard name> - <tile title>.<ext>`, with characters a file name cannot hold replaced by `-`.
- The page's query engine writes the file from the tile's SQL. Per format: CSV with a header row and UTF-8; Parquet as a file the DuckDB CLI and Python read; Excel as `.xlsx` through the `excel` extension, which the build pins like the Parquet extension and which the page loads at the first Excel download only. Excel columns that Excel would round or turn into a serial number are written as text: integers beyond ±(2^53 − 1), DATE as `YYYY-MM-DD`, TIMESTAMP as the text the tile shows. CSV and Parquet keep the column's type.
- A failed download shows an alert that names the tile and the reason and changes nothing.
- A `kpi`, `text`, `pivot` or `custom` tile has no download.

## 2. The query panel (replaces Explore)

A dashboard opens a **Query** panel from its header, where the Explore launcher was. It is the one way to look at the data without a tile made for it, and the way to make a new tile without writing YAML by hand.

**Switch.** The panel is on every dashboard. *Open with the owner:* whether a dashboard can switch it off (`query: false`), as `explore: false` switched off Explore, and what an `--offline` page embeds for it.

**Start.** The panel shows the tables of the snapshot with their columns, one line each, and an editor holding `SELECT * FROM <first table> LIMIT 100`.

**Query.** A CodeMirror editor with SQL highlighting and completion: keywords, the snapshot's table names and, after a table name and a dot, its columns. `Ctrl+Enter` (or **Run**) runs the statement over the snapshot tables. A trailing semicolon is allowed.

**Result.** Below the editor, as **Table** and as **Chart**, switchable:

- Table: a Grid.js table of up to 1,000 rows, sortable by a click on a column head, with the download of §1. More rows: a line says how many there are in total.
- Chart: a bar chart of the first two columns by default, with a choice of bar, line, area, scatter, pie and of which columns are category, value and series. A chart needs a numeric column; without one the choice is missing and a line says why. The chart is drawn by ECharts, which the page loads for the panel's chart view when it has not loaded it for a tile — in an `--offline` page too.

**Filters.** The query runs with the page's filters when the statement contains a `{{filters:<table>}}` placeholder, and without them when it does not — the same rule as a tile. The panel says which it is, under the editor.

**Errors.** A failed statement shows the engine's message under the editor and keeps the last result. **Download** and **Keep as tile** always act on the last successful run, never on a statement edited since.

**Keep as tile.** The button writes the last successful run into the dashboard's YAML as a new tile and reloads the page:

- **Table** shown: a `table` tile of the statement, without a trailing semicolon.
- **Chart** shown: a free `echarts` tile of §3 with `option` and `bind`, built from the chosen type and columns. Never a preset: a preset names its columns (`x`, `y`), the statement names its own.
- The tile is appended at the end of the last section (or of `tiles`), titled `Query` followed by a number: `Query 1`, `Query 2`.
- The YAML keeps its content, comments and scalar styles: the writer reads the file's indentation and writes the new tile in it. The statement is written as a block scalar.
- **The file is never left broken.** The preview server first builds the dashboard from the candidate file; only when that build succeeds does it replace the author's file and let the page reload. When the build fails, the file is as it was and the panel shows the build's error. The file is replaced atomically (written beside, then renamed).
- The write goes only to the config the preview serves, and the server accepts it only from the page it serves (a request with another `Origin` is refused).
- This needs `featherbi serve`. In a dashboard opened from a file the button is missing, and a line says that keeping a tile needs the preview.

**Out of scope.** Editing a kept tile from the page. Saving the statement across reloads. More than one statement at a time.

## 3. The free ECharts tile

An `echarts` tile without `preset` takes a whole ECharts option and a binding:

```yaml
- type: echarts
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  option:
    xAxis: {type: category}
    yAxis: {type: value}
    series: [{type: "bar"}]
  bind: {x: channel, y: revenue}
```

- `option` is the ECharts option as YAML, without data. The build rejects the keys that hold data (`data`, `dataset`, `datasetIndex`, `links`, `nodes`, `source`) and `encode`.
- When every series is cartesian and the option names no axes, the page adds `xAxis: {type: category}` and `yAxis: {type: value}`.
- `bind` maps SQL columns to the series' data: `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon`. Each is a column of the query; an unknown name or column is a build error naming tile and column. A bound column becomes the series' `data` in the form ECharts reads for the series type: `[x, y]` rows for cartesian series, `{name, value}` for pie and map, `[lon, lat, value]` for a scatter on `geo`. A `color` binding splits the rows into one series per distinct value.
- **Interactions.** `click: [<column>]` filters the dashboard by the clicked value of that bound column. `brush` and `zoom` are not supported on a free tile in v1 (a known gap below).
- **Maps.** The page draws `geo` and `map` series when the geometry is registered. `map: world`, `map: europe` and `map: germany` name geometries the build embeds (GeoJSON under `src/featherbi/assets/maps/`); a `map` series sets `series[].map` to that name. A dashboard embeds only the maps its tiles name. Any other name is a build error that lists the three. *Open with the owner:* the source — Natural Earth (public domain) is proposed; the regions' names must match what the data uses.
- **Not reachable in v1:** charts whose data is not rows of one query — a Sankey or graph needs `links`/`nodes`. A custom tile draws those.

## 4. The Vega-Lite tile

```yaml
- type: vega
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  spec:
    mark: bar
    encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}
```

- `spec` is a Vega-Lite specification without `data`; the page puts the query's rows in as `data.values`. The build rejects `data` in the spec. It does not check `encoding.field` against the query's columns: a field may come from a `transform`, a `layer` or a `facet`, and Vega-Lite names a wrong field in the tile.
- The page loads Vega-Lite (the UMD builds of vega, vega-lite and vega-embed: about 550 KB, 250 KB and 60 KB minified) only when a dashboard has a `vega` tile: from the CDN with SRI in a default page, inlined in an `--offline` page.
- `click: [<field>]` filters the dashboard by the clicked mark's field. `brush` and `zoom` are not supported on this tile in v1.
- The spec's theme follows the page's light and dark scheme: the page passes the theme's colours as a Vega-Lite config unless the spec sets its own. `locale` does not apply (Vega-Lite has its own `numberFormat`).

## 5. Tables without AG Grid

The `table` tile is drawn by **Tabulator** and the query panel's result by **Grid.js**; AG Grid leaves the repository with its 1.4 MB.

- The `table` tile keeps what it does today, as two paths: a tile over a source pages its rows from SQL while scrolling and sorts by asking SQL again (`progressiveLoad`, remote sort); a tile with `sql` fetches up to 1,001 rows and sorts the shown 1,000 locally. Columns as declared, resizable by dragging and from the keyboard, the date column in the locale's form, the count in the title, a row click filters by the tile's `click`.
- **Accessible grid.** The table is an ARIA grid with the roles `grid`, `row`, `columnheader`, `gridcell`; a click on a column head sorts; a row that can be clicked is focusable and reacts to Enter. Tabulator draws none of the keyboard behaviour itself: the page adds it.
- The tables follow the page's theme and design, light and dark.

## The shell contract

The panel replaces Explore's members of the shell contract (`exploreTable`, `exploreHost`, `explore(phase)`, `openExplore`, `closeExplore`) and adds a panel host, its launcher and a toolbar slot for a tile's buttons. That is a contract change: the shell contract becomes **v4**. The builder requires `shell: 4`; the default shell, the plain test shell and `examples/shell-v3` move to it; `references/shell.md` gets a migration table v3 → v4; `CHANGELOG.md` names it. `explore:` leaves the schema and the skill; a config that still has `explore: false` builds as before, because the builder ignores a key it does not know.

## Acceptance criteria

1. A `table` tile, an `echarts` tile, a `vega` tile and the query panel have a **Download** with CSV, Parquet and Excel. The file holds the declared columns of the current filter, without `__row`; an integer beyond 2^53 keeps its digits in every format; a DATE is `YYYY-MM-DD` in every format; a failed download names the tile.
2. The **Query** panel opens from the header of every dashboard, with or without `explore:` in the config. It completes `orders.` with that table's columns. `Ctrl+Enter` runs; a statement without a placeholder runs unfiltered and the panel says so; a trailing semicolon is allowed. The result shows as a table of up to 1,000 rows and as a chart with a choice of type and columns — also on a dashboard without an `echarts` tile, and from an `--offline` build.
3. **Keep as tile** appends a tile to the YAML, keeps the file's comments, indentation and scalar styles, and the page shows the new tile after the reload. A kept chart is a free tile with `bind` and builds. A tile that would not build leaves the file byte-identical and shows the error in the panel. A write for another config or from another origin is refused. Opened from a file, the button is missing and the panel says why.
4. The shell contract is v4; `Explore` is gone from the page, the schema, the skill, the vendor lock, the tools, the tests and every example; a v3 shell is rejected with a message that names the migration.
5. An `echarts` tile with `option` and `bind` draws the chart — with and without axes in the option; `click` on the bound category filters the dashboard; a `map` series with `map: germany` draws the map with the build's geometry; `map: france` is a build error naming the three available.
6. A `vega` tile draws its spec over the query's rows, with a `transform` field allowed; `data` in the spec is a build error; a click on a mark with `click` filters the dashboard.
7. A default page without a `vega` tile makes no request for Vega; a page without an `echarts` tile makes no request for ECharts until the panel's chart view is opened; no page requests Tabulator without a table, Grid.js or CodeMirror before the panel opens, or the Excel extension before an Excel download. An `--offline` page with a `vega` tile has Vega inlined.
8. The `table` tile sorts, pages, resizes and filters by a row click as before, in light and dark, in Tabulator; its rows are focusable and react to Enter where a row can be clicked; the query panel's table sorts by a column head in Grid.js. `ag-grid` is gone from the lock and the page.
9. Each addition has an example under `examples/`: the download on a table the example really has, a query kept as a tile, a free ECharts map, a Vega-Lite chart with a `transform`. The index names them, and the examples test builds and opens them.

## Non-goals

- Editing a kept tile from the page; more than one statement in the panel.
- Vega (not Vega-Lite); Vega-Lite presets.
- Leaflet or other map libraries; street-map tiles.
- A download of a `kpi`, `text`, `pivot` or `custom` tile; a download written by the build.
- Sankey and graph charts on the free tile; a table of millions of rows (Glide Data Grid) — both stay possible as a custom tile.
- Removing presets.

## Known gaps (ADR 0008)

- A kept tile's statement is saved as run, without a trailing semicolon.
- A map geometry is embedded whole, however few of its regions the data names.
- `brush` and `zoom` do not work on a free ECharts tile or a Vega-Lite tile.
- The query panel's completion knows tables and columns, not the functions' arguments.
- The build does not check a Vega-Lite `encoding.field` against the query; Vega-Lite's message names a wrong field in the tile.
