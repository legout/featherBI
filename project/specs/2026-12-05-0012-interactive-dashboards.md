# Spec 0012: Download, query panel, free charts

Status: **proposed, revision 3** (2026-12-05), minimal on the owner's instruction; revisions 1 and 2 were reviewed twice (`fix-first` each) and their findings that matter are in. Approved only where the owner says so. [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) wins where this spec and it disagree. Plan: [plan 0012](../plans/2026-12-05-0012-interactive-dashboards.md).

Owner decisions (2026-12-05): the query panel replaces Explore and keeps a result as a tile by writing the YAML; CodeMirror 6 is the editor; Grid.js draws the panel's table and Tabulator the `table` tile (AG Grid leaves); presets stay, the free ECharts tile is for the rest; Vega-Lite gets no presets; Leaflet is not added; map geometries come from Natural Earth; `query: false` switches the panel off; each addition has an example.

## 1. Download

A **Download** button on every `table`, `echarts` and `vega` tile and on the query panel's result: **CSV**, **Parquet**, **Excel**. The file holds the tile's rows for the current filters, under `<dashboard name> - <tile title>.<ext>`. The page's engine writes it: CSV with a header, Parquet as a file, Excel through the `excel` extension, which the page loads at the first Excel download; for Excel, a column Excel would round or turn into a serial number (an integer beyond ±(2^53 − 1), a date) is written as text. A failed download is an alert naming the tile.

## 2. The query panel

[Spec 0014](2026-12-09-0014-query-workspace.md) defines the next Query placements and adds a save destination for tabbed layouts. The remaining query behavior below still applies.

**Query** in the header opens a panel; `query: false` in the config removes it (then an `--offline` page embeds nothing for it).

- A CodeMirror editor with SQL highlighting and completion of keywords, the snapshot's table names and their columns after a dot. `Ctrl+Enter` runs the statement over the snapshot tables; a trailing semicolon is allowed. It starts with `SELECT * FROM <first table> LIMIT 100`.
- The statement runs with the page's filters when it has a `{{filters:<table>}}` placeholder, else unfiltered; a line under the editor says which.
- The result shows as **Table** (Grid.js, up to 1,000 rows, sortable, with the download) or as **Chart** (bar, line, area, scatter or pie of the chosen category, value and series columns; a numeric column is needed for a chart). A failed statement shows the engine's message and keeps the last result.
- **Keep as tile** writes the last successful run into the YAML as a new tile at the end and reloads the page: a `table` tile when the table is shown, a free `echarts` tile (§3) when a chart is shown; titled `Query 1`, `Query 2`. The preview server builds from a candidate file first and replaces the author's file only when that build succeeds; the file keeps its comments and indentation. This needs `featherbi serve`; opened from a file, the button is missing and the panel says why.

## 3. The free ECharts tile

An `echarts` tile without `preset` takes an ECharts `option` (without its data keys: `data`, `dataset`, `links`, `nodes`, `source`, `encode`) and a `bind` from SQL columns to `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon`:

```yaml
- type: echarts
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  option: {series: [{type: bar}]}
  bind: {x: channel, y: revenue}
```

The bound columns become the series' data in the form the series type reads. A cartesian series without axes gets category and value axes. `click: [<column>]` filters the dashboard by the clicked value. An unknown binding column is a build error naming tile and column.

**Maps.** `map: world`, `map: europe`, `map: germany` name geometries from Natural Earth that the build embeds under `src/featherbi/assets/maps/` when a tile names one; any other name is a build error listing the three. The region names are those of the data.

## 4. The Vega-Lite tile

`type: vega` with a Vega-Lite `spec` without `data`: the page puts the query's rows in. The build rejects `data` and checks nothing else in the spec (Vega-Lite's own message names a wrong field in the tile). The page loads Vega-Lite (three UMD files, about 850 KB) only when a dashboard has a `vega` tile: from the CDN, or inlined in an `--offline` page. `click: [<field>]` filters by the clicked mark. The page's theme is the spec's config unless the spec sets its own.

## 5. Tables

The `table` tile keeps what it does today — a tile over a source pages from SQL and sorts by asking SQL; a tile with `sql` fetches up to 1,001 rows and sorts the 1,000 shown locally — in Tabulator: an ARIA grid whose rows are focusable and react to Enter where a row can be clicked. The query panel's table is Grid.js. AG Grid leaves the repository.

## The shell contract

Explore's members leave the shell contract; a panel host, its launcher and a tile toolbar slot come. The shell contract becomes **v4**; the builder requires it, the default shell, the test shell and the shell example move to it, `references/shell.md` gets a migration table v3 → v4. `explore:` leaves the schema and the skill; a config with `explore: false` still builds (the builder ignores an unknown key).

## Acceptance criteria

1. **Download** on a `table`, an `echarts` and a `vega` tile and on the panel's result, in three formats; the rows are those of the current filter.
2. **Query** opens from every dashboard's header unless `query: false`; completes `orders.` with its columns; runs with `Ctrl+Enter`; shows the result as a table and as a chart — also on a dashboard without an `echarts` tile, and from an `--offline` build.
3. **Keep as tile** appends a tile the build accepts, keeps the file's comments and indentation, and the page shows it. A tile that would not build leaves the file unchanged and shows the error in the panel.
4. The shell contract is v4; Explore is gone from the page, the skill, the lock and the examples; a v3 shell is rejected naming v4.
5. A free ECharts tile draws, with and without axes in its option; `click` filters; `map: germany` draws; another name is refused.
6. A Vega-Lite tile draws over the query's rows; `data` in the spec is a build error.
7. A page loads CodeMirror, Grid.js, Vega, Tabulator and the `excel` extension only when it uses them.
8. The `table` tile sorts, pages, resizes and filters by a row click as before; `ag-grid` is gone.
9. Examples: the download, a kept query, a free ECharts map, a Vega-Lite chart. They build and open.

## Known gaps (ADR 0008)

`brush` and `zoom` do not work on a free ECharts or a Vega-Lite tile. Sankey and graph charts are a custom tile. A map geometry is embedded whole. The panel checks nothing before it runs a statement.
