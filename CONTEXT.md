# featherBI vocabulary

| Term | Meaning |
|---|---|
| **Builder** | The featherBI tool that profiles sources and turns a dashboard config and its sources into a dashboard. |
| **Skill** | The optional instructions and playbooks that teach an agent to author a dashboard config and use the builder. |
| **Dashboard config** | The author’s `dashboard.yaml`, which declares the sources, filters and tiles. It can be written by a person or by an agent. |
| **Source** | A named DuckDB table expression that is read at build time (a file, table format, database or object store). |
| **Snapshot** | The Parquet data `build` writes from the sources and embeds in or ships with the HTML. The browser reads the snapshot, the opened data that replaces an openable source's table (ADR 0010), or a live source's lakehouse table (spec 0019). |
| **Live source** | A source marked `live` in `dashboard.yaml`: the page reads its DuckLake, Iceberg, Delta or Parquet table from an `https://` URL at view time; the build checks the tiles against it and embeds no rows (spec 0019). |
| **Snapshot table** | One table of the snapshot, named after its source. Tile SQL may reference only snapshot tables. |
| **Source SQL** | The DuckDB expression or query that reads a source. It runs at build time and is not shipped, except for an openable source, whose `read` and `combine` the page runs over opened files (ADR 0010). |
| **Openable source** | A local file source marked `open`, whose prepared rows a viewer can replace in the page with their own files (spec 0015). |
| **Opened data** | The rows a viewer's files produced for an openable source; they replace its snapshot table until the page is reloaded. |
| **Source contract** | The column names and types of an openable source's prepared table, fixed by the build; opened data must match it. |
| **Tile SQL** | The SQL of a tile. It runs in the browser over snapshot tables, with `{{filters:<table>}}` placeholders, and must meet its tile type's result contract. |
| **Tile** | One element of the dashboard. Built-in tiles are configured; a custom tile supplies its own trusted rendering code (spec 0009). |
| **Custom tile** | A tile declared with `type: custom`, a local ES-module `entry` and named `queries`. Its module receives typed `{columns, rows}` results and active filters, renders into a shell-provided host, and interacts through validated filter actions. It is trusted browser code, not sandboxed (spec 0009). |
| **Preset** | A reviewed ECharts option template shipped with the builder (for example `donut`, `heatmap`), selected by name in a tile. |
| **Dimension (dim)** | A column that filters can select or cross-filter on. Every filterable column must be declared. Its filter state is a set of values: an empty set means All, several values combine with OR (`IN`), and different dimensions combine with AND (spec 0007). |
| **Parameter** | A named page input that is not a filter (spec 0018 §1): `params:` declares it as a `number` (with `default`, `min`, `max`, `step`) or a `choice` (with `options`), and tile SQL reads it with `{{param:<name>}}`, always as a bound value. It is in the link as `p.<name>` when it differs from its default, has no chip, and a change re-runs only the tiles that name it. |
| **Value (in text)** | A figure inside a text tile's sentences (spec 0018 §3): `values: {name: {sql, format}}` and `{{value:<name>}}` in `markdown`; the query returns one `value` column like a KPI, and the figure is put in as text. |
| **Shown SQL** | `show_sql:` on the page or a tile: a SQL entry by the tile's title showing the statement it last ran, with each bound value written in as a literal for reading (spec 0018 §4). Off by default. |
| **Page language** | The language of the page's own words (spec 0018 §5), from `locale`'s language subtag: `de` or `en` (any other). `labels:` overrides single texts by key. Author text is never translated. |
| **Control tile** | A tile of `type: control` that shows some of the page's inputs (parameters, dimensions, ranges, `date`) among the tiles (spec 0018 §2). It runs no query; the filter panel keeps the same inputs, and both are painted from one state. |
| **Range filter** | A named numeric filter declared under `ranges` (`name: { col, cols? }`). Its state is `{min, max}`, each a number (an integer beyond 2^53 as its exact digits) or open; a set endpoint is inclusive, both open means no filter. It combines with dimensions and the date range by AND and is written `<name>=<min>..<max>` in the URL hash (spec 0008 §1, §5). |
| **Cross-filter** | A filter set by clicking an element of a tile: a plain click replaces the dimension's set with the clicked value, Ctrl/Cmd+click toggles it in the set. It applies to all tiles, except where a tile `exclude`s that dimension. |
| **Selection** | What a viewer draws or clicks on a chart (a click, a legend entry, a span, a rectangle, a lasso) and what becomes page filter state: a set, a range, or both per axis. It is read from the tile's rows, never from pixels, and the selecting tile marks it instead of being filtered by it. `select:` is the documented key (spec 0013). |
| **Selection target** | What a gesture sets, named per role in `select`: a dimension (a set), a range filter or `date` (a range). The build checks each against the tile's result columns. |
| **Key set** | The set of a dimension's values picked by a lasso or a map selection (`lasso: <dim>`, a map's `name`). A set of up to 200 values is in the URL hash; larger ones stay applied on the page and are "not in the link" (spec 0013 §4). |
| **Brush** | The legacy key for a drag on a `line`, `area` or `scatter` tile (it builds silently as `select`; spec 0013). A selection made by dragging over a tile that sets `brush`: a span along x, on a scatter also a rectangle. Releasing the drag sets the tile's target: the date range (`date`), a range filter, or a dimension's set. The brushing tile is not filtered by its own target and marks the selection instead (spec 0008 §2). |
| **Zoom** | A chart view window on every chart with a date or number axis, on by default and disabled by `zoom: false`. It is never a filter. `zoom: {sync: <group>}` pulls charts of one group and axis kind along, and a window is kept in the URL hash as `zoom=<group or tile id>:<start>..<end>`, one primary axis per chart (x else y); a map's roam and the other axis stay local. Reset zoom and page Reset restore the full view (spec 0008 §3, spec 0013 §6). |
| **Engine adapter** | The small layer that hides which browser DuckDB build runs (upstream duckdb-wasm by default, Haybarn-Wasm as an alternative). |
| **Remote snapshot** | Snapshot tables uploaded to an S3-compatible bucket by `build --remote` and reached from the HTML through presigned GET URLs that expire (spec 0002). |
| **Theme** | The look of a dashboard: a built-in name or a theme file, selected with `theme:` in the dashboard config and embedded in the HTML (spec 0003). |
| **Theme file** | The author's YAML with colours for light and dark, chart palette, corner radius, font and logo. Built-in themes are theme files shipped with the builder. |
| **Header line** | The line under the page title: `Data as of <last date> · Period <first date> – <last date>`, plus `· Source <label>` when the config sets `source_label`. The dates are the snapshot's, fixed at build time (spec 0005 §4). |
| **Section** | A titled group of tiles in the dashboard config (`sections`, in place of `tiles`). Filters apply across all sections (spec 0005 §5). |
| **Layout** | How sections are shown: `stack` (all, one under the other, the default) or `tabs` (one tab per section; a closed tab does not query). |
| **Design** | The layout of a page, one of those built into featherBI and selected with `design:` in the dashboard config; `classic-bi` is the default. Four are dashboards (spec 0006); `report` is a document: one reading column in config order that prints cleanly; `explorer` puts a table first, for looking up rows, with Query open beside it (spec 0017). A theme still owns colours, font and logo (ADR 0004). |
| **Tile size** | A tile's priority, `size: small`, `medium`, `large` or `wide`; each design maps it to its grid. A KPI is `small` and every other tile `medium` by default. |
| **Shell** | The browser module that renders the page chrome through a versioned shell contract. The builder requires `shell: 7` for every dashboard (`references/shell.md` has the contract and its history). The default ships with the builder; `build --shell <file>` swaps it (spec 0005 §6, ADR 0003, spec 0012). |
| **Status region** | The page's single `role="status"` live region, which announces settled filter rounds (spec 0011 §3). |
| **Query panel** | The page's SQL panel over the snapshot tables: a CodeMirror editor with completion, a result as a table or a chart, and **Keep as tile**. It replaces the former Explore panel and opens from the header of every dashboard unless `query: false` (spec 0012). |
| **Query placement** | Where the standard shell presents the Query panel: docked beside the dashboard or in a dedicated Query tab (spec 0014). |
| **Dashboard tab** | The visible tab for a dashboard section in a `tabs` layout. The dedicated Query tab is not a dashboard section or a destination for saved tiles (spec 0014). |
| **Keep as tile** | Save the query panel's last successful run as a new tile in a preview: in the flat dashboard or the active dashboard tab (specs 0012 and 0014). |
| **Free ECharts tile** | An `echarts` tile with an ECharts `option` and a `bind` from SQL columns instead of a preset; for every chart ECharts can draw (spec 0012). |
| **Map geometry** | A GeoJSON file from Natural Earth that the build embeds under a `map:` name when a tile names it: `world`, `europe`, `germany` (spec 0012). |
| **Brainstorming mode** | The skill flow for "make me a dashboard from this data": profile, domain guess, one interview round, three proposals, build the picked one (spec 0004). Skipped when the request is specific. |
| **Pair Mode** | A planned local workflow in which an author and agent iteratively edit dashboard sources while viewing a refreshing preview (spec 0009). |
| **Local undo** | In Pair Mode, recovery of earlier session edits via separate copies, without automatically overwriting the current source files (spec 0009). |
| **Domain playbook** | A per-domain reference in the skill (`references/domains/<domain>.md`) with detection signals, interview questions, figures, tile ideas and traps, read in brainstorming mode. |
