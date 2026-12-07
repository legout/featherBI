# Config reference: `dashboard.yaml`

One YAML mapping. The build checks it against the JSON schema shipped in the CLI (`featherbi/schema/dashboard.schema.json`) and runs every tile SQL before it writes anything.

```yaml
title: Sales overview          # required
name: sales-overview           # optional; kebab-case file name, default: the title
engine: duckdb-wasm           # optional: duckdb-wasm (default) or haybarn
sources:
  sales:   { read: "read_parquet('data/sales.parquet')" }
  targets: { read: "read_xlsx('data/targets.xlsx')" }
dims:
  region:  { col: region }
  channel: { col: channel }
date: { col: order_date, default: last_12_months }
tiles:
  - { type: kpi, title: Revenue, format: currency,
      sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

## Keys

| Key | Meaning |
|---|---|
| `title` | Required. Page title. |
| `name` | Output file name; letters and digits, kebab-cased. Defaults to `title`. |
| `engine` | `duckdb-wasm` (default; upstream, DuckDB 2.0.1) or `haybarn` (Haybarn-Wasm 2.0.1-rc3). Both work with `--offline`. |
| `sources` | Required. Name → one of `read` (a DuckDB table expression) or `attach` + `table`/`sql`. The name must be a plain identifier (`[A-Za-z_][A-Za-z0-9_]*`) and becomes the table name in tile SQL. Remote sources: `sources.md`. |
| `dims` | Filterable dimensions: `name: { col, cols? }`. `cols` overrides the column per table (`cols: { targets: region_code }`). A table without the column is not filtered by that dimension. `date` and `tab` are reserved (the URL hash uses them); do not name a dimension `date` or `tab`. |
| `date` | `{ col, cols?, default }`. `default`: `last_12_months` (the 12 months ending at the latest date in the data), `all`, or `{ from: 2025-01-01, to: 2025-03-31 }`. A table without a date column is not date-filtered. With `date` the header shows a line under the title: `Data as of <last date> · Period <first date> – <last date>`, the first and last date of all dated tables in the snapshot (an open-ended `infinity` date is left out), fixed at build time and written in `locale`. |
| `ranges` | Optional. Named numeric range filters: `name: { col, cols? }`, shaped like `dims` (`ranges: { temperature: { col: temp_c } }`; `cols` gives the column per table and may stand alone). The page shows a minimum and a maximum number input per range, with the snapshot's smallest and largest value as their bounds. The column must be a scalar number type (an integer type, `FLOAT`, `DOUBLE` or `DECIMAL`; not a list of numbers) in every source that has it and be in at least one; a range may not share its name with a dimension, nor be named `date` or `tab`. Each of these stops the build with an error naming the range. |
| `design` | Optional. The page layout: `classic-bi` (default: header, a section rail on the left when the config has `sections`, the tiles in the middle, the filters in a panel on the right; on a narrow screen the panel is a `Filters` disclosure above the tiles), `market-desk` (a warm market page in a serif face: filters in a rail on the left, the active filters and the data status in a context rail on the right (on a screen too narrow for both rails and two columns of tiles, in a row under the header), tiles as ink-ruled blocks, compact tables), `timetable-board` (a top bar with the header and the filters in one row, the section rail on the left, KPIs as rows with the figure on the right, one red accent) or `visible-grid` (the 12-column grid drawn as hairlines: filters in a column on the left, large KPI cells, tiles flush in their grid spans, the title on one filled plane). On a narrow screen every design stacks the tiles in config order under a `Filters` disclosure. Any other name stops the build. Each design brings its own colours, corners and font; a `theme` replaces them and keeps the layout. `--shell <file>` wins over `design`. |
| `theme` | Optional. The look: a built-in theme (`default`, `corporate`, `minimal`, `high-contrast`) or a theme file relative to the config file, e.g. `./brand/theme.yaml`. See `themes.md`. |
| `locale` | Optional. A BCP 47 tag such as `de-DE`: every number and date the page formats uses it (KPI values and Δ %, chart tooltips and value-axis labels, pivot cells, table cells, the table date column, the header line). Default `en-US`. The build rejects a tag its `Intl` does not support. It changes formats only, not the page's own labels. |
| `subtitle` | Optional. One line of plain text under the title, at most 200 characters. |
| `source_label` | Optional. Plain text, at most 200 characters, shown in the header line as `Source <label>`. Without it the page names no source; source SQL, paths, hosts and bucket names never reach the page. |
| `query` | Optional. `false` removes the **Query** panel from the page (and from an `--offline` file). Otherwise the page has a SQL panel over the snapshot tables: a CodeMirror editor with completion, `Ctrl+Enter` to run, the result as a table or a chart, and a Download menu. A statement with `{{filters:<table>}}` runs under the page's filters. **Keep as tile** (only on a page opened through `featherbi serve`) appends the last successful run to the YAML as a `table` tile, or as a free `echarts` tile when the chart is shown, titled `Query 1`, `Query 2`; the file keeps its comments and indentation, and a result that does not build changes nothing. |
| `tiles` | The tiles, at least one; a config has either `tiles` or `sections`. Optional `id` (letters, digits, `_`, `-`) names the tile in error messages. |
| `sections` | In place of `tiles`: a list of `{ title, tiles }`. `title` is required and unique; every section has at least one tile; tile ids are unique across all sections. Filters, chips, Reset, clicks and the URL hash work across all sections. Errors name the section and the tile: `section "<title>", tile "<id or number>": …`. |
| `layout` | Only with `sections`. `stack` (default): each section is a titled group in config order, its KPIs in their own row at its top; the section rail jumps to a section. `tabs`: one tab per section in the section rail, the first open on load. Tiles in a closed tab do not query; opening a tab queries them for the current filters. The open tab is in the URL hash as `tab=<n>` (1-based) when it is not the first. |

## Filters in tile SQL

`{{filters:<table>}}` expands to the active filters that apply to that table (`TRUE` when none). With an alias: `{{filters:sales AS s}}`. A join uses one placeholder per table. `exclude: [dim]` on a tile drops that dimension from its placeholders, so a tile does not filter itself. Each dimension holds a **set** of values (none selected means All): one value expands to `col = $1`, several to `col IN ($1, $2, …)`, always as bound parameters. The viewer picks values in the dimension's filter control (a checkbox list) or by clicking a chart: a plain click replaces the set with the clicked value (and clears it when that value is the only selection), Ctrl+click or Cmd+click adds or removes the clicked value. The URL hash carries one `<dim>=<value>` part per selected value (`#region=EU&region=US`). There is no per-dimension switch back to a single value.

