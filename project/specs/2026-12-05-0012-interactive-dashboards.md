# Spec 0012: Interactive dashboards — download, query panel, free charts

Status: **proposed, revision 1** (2026-12-05), written for the owner's review from the decisions of 2026-12-05 in chat. It is approved only where the owner says so; until then it authorizes no implementation. Where this spec and [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) disagree, the ADR wins.

Related: [spec 0001](2026-11-24-0001-featherbi-v1.md) (tiles, Explore), [spec 0009](2026-11-30-0009-pair-mode-and-custom-tiles.md) (custom tiles, the preview), [spec 0011](2026-12-02-0011-ui-craft-from-design-skill-review.md) (UI rules), [ADR 0007](../adr/0007-ui-craft-rules.md). The plan is [plan 0012](../plans/2026-12-05-0012-interactive-dashboards.md).

## Goal

Four additions to the built dashboard, in this order of value to an author: a download of what a tile shows, a query panel that replaces Explore, a free ECharts tile for every chart ECharts can draw, and a Vega-Lite tile. Each is used only when a dashboard asks for it, so a dashboard without it loads nothing extra.

## Owner decisions this spec is based on

- The query panel is wanted ("genau das brauchen wir"), with the result kept as a new tile of the dashboard by writing the YAML.
- Explore is replaced: its design and its handling do not fit the dashboard. No example uses it today.
- The SQL editor is CodeMirror 6 with `@codemirror/lang-sql`, not Monaco: Monaco is 3.7 MB and completes keywords only; CodeMirror is about 300 KB and completes table and column names from a schema it is given.
- Tables: Grid.js for small results (the query panel), Tabulator for the paging `table` tile. Both replace AG Grid. The owner asked for both and accepted that the tables will look different.
- Presets stay for the common charts; the free tile is for everything else. Vega-Lite gets no presets: its spec is the preset.
- Leaflet is not added: ECharts draws points and areas on a map, and a street map stays possible as a custom tile.
- Map geometries (world, Europe, Germany) may be put in the repository.
- Each addition comes with an example under `examples/`.

## 1. Download of a tile's data

Every `table` tile, every `echarts` tile and the query panel's result get one button **Download** in the tile's toolbar. It offers **CSV**, **Parquet** and **Excel**.

- The file holds what the tile shows for the current filters: the `table` tile every row of the current filter, not only the visible page; an `echarts` tile the rows of its query; the query panel its result.
- Names: `<dashboard name> - <tile title>.<ext>`, with characters a file name cannot hold replaced by `-`.
- The formats are written by the page's query engine from the same SQL the tile uses: CSV as RFC 4180 with a header row and UTF-8, Parquet as a file the DuckDB CLI and Python read, Excel as `.xlsx`. Where an engine does not support a format, that entry is missing from the menu, not an error.
- A column of exact digits beyond ±(2^53 − 1) stays its digits; a DATE is `YYYY-MM-DD`; a TIMESTAMP is the text the tile shows.
- A failed download shows an alert that names the tile and the reason and changes nothing.
- A `kpi`, `text` or `custom` tile has no download.

## 2. The query panel (replaces Explore)

A dashboard may open a **Query** panel from its header, where the Explore launcher was. It is the one way to look at the data without a tile made for it, and the way to make a new tile without writing YAML by hand.

**Start.** The panel shows the tables of the snapshot with their columns, one line each, and an empty editor.

**Query.** A CodeMirror editor with SQL highlighting and completion: keywords, the snapshot's table names and, after a table name and a dot, its columns. `Ctrl+Enter` (or the **Run** button) runs the statement over the snapshot tables. The editor starts with one statement: `SELECT * FROM <the first table> LIMIT 100`.

**Result.** Below the editor, as **Table** and as **Chart**, switchable:

- Table: a Grid.js table of up to 1,000 rows, sortable by a click on a column head, with the download of §1. More rows: a line says how many there are in total.
- Chart: a bar chart of the first two columns by default (the first as category, the second as value), with a choice of bar, line, area, scatter, pie and a choice of which columns are category, value and series. A chart of the result needs a numeric column; without one the choice is missing and a line says why.

**Filters.** The query runs with the page's filters when the statement contains a `{{filters:<table>}}` placeholder, and without them when it does not — the same rule as a tile. The panel says which it is, in one line under the editor.

**Errors.** A failed statement shows the engine's message under the editor and keeps the last result.

**Keep as a tile.** The button **Keep as tile** writes the query into the dashboard's YAML as a new tile and reloads the page:

- With **Table** shown: a `table` tile of the statement (`type: table`, `sql: …`). With **Chart** shown: an `echarts` tile with the chosen preset when the chart is one of the bar, line, area, scatter or pie presets, else a free tile of §3 with the option the panel drew.
- The tile is appended at the end of the last section (or of `tiles`), titled `Query` followed by a number: `Query 1`, `Query 2`.
- The YAML keeps its comments and formatting; the new tile is written in the file's own style. The statement is written as a block scalar, one line as it was typed.
- This needs `featherbi serve`: the page sends the tile to the preview server, which writes the YAML, builds and lets the page reload. In a dashboard opened from a file the button is missing, and a line says that keeping a tile needs the preview.

**Out of scope.** Editing a kept tile from the page (it is a normal tile now: edit the YAML). Saving the statement across reloads. More than one statement at a time.

## 3. The free ECharts tile

An `echarts` tile without `preset` takes a whole ECharts option and a binding:

```yaml
- type: echarts
  title: Where the orders come from
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  option:
    series: [{type: "bar"}]
  bind: {x: channel, y: revenue}
```

