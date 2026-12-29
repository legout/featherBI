# Changelog

## Unreleased

- **Local chart PNG.** ECharts and Vega-Lite tiles add **PNG** to the existing **Download** menu when a plot is available. **Zoom**, **Pan** and **Undo zoom** adjust the view without filtering, linked guides compare coordinates across eligible plots, and ECharts **Inspect** handles legend isolation and generated colour-scale highlighting; authored `dataZoom`, Vega scale bindings and `visualMap` remain author-managed. The browser saves the current plot at twice its displayed resolution, with axes, visible legend entries, zoom and committed selection but without controls, tooltips or hover guides. No service or network is used, live filters and author settings stay unchanged, and a localized failure offers a retry or row download. The image contains the chart only. (spec 0022, #427)
- **Interactive tables.** Every `table` tile pages, sorts, searches and filters its rows in the browser's DuckDB, with no 1,000-row cap, also over a `live` source. New keys: `page_size`, `search`, `filters`, `summaries`, `fields` (label, format, alignment, data bar, heatmap, link, pin, wrap, hidden), `footer` and `selection`. A filter pill can become a dashboard filter with **Apply to dashboard**; **Inspect row** shows one row in full. See the [config reference](skill/featherbi/references/config.md#tables). (spec 0021)
- **Query panel.** The result is the same interactive table, with column summaries on and every row paged. A **Schema** list shows each table's columns and types, inserts quoted names into the statement and previews a table. (#419)
- **Pivot.** Column headers sort the rows while totals stay in place, `heatmap: true` tints the cells, and the tile has the Download menu. (#419)
- **Smaller pages.** Tables run on `@tanstack/table-core`; Tabulator and Grid.js are no longer fetched or embedded. (ADR 0011)
- **Report print.** A printed `report` keeps a table's rows, header, footer and filter pills as text and leaves out its controls. (#419)

## 0.10.1 - 2026-12-17

- **Interactive gallery.** A public [examples gallery](https://legout.github.io/featherBI/gallery/) now publishes eight working dashboards, with six examples derived from licensed public datasets and synthetic examples clearly identified. Each preview links to its exact source and interactive dashboard.
- **Broader examples.** Existing examples now cover every built-in design, every bundled theme and all 21 ECharts presets, including a Vega-Lite showcase and a linked-selection example.
- **Collapsible tiles.** Every non-KPI tile can be collapsed from its title row without changing filters or link state. Chart controls stay on one row, and hover or keyboard focus explains each icon with a tooltip.
- **Clearer Query SQL.** The Query editor shows the author's readable statement without the internal snapshot key `__row`; that hidden key is still added for execution, download and saved tiles.
- **Table focus.** Keyboard focus is now visibly painted around a populated table viewport, not only its heading or an offscreen control.

## 0.10.0 - 2026-12-16

- **Installation and guides.** Install `featherbi` from PyPI. The [documentation site](https://legout.github.io/featherBI/) includes a first dashboard tutorial, recipes, reference and explanations.
- **Reusable credentials.** Share a named identity across local connections without sharing their storage prefixes.
- **Live reads.** Distinguish blocked cross-origin reads from missing files after DuckLake attachment.

- **Protected snapshot builds in CI.** A guide with synthetic GitHub Actions and GitLab CI recipes for private-storage snapshots: trusted branches, federation or protected inputs, scheduled refresh, stale builds, an output secret check, and restricted artifact and site access for all embedded rows. Unqualified: no CI run or cloud access (spec 0020 A4). See [Protected snapshot builds](skill/featherbi/references/ci-snapshots.md). (#381)

- **Google Cloud Storage.** A `type: gcs` connection (`gs://<bucket>/<prefix>/` and its `gcs://` alias) with an OAuth token file, the explicit `gcloud` CLI or HMAC keys from named environment or external dotenv variables reads files through a temporary, scoped, read-only secret; no ambient or AWS credential is tried. Unqualified until verified against a real bucket; the identity still needs a storage-side read-only grant (spec 0020 A3, A4).

- **Azure Blob Storage and ADLS Gen2.** A `type: azure` connection (a storage account and account-qualified Blob `az://<account>.blob.core.windows.net/<container>/` or ADLS Gen2 `abfss://<container>@<account>.dfs.core.windows.net/` prefixes) with the Azure CLI sign-in or a short-lived Storage token from an external file reads Parquet files and Delta tables named in `read` expressions into snapshots, for `build`, `serve` and `profile`. Each source session gets one temporary scoped Azure secret per selected connection, isolated from persistent secrets, so accounts that share a container name keep their own identity. Unqualified: verified against synthetic fixtures only. See [Azure Blob Storage and ADLS Gen2](skill/featherbi/references/sources.md#azure-blob-storage-and-adls-gen2). (#379)

- **OneLake files and Delta tables.** A `type: onelake` connection (workspace and item GUID) with the Azure CLI sign-in or a short-lived Storage token from an external file reads Parquet files (`file: Files/…`) and Delta tables at their current version (`table: name` or `schema.name`) into snapshots, for `build`, `serve` and `profile`. Each source session gets one temporary Azure secret for that item; the token file is read again for every session. See [OneLake files and Delta tables](skill/featherbi/references/sources.md#onelake-files-and-delta-tables). (#378)

- **Private S3 connections.** Select named profiles, environment variables or external dotenv files for snapshot builds, preview and profiling. Read-only source sessions use temporary DuckDB secrets with separate scopes. See [Private connections](skill/featherbi/references/sources.md#private-connections-for-authoring). (#373)

- **Offline libraries with live data.** `--offline` embeds the required lake readers, not the live rows. If the lake is unreachable, snapshot tiles still work. (#365)

- **Live Delta.** Point `live: {delta: …}` at a table directory. The builder and page replay the log from the last classic checkpoint and skip removed files. Unsupported reader features are reported by name. (#364)

- **Live views.** Open DuckLake, Iceberg and Parquet URLs in the dashboard. Filters, Query and downloads use the live views; the header reports when data was read. Reload to read it again. (#363)

- **Live source checks.** The builder validates SQL against DuckLake, Iceberg and single-file Parquet URLs and ships their column contracts instead of embedding rows. (#362)

- **Lakehouse tables documented.** `references/sources.md` shows Delta (`delta_scan`), Iceberg (`iceberg_scan`) and DuckLake (`attach: "ducklake:…"`) as sources, read at their current version into the page's snapshot; a test checks that a Delta table after a commit that removes a file gives the current rows, not every file in its folder. (#359)

## 0.9.0 - 2026-12-15

### Dashboards

- **Page language.** `locale: de-*` now also makes the page's own words German (filter panel, header status, chart toolbar, Download, Query, tile states, status sentences, error messages); any other language keeps English words with that locale's formats. `labels:` overrides single texts by key; an unknown key or a changed `{slot}` stops the build. `<html lang>` follows. (#351, spec 0018 §5)
- **Shown SQL.** `show_sql: true` on the page or on a tile (the tile's wins) gives each tile a **SQL** entry by its title: the statement as it last ran, the filters expanded and the values written in as literals, with Copy; Escape closes it. A text tile lists each `values` query, a custom tile each query; a control tile has none. Off by default. (#350, spec 0018 §4)
- **Values in text.** A text tile's `values: {name: {sql, format}}` puts figures into its `markdown` as `{{value:<name>}}`: each query returns one `value` like a KPI and follows the filters and parameters; the figure is plain text (`…` before the first result, `–` for NULL or a failed query, with the tile's error). An unused entry, a missing one and a query of another shape stop the build naming the tile and the name. (#349, spec 0018 §3)
- **Control tiles.** `type: control` with `controls: [growth, region, date, …]` puts parameters, dimensions, ranges and the date range among the tiles, in the order given, next to the figures they change. The filter panel keeps them too; both places show the same state and either changes it. The tile runs no query and has no Download; on a narrow screen its inputs work without opening the filter disclosure. An unknown or repeated name and an empty list stop the build naming the tile. (#348, spec 0018 §2)
- **Parameters.** `params:` declares page inputs that are not filters: a `number` (default, min, max, step) or a `choice` (options). Tile SQL reads one with `{{param:<name>}}`, always as a bound value. The filter panel shows them under **Parameters** (a number input, with a slider when bounded; a select), refuses a value off its bounds or step grid with the reason, and a change re-runs only the tiles that name the parameter. A parameter that differs from its default is in the link as `p.<name>=…`; Reset restores the defaults. (#347, spec 0018 §1)
- **Clicks on dense line charts.** A `line` or `area` tile with `click:` picks the day nearest to a click on the line, also where ECharts drew no symbol for it on a dense axis; before, which days could be clicked depended on the font and the window width. A click away from the line still picks nothing. (#344)
- **320 px with doubled text.** A tile's title row wraps, so its toolbar (Download, zoom buttons) goes under a long title instead of widening the page; table columns get a wider minimum when the page loads with large text, so headers stay readable, and the rows scroll sideways inside the table. (#340)
- **`design: explorer`.** For looking up rows: the first table of each group is the main surface, full width and as tall as the window allows, with compact rows; KPIs above it, the other tiles below; filters on the left with their chips above the tiles; the Query pane opens on load beside the table on a desktop-width window unless `query` says otherwise. (#336, spec 0017)
- **`design: report`.** A page that reads like a document: every tile in one column in config order, text at reading size, charts and tables without cards, a run of KPIs as one line of figures, filters in one line under the header, stacked sections as chapters with a contents list. It prints without its controls and keeps the active filters as text. (#335, spec 0017)
- **Chart style in the theme.** `charts.option: {light, dark}` in a theme file sets ECharts theme parts per scheme (tooltip, axes, legend, series style such as line symbols), merged over the page's chart theme and under each preset and tile `option`. The `line`, `area` and `scatter` presets' marker sizes now come from the page's chart theme with the same values. (#333)
- **`serve --shell`.** The preview builds with a custom shell and rebuilds when the shell file changes, also outside the project folder; a shell that fails the contract check keeps the last good page. (#330)
- **Authoring.** The skill and the config reference say that `format: percent` takes a ratio and must not be combined with a value the SQL already multiplied by 100 (an agent test showed 8,730 % for 87.3).

### Shell contract

- **`shell: 7`.** Adds `page.params`, `actions.param(name, value)` and `params` in `view.filters`. A `shell: 6` file is rejected by the builder and the page, naming v7; to migrate, change the first line and show one control per `page.params` entry (`references/shell.md`, "Changes from v6"). `examples/shell-v6` is now `examples/shell-v7`. The `control` tile type and its `controls` entry (#348), and `showSql` on each tile entry with the optional handle member `sql(list)` (#350), are part of v7. `page.lang` and `page.labels` (#351) complete v7. (#347)

## 0.8.0 - 2026-12-12

### Dashboards

- **Open data (build).** A source marked `open: {sample, start, label, combine}` in `dashboard.yaml` becomes openable: the build reads the `sample` files (a path, a glob or a list, relative to the config) through the source's `read` once per file (`{{file}}`), stacks them with `UNION ALL BY NAME`, applies `combine` over `{{rows}}` and snapshots the result as before. The page carries that source's `read` and `combine` plus its **contract** (the prepared table's column names and types); an ordinary source's SQL still never reaches the page. `start: empty` embeds no rows for the source. Every rejection names the source and the key: a `read` without `{{file}}`, `open` with `attach`, a remote or mixed-type `sample`, an unknown key, a `start` other than `sample`/`empty`. (#320)
- **Open data (page).** A dashboard with an openable source shows **Open data** in the header (a menu by label when there are several). The viewer picks one or several files; the page reads them in the browser with the source's `read` and `combine` (nothing is uploaded), checks them against the source's contract and replaces the source's data: tiles, filter options and bounds, the default date range and the header line follow, selected filter values that no longer exist drop out, and the header says `Opened <file>`. A file that does not fit (a missing column, a text value in a DATE column, an unreadable file) leaves the page as it was and shows one alert naming the file and the column. With `start: empty` the tiles of that source say *Open data to see this tile.* until data is opened. Excel files work in `--offline` pages too. (#321)
- **Open data (docs).** `references/config.md` documents the `open` keys, `{{file}}`, `{{rows}}`, the contract and the limits; the skill asks once whether viewers should open new files for a recurring export; `examples/open-data` shows a weekly CSV and an Excel variant with hand-computed figures. (#322)

### Shell contract

- **`shell: 6`.** Adds `page.open`, `actions.openData(name, files)`, `view.data({dimensions, ranges, defaultDates, status, headerLine, message})` and `view.opening(name, busy)`. A shell that declares `shell: 5` is rejected by the builder and by the page; to migrate, add the Open data control and let `view.data` repaint the filter controls and the header status (`references/shell.md`, "Changes from v5"). `examples/shell-v5` is now `examples/shell-v6`. (#321)

## 0.7.0 - 2026-12-11

### Dashboards

- **Maximize Query.** The docked Query pane has a **Maximize** button that gives it the full width; Escape or **Restore** docks it again. While the dock is open, an open filter panel collapses to make room and comes back when Query closes, unless the viewer set it by hand. (#311)
- **Collapsible side panels.** On a desktop width the section rail and the filter panel collapse to a narrow strip and back; the strip of a collapsed filter panel shows how many filters apply. The tabs keep working from the keyboard while the rail is collapsed. `panels: {sections, filters}` with `open`, `closed` or `fixed` sets the start state or removes the button. (#310)
- **Header.** The page title is larger, the subtitle sits on its own line, and the data status shows as label–value pairs (*Data as of*, *Period*, *Source*) instead of one dotted line, in all four designs. `header: {title: medium | large | x-large, status: row | line | none}` adjusts it; `{title: medium, status: line}` gives the previous header. (#309)

### Fixes

- A pointer click on **Expand sections** works while a tab of the collapsed rail has keyboard focus. (#316)

### Migration

- **Shell contract v5.** Adds `page.status`, `page.header` and `page.panels`; nothing else changes. A v4 shell builds again once its first line says `shell: 5`. The shell example is now `examples/shell-v5`. (#309)

## 0.6.0 - 2026-12-11

### Themes

- **Flat cards and chart defaults in a theme.** A theme file can set `shadow: false` (no soft shadow on header, cards and KPIs) and `charts: {legend: {position, icon}, zoom}` as defaults for every chart; a tile's own `option.legend` and `zoom` still win. See `skill/featherbi/references/themes.md`.
- **Palette per scheme.** A theme file's `palette` may be `{light: [...], dark: [...]}`: each scheme gets its own chart series colours and charts switch with the toggle. A single list works as before. See `skill/featherbi/references/themes.md`.

## 0.5.0 - 2026-12-10

### Dashboards

- **Query placement.** Query opens in a non-modal side pane by default, with a full-width view and a Back button on narrow screens. Set `query: tab` for a dedicated view or `query: false` to remove Query. Switching views keeps the editor, result and Dashboard filters. Custom v4 shells still control their own presentation. (#294)
- **Keep as tile in a Dashboard tab.** The local `featherbi serve` preview saves a table or chart into the active Dashboard tab (or the last active one from the dedicated Query view). The same tab and filters are restored after reload. Invalid destinations and failed builds leave the YAML unchanged. Static files and shares cannot write back. (#299)
- **Authoring.** The skill asks about Query placement for a new dashboard when none was chosen. The [Query examples](examples/query-panel) show both placements and how to save from a disposable local preview. (#300)

### Fixes

- Make Query charts visible in built dashboards by restoring the bundled layout rules. (#285)
- Keep map clicks on a region working when its label appears under the pointer. (#293)
- Discard obsolete table pages after a filter reset or sort instead of inserting stale rows. (#298)

## 0.4.0 - 2026-12-09

First GitHub release of the standalone Python builder. The old npm package is retired.

### Install and build

- Install the `featherbi` command with uv from tag `v0.4.0` or from the release wheel. A Python 3.13 or newer installation is enough; Node, npm, and a standalone DuckDB executable are not needed. The wheel ships the CLI, templates, schema, themes, and browser assets and uses the DuckDB 2.0.1 Python binding.
- `featherbi serve` rebuilds and reloads a dashboard as its source files change, keeping the last good page if a build fails. `build --notify` hands a successful rebuild to the preview server.
- Default, `--offline`, and `--split` builds remain available, as does `--remote` for the documented stores. Upstream DuckDB-Wasm is the default browser engine; `engine: haybarn` remains available, including offline.

### Dashboards

- **Selection everywhere.** `select:` links supported mark clicks, legend entries, spans, rectangles, and lasso gestures to dashboard filters on ECharts presets, free ECharts, maps, and Vega-Lite. Legacy `click:` and `brush:` stay compatible. Up to 200 selected keys can be shared in the link; larger sets stay applied on the page with a notice. Chart actions support keyboard and touch, and `zoom: {sync: …}` shares compatible view windows without changing filters. See [the worked examples](examples/selection).
- **Query and Download.** The Query panel replaces Explore, with a CodeMirror SQL editor, result tables or ECharts, and **Keep as tile** in preview mode. Chart and table tiles export CSV, Parquet, and Excel. Table tiles now use Tabulator instead of AG Grid.
- **More tiles.** Free ECharts options and data bindings, Vega-Lite with linked selections, and embedded world, Europe, or Germany maps. Trusted custom tiles can bundle local JavaScript, styles, and declared images.
- **Layout and readability.** Four designs, tile sizes, and keyboard-operated tabs. The default `classic-bi` design has a side filter panel. Color contrast warnings and wrapped long filter chips help keep dense dashboards readable.

### Migration

- **Custom shells must use contract v4.** Older manifests are rejected. The Explore hooks have been replaced by Query hooks, and tile handles now provide a toolbar slot. The old `explore:` key is ignored; set `query: false` to omit the Query panel. See the [shell migration reference](skill/featherbi/references/shell.md).
- The old Node builder and npm installation are no longer supported. The optional [authoring skill](skill/featherbi) uses the same pinned Python CLI.

### Validation

- The selection examples were verified offline in Chromium and Firefox. The CI smoke keeps five browser-sensitive Firefox journeys and runs the full browser suite in Chromium. The intermittent Tabulator Reset/sort failure seen in CI was not fixed in this release.