A **range filter** (`ranges`) holds a minimum and a maximum, each a number or empty. A set endpoint is inclusive; both empty means no filter. Both set expands to `col BETWEEN $1 AND $2`, a minimum alone to `col >= $1`, a maximum alone to `col <= $1`, always as bound parameters, and it combines with the dimensions and the date range by `AND`. A table without the column is not filtered by that range, and `exclude: [<range name>]` drops it from a tile, as for a dimension. The URL hash carries `<range>=<min>..<max>` with an open endpoint left empty (`#temperature=10..20`, `#temperature=10..`, `#temperature=..20`); a part with an undeclared name, no endpoint, a value that is not a finite number, or a minimum above the maximum is ignored. An integer column keeps every digit, also beyond 2^53 (a `BIGINT` counter): bounds, inputs, chip, link and SQL use the exact value. In the inputs, an edit that is not a number, lies outside the snapshot's bounds or puts the minimum above the maximum is explained and changes nothing; a link may carry a value outside the bounds. Range filters are for number columns only: filter text with a dimension and dates with `date`.

**Brush.** `brush: <target>` on a `line`, `area` or `scatter` tile lets the viewer set a filter by dragging over the chart: `date` (the date range), a range filter, a dimension (its set), or on a scatter `[<x target>, <y target>]`. The tile's placeholders leave out its own brush targets, also the date range for `brush: date`, so it keeps the full context and marks the selection; `brush` and `click` cannot be on the same tile. Details and the build's rejections: `presets.md`.

## Tiles

| `type` | Keys | SQL result |
|---|---|---|
| `kpi` | `sql`, `compare`, `spark`, `format`, `note` (plain text under the value, at most 200 characters) | see `presets.md` |
| `echarts` | `preset`, `sql`, `click`, `brush`, `exclude`, `format`, `option` | the preset's columns, see `presets.md` |
| `echarts` (free) | `option` with `series`, `bind`, `sql`, `click`, `exclude` — no `preset` | the columns `bind` names; see below |
| `pivot` | `sql`, `click`, `format` | rows `r, c, v`; optional booleans `r_total, c_total` mark total rows/columns |
| `table` | `source`, `columns` | none: the renderer pages the source table; every column must exist in it |
| `table` | `sql`, `click`, `exclude` | any: the columns are the result's columns, in SQL order |
| `vega` | `spec`, `sql`, `click`, `exclude`, `size` | any: the rows become the spec's `data.values` |
| `text` | `markdown` | none |
| `custom` | `entry`, `queries`, optional `styles`, `assets`, `exclude` | one named `{columns, rows}` result per query; see below |