- `option` is the ECharts option as YAML, without data: the build rejects the keys that bind data (`data`, `dataset`, `datasetIndex`, `encode`, `links`, `nodes`, `source`), as it does for a preset's `option`.
- `bind` maps the SQL columns to the series' fields: `x`, `y`, `color`, `size`, `name`, `value` and `lat`/`lon` for a geo series. Each name is a column of the query; an unknown column is a build error naming tile and column. A bound column becomes the series' `data` in the form ECharts reads for the series type: `[x, y]` rows for cartesian series, `{name, value}` for pie, `[lon, lat, value]` for a geo scatter.
- **Interactions** as with a preset: `click: [channel]` filters the dashboard by the clicked category, `brush` and `zoom` work when the chart has a cartesian axis. The tile declares them the same way; the option needs no handler.
- **Maps.** The page can draw `geo` and `map` series when the geometry is registered. `map: world`, `map: europe` and `map: germany` name geometries the build embeds (GeoJSON under `src/featherbi/assets/maps/`, world about 250 KB, Europe about 150 KB, Germany about 700 KB); a dashboard embeds only the maps its tiles name. Any other name is a build error that lists the three. Other geometries: a custom tile that calls `echarts.registerMap` with its own file.
- With `option`, `format` and `locale` apply to the value axis labels as for a preset.

**Presets and the free tile.** A preset stays the short way for the common charts. The 21 presets stay as they are, except that the ones which are a bar chart with one setting — `stacked-bar`, `pareto`, `waterfall` — are kept; removing presets is a separate decision with the owner, not part of this spec.

## 4. The Vega-Lite tile

```yaml
- type: vega
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  spec:
    mark: bar
    encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}
```

- `spec` is a Vega-Lite specification without `data`; the rows of the query are its data. The build rejects `data` in the spec and a field in `encoding` that is not a column of the query.
- The page embeds Vega-Lite (vega, vega-lite, vega-embed; about 550 KB + 250 KB + 60 KB, minified) only when a dashboard has a `vega` tile; a default page loads it from the CDN with SRI, `--offline` inlines it, as for the other libraries.
- Filters, click, brush and zoom: a click on a mark filters the dashboard when the tile declares `click: [<field>]`; `brush` and `zoom` are not supported on this tile in v1.
- The spec's theme follows the page's light and dark scheme: the page passes the theme's colours as a Vega-Lite config unless the spec sets its own.
- `locale` does not apply to a Vega-Lite tile in v1 (Vega-Lite formats numbers with its own `numberFormat`).

## 5. Tables without AG Grid

The `table` tile is drawn by **Tabulator** and the query panel's result by **Grid.js**; AG Grid leaves the repository with its 1.4 MB.

- The `table` tile keeps what it does today: columns as declared, sort by a click on the head, resizable columns, rows paged from SQL while scrolling, a row click filters the dashboard by the tile's `click`, the date column in the locale's form, the row count in the title.
- The tables follow the page's theme and design: the four designs' card and header styles apply, light and dark.
- A table stays an HTML table for the screen reader: a `table` with `th`, a click on a `th` sorts, rows are focusable where a row can be clicked.

## Acceptance criteria

1. A `table` tile, an `echarts` tile and the query panel have a **Download** with CSV, Parquet and Excel; the file holds the rows of the current filter; an integer beyond 2^53 keeps its digits; a failed download names the tile.
2. The **Query** panel opens from the header of every dashboard, with or without `explore:` in the config. It completes table and column names. `Ctrl+Enter` runs; a statement without a placeholder runs unfiltered and the panel says so. The result shows as a table of up to 1,000 rows and as a chart with a choice of type and columns.
3. **Keep as tile** appends a tile to the YAML, keeps the file's comments, and the page shows the new tile after the reload. Opened from a file, the button is missing and the panel says why.
4. A dashboard with `explore: false` and one without `explore` both open the panel; `Explore` is gone from the page, the skill and the vendor lock.
5. An `echarts` tile with `option` and `bind` draws the chart; `click` on the bound category filters the dashboard; `map: germany` draws the map with the build's geometry; `map: france` is a build error naming the three available.
6. A `vega` tile draws its spec over the query's rows; `data` in the spec is a build error; a click on a mark with `click` filters the dashboard.
7. A default page without a `vega` tile and without the panel's editor opened makes no request for Vega or CodeMirror. A page with a `vega` tile loads Vega; an `--offline` page inlines it.
8. The `table` tile sorts, pages, resizes and filters by a row click as before, in light and dark, in Tabulator; the query panel's table sorts by a column head in Grid.js. `ag-grid` is gone from the lock and the page.
9. Each addition has an example under `examples/`: a download on an existing table, a query kept as a tile, a free ECharts map, a Vega-Lite chart. The index names them.

## Non-goals

- Editing a kept tile from the page; more than one statement in the panel.
- Vega (not Vega-Lite); Vega-Lite presets.
- Leaflet or other map libraries; street-map tiles.
- Excel written by the build; a download of a `kpi`, `text` or `custom` tile.
- A table of millions of rows (Glide Data Grid); it stays possible as a custom tile.
- Removing presets beyond what §3 says.

## Known gaps (ADR 0008)

- A kept tile's statement is saved as typed; the panel does not format it.
- A map geometry is embedded whole, however few of its regions the data names.
- Vega-Lite's brush and zoom selection do not reach the dashboard's filters.
- The query panel's completion knows tables and columns, not the functions' arguments.