### The Vega-Lite tile

A `vega` tile draws any [Vega-Lite](https://vega.github.io/vega-lite/) chart over the tile's rows: the page puts the query's
result in as `data.values`, so the spec names no `data` of its own (the build refuses it, naming the tile). The build checks
nothing else in the spec — a spec Vega-Lite rejects names the wrong field in the tile's error in the browser console. The
spec fills the tile's host unless it sets its own `width` or `height`; the page's theme colours are the spec's `config`
unless the spec sets its own. `click: [<dim>]` filters the dashboard by the clicked mark's row: the value comes from the
row's column of the dimension's name, and a plain click replaces the selection, Ctrl/Cmd-click toggles, as on a chart tile.
Vega, Vega-Lite and vega-embed are loaded only when a dashboard has a `vega` tile, from the CDN or inlined by `--offline`
(about 840 KB); the tile also has the Download menu. There are no presets, and `brush` and `zoom` do not apply.

```yaml
- type: vega
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  click: [channel]
  spec:
    mark: {type: bar, tooltip: true}
    encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}
```

### Custom tiles

A custom tile is a separately authored, **trusted** browser ES module. It is not sandboxed: it can access the dashboard's data and browser APIs, including the network. Authors and recipients must trust the module and everything bundled into it. A successful build or an offline test of one journey is not a safety review or proof that every code path is network-free.

```yaml
- type: custom
  title: Sales by region
  entry: ./tiles/map.mjs
  styles: [./tiles/map.css]      # optional, applied in this order after the app CSS
  assets: { logo: ./img/logo.svg } # optional; api.asset("logo") returns it
  queries:
    byRegion: >-
      SELECT region, SUM(revenue) AS total FROM sales
      WHERE {{filters:sales}} GROUP BY 1
    overall: "SELECT SUM(revenue) AS total FROM sales"
  exclude: [region] # optional; applies to every named query
```

`entry` is relative to the config. Query names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`. Each query follows the same placeholders, `exclude` and validation as built-in tile SQL. The build records column names and DuckDB types, and rejects duplicate column names and a UNION data type at any nesting depth before output. (The SQL `UNION` set operation is not rejected.)

**Local inputs.** Every input is embedded in the page in every output mode (default, `--offline`, `--split` in `index.html`, `--remote`); data snapshots stay where the mode puts them. Each path — `entry`, every style and asset, every import and CSS `url()` — must be an existing regular file that, after resolving symlinks, lies inside the config's directory tree. The build checks all of them before reading sources, uploading or writing, and on failure names the tile and the input and leaves an existing output unchanged.

- **Imports**: only static, top-level, relative ones, resolved against the importing file: `import "./x.mjs"`, `import a from …`, `import {a as b, c} from …`, `import * as ns from …`, `export {a} from …`, `export * from …`, `export * as ns from …`. The specifier is a plain quoted literal starting `./` or `../` and ending `.js` or `.mjs`. Rejected: bare names (`d3`), remote, `//host`, absolute, `data:` and `blob:` specifiers, `import()`, `import.meta`, import attributes, JSON/CSS/WASM imports, escapes in a specifier, a default binding combined with named or namespace bindings, source-phase and deferred imports, nested declarations, JSX, import cycles, and any file the parser cannot parse cleanly (with its byte range). Nothing remote is fetched: bundle a library into a local module first. A module imported twice runs once. Module bodies are not restricted, and a clean build does not prove the module loads in a browser.
- **Styles**: global to the page, so prefix selectors. A relative `url(…)` image is embedded; `url(data:…)` and `url(#…)` pass through; `@import`, remote URLs and non-image files (fonts) fail the build.
- **Assets**: names match `^[a-z][a-z0-9_-]{0,63}$`; images only (`png jpg jpeg gif webp avif svg`). `api.asset(name)` returns the embedded `data:` URL.

The module declares contract version 1 and mounts synchronously. `update` is required; the other callbacks are optional:

```js
export const manifest = { customTile: 1 };
export function mount(host, api) {
  return {
    update({ results, filters, theme, signal }) {
      const { columns, rows } = results.byRegion;
      // rows are plain objects; columns is [{name, type}], also when rows is [].
      host.textContent = rows.map(row => `${row.region}: ${row.total}`).join("; ");
      // A button's click can call api.dim("region", [rows[0].region]).
    },
    resize({ width, height }) {},
    themeChanged({ dark }) {},
    destroy() {},
  };
}
```

`api` contains `id`, `asset(name)`, `dim`, `toggle`, `date`, `range` and `reportError`. The filter actions have the shell contract's validation and semantics: `dim` replaces a set (`[]` is All), `toggle` changes one value, `date` takes a valid day or null, and `range` takes inclusive finite-number/exact-digit-string/null endpoints. Invalid actions change nothing. Values passed back from a result identify the original option by value; zoned timestamps identify the same instant even when the viewer's printed offset differs. After `destroy`, actions are ignored. `asset(name)` returns only a declared embedded asset; an unknown name is a tile-attributed error and fetches nothing. Use `reportError(error)` to attribute a later asynchronous handler's failure.

`filters` is a detached `{dims, from, to, ranges}` snapshot of active filters only, not option lists, bounds or defaults. A query without a filter placeholder can fetch option-like values itself. Mutating the snapshot does not change dashboard state. `theme` is `{dark}`; theme and resize callbacks never start another query.

Every filter change is a new generation. All named queries must succeed before one `update` delivers their results together. Starting a newer generation or removing/hiding the tile aborts the previous `signal`; asynchronous tile work must check it before painting. The renderer does not await an older `update` before a newer generation. A current lifecycle exception or rejected promise is shown as an error naming the tile; a stale one neither sets nor clears an error. A later successful generation clears the error. Other tiles continue where possible. `destroy` runs at most once when the tile is removed, its tab hides or the page tears down.

Results preserve row cardinality and SQL column order; no nested value is flattened or silently truncated. Delivered forms are:

| SQL value | JavaScript value |
|---|---|
| NULL, BOOLEAN, text | `null`, boolean, string |
| signed BIGINT and narrower | Number inside ±(2^53−1); exact digit strings outside, including ±2^53 |
| UBIGINT, HUGEINT, DECIMAL | exact digit/fixed-scale strings, including small UBIGINT values |
| DATE, TIME, TIMESTAMP | DuckDB text; timestamp fractions retain precision with trailing zeros dropped |
| TIMESTAMP WITH TIME ZONE | the same instant formatted in the viewer machine's zone and offset, never forced to UTC or the builder's zone |
| DOUBLE, REAL | Number, including NaN and infinities |
| LIST, ARRAY | Array in SQL order, recursively converted; NULL, empty and `[NULL]` stay distinct |
| STRUCT | plain object with own fields in declaration order |
| MAP | ordered `[key, value]` pairs, recursively converted without stringifying keys |
| BLOB | RFC 4648 base64 with padding, including nested BLOBs |

A `constructor` column or struct field is an own property: read it with bracket access or `Object.hasOwn`. `unnest` changes row count only when the author's SQL asks for it. Explicit SQL casts, `base64`, `to_json`, list indexing and `struct_extract` remain available; UNION-typed source data must be unpacked explicitly.

Every tile may set `size`: `small`, `medium`, `large` or `wide`. Without it a KPI is `small` and every other tile `medium`. Size says how important a tile is; the design maps it to its grid, and `large` and `wide` take more room than `medium` on a desktop screen (in every built-in design: `small` a quarter or half of the row, `medium` half, `wide` the full row, `large` the full row and a taller chart or table). On a narrow screen tiles stack in config order. Another value stops the build and names the tile.

**A free ECharts tile** (no `preset`) takes an ECharts `option` without data keys (`data`, `dataset`, `encode`, `source`, `links`, `nodes`) and a `bind` from a role to a result column: `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon`. The bound columns become each series' data (a `pie` reads `name` and `value`); a cartesian series without axes gets a category axis for text or dates and a value axis otherwise. `click: [<dim>]` filters by the clicked bar's `x` (a pie slice's `name`). A `bind` column the query does not return stops the build naming tile and column. Use a preset when one fits; this tile is for the rest. **Maps:** a `map` series names `map: world`, `europe` or `germany` (Natural Earth geometries the page embeds only when a tile names one; any other name stops the build and lists the three). Bind `name` to the region's name, in the geometry's own spelling (`Bayern`, `Czechia`, `United States of America`; the list is `featherbi/assets/maps/README.md`) and `value` to the number.

```yaml
- type: echarts
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  option: {series: [{type: bar}]}
  bind: {x: channel, y: revenue}
```

`format` (on `kpi`, `echarts`, `pivot`) is `number` (default, at most 2 fraction digits), `currency` (US dollars), `percent` (the value is a ratio: 0.25 → 25 %), or a mapping with any of these keys:

| Key | Meaning |
|---|---|
| `style` | `number` (default), `currency` or `percent`. |
| `decimals` | 0–6: exactly that many fraction digits. |
| `currency` | A three-letter ISO 4217 code for `style: currency`, e.g. `EUR`. Default `USD`. |
| `unit` | Text appended after a non-breaking space: `{ decimals: 2, unit: m³/t }` → `88.66 m³/t`. |

```yaml
locale: de-DE
tiles:
  - { type: kpi, title: Revenue, format: { style: currency, currency: EUR },   # 2.260,50 €
      sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

Table cells take no `format`: a number is written in the locale, a `DECIMAL(p,s)` column with exactly `s` fraction digits (`1,410.50`), any other number with at most 2. The date column is ISO (`2025-01-05`) without `locale` and the locale's numeric short date with it (`05.01.2025`).

A `table` takes exactly one of `source` and `sql`. With `sql` it shows a tile-SQL result (anomalies, top or bottom rows, data-quality findings) in the order the SQL returns it; `columns` is not allowed. The result is capped at 1 000 rows: a longer one shows the first 1 000 and the title says `first 1 000 rows`, so put `ORDER BY` in the SQL. Header clicks sort the loaded rows only. `click: <dim>` makes a row set that dimension to its value in the **first** column.

```yaml
- type: table
  title: Revenue by region
  click: region
  sql: SELECT region, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
```

Pivot totals come from SQL, for example:

```yaml
- type: pivot
  title: Region × month
  click: region
  sql: >-
    SELECT COALESCE(region, 'Total') AS r,
           COALESCE(strftime(order_date, '%Y-%m'), 'Total') AS c,
           SUM(revenue) AS v,
           GROUPING(region) = 1 AS r_total,
           GROUPING(strftime(order_date, '%Y-%m')) = 1 AS c_total
    FROM sales WHERE {{filters:sales}}
    GROUP BY GROUPING SETS ((region, strftime(order_date, '%Y-%m')), (region), (strftime(order_date, '%Y-%m')), ())
    ORDER BY r_total, r, c_total, c
```

Without the marker columns no totals are shown. A `click` on a pivot sets that dimension to the row's `r`; total rows and columns are not clickable. A complete working example: `fixtures/hand/dashboard.yaml` and `pivot-table.yaml` in the repository.

## Build command

```sh
featherbi build dashboard.yaml [--out <path>] [--offline | --split]
featherbi profile <file or table expression>…
```

| Mode | Writes | Opens |
|---|---|---|
| default | `dist/<name>.html` next to the config: snapshot and CSS inlined, JS from a pinned CDN | double-click, or any web server; needs network for the CDN |
| `--offline` | one HTML file with everything inlined (engine, libraries); the size is printed | double-click, no network |
| `--split` | a folder `dist/<name>/` with `index.html` and one `<source>.parquet` per source | **only through a web server**, e.g. `python3 -m http.server` inside the folder; not `file://` |

- `--out <path>` sets the file (default and `--offline`) or the folder (`--split`). Relative `--out` resolves from your cwd; the default output and source paths resolve from the config file's folder.
- `--offline` and `--split` cannot be combined.
- `--remote s3://<bucket>/<prefix> [--expires <n>h|<n>d]` stores the data in a bucket (unqualified): `remote.md`.
- `--shell <file>` renders the page chrome with another shell module instead of the default (any mode) and wins over `design`: `shell.md`. Not needed for colours, fonts or a logo (`theme:`).
- A `--split` folder must be new, empty, or hold only an earlier featherBI split build. Otherwise the build stops before writing anything and names the foreign files.
- When the embedded Parquet exceeds 25 MB the build warns. Build with `--split`, or aggregate in the source SQL.
