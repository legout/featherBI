# Dashboard config

`dashboard.yaml` is one YAML mapping. The build validates it against a JSON schema shipped with the CLI and runs every tile's SQL before it writes anything.

This page lists the keys and their meaning. See [Themes](themes.md) for page styling and [Chart presets](presets.md) for every chart result contract and interaction.

```yaml
title: Sales overview
sources:
  sales: { read: "read_parquet('data/sales.parquet')" }
dims:
  region: { col: region }
date: { col: order_date, default: last_12_months }
tiles:
  - { type: kpi, title: Revenue, format: currency,
      sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

## Top-level keys

| Key | Meaning |
|---|---|
| `title` | Required. The page title. |
| `name` | Output file name; defaults to the title, kebab-cased. |
| `engine` | `duckdb-wasm` (default) or `haybarn`. |
| `sources` | Required. Name → one source (below). The name becomes the table name in tile SQL. |
| `connections` | Local connection names for snapshot reads of private storage. See [connections](connections.md). |
| `dims` | Filterable columns: `name: { col, cols? }`. Selection is a set; several values combine with OR, different dimensions with AND. |
| `ranges` | Numeric range filters, shaped like `dims`. |
| `date` | `{ col, cols?, default }`; `default` is `last_12_months`, `all` or `{ from, to }`. |
| `params` | Page inputs that are not filters: `number` or `choice`. Tile SQL reads them with `{{param:<name>}}`, always as bound values. |
| `tiles` or `sections` | One of them is required. `sections` is a list of `{ title, tiles }`. |
| `layout` | With `sections`: `stack` (default) or `tabs`. |
| `design` | Page layout; `classic-bi` by default. Others include `report` and `explorer`. |
| `theme` | A built-in theme (`default`, `corporate`, `minimal`, `high-contrast`) or a theme file. See [Themes](themes.md). |
| `locale` | A BCP 47 tag such as `de-DE`: formats numbers and dates and picks German or English page text. |
| `labels` | Override single page texts by key. |
| `subtitle`, `source_label`, `header`, `panels` | Header text and chrome. |
| `query` | Placement of the Query panel (`dock`, `tab`, `false`). |
| `show_sql` | `true` shows each tile's last statement. Default off. |

## Sources

A source has exactly one form:

| Form | Use |
|---|---|
| `read: "<DuckDB table expression>"` | A file, table format or object-store path. Paths are relative to the config. |
| `attach: "<…>"` plus `table` or `sql` | A database, opened read-only (`postgres:`, `sqlite:`, `ducklake:`). |
| `connection` plus `file` or `table` | A OneLake item through a [connection](connections.md). |
| `live: { parquet \| iceberg \| delta \| ducklake: <https URL> }` | Read in the browser at view time. See [Read live data](../how-to/live-data.md). |
| `open: { sample: … }` with `read` | A local file source the viewer may replace with their own files. Its `read` SQL ships in the page. |

Source names are plain identifiers: letters, digits and `_`. Keys that look like credentials are rejected.

## Filter placeholders

`{{filters:<table>}}` expands to the active filters for that table, or `TRUE` when none. Use an alias with `{{filters:sales AS s}}`. In a join use one placeholder per table. `exclude: [dim]` on a tile drops a dimension, so a tile does not filter itself. Values are always bound parameters.

## Tile types

| `type` | Shows | SQL result |
|---|---|---|
| `kpi` | One figure, with optional `compare` and `spark`. | One column named `value`. |
| `echarts` | A chart from a named `preset`, or a free ECharts `option` with `bind`. | The preset's columns. |
| `pivot` | A cross-table that sorts by its headers, with optional `heatmap`. | Rows `r, c, v`, optional `r_total`, `c_total`. |
| `table` | `source` plus `columns`, or `sql`: a paged, sortable, searchable table. | Any; every row is paged, with no cap. |
| `vega` | A Vega-Lite `spec` over the rows. | Any. |
| `text` | Markdown, with `{{value:<name>}}` figures. | None. |
| `control` | Page inputs among the tiles. | None. |
| `custom` | A local ES module you trust; not sandboxed. | One result per named query. |

Every tile may set `size`: `small`, `medium`, `large` or `wide`. `format` is `number`, `currency`, `percent` or a mapping with `style`, `decimals`, `currency` and `unit`.

Interaction keys: `click`, `select` (click, drag, rectangle or lasso sets a filter), `zoom` and `exclude`.

## Tables

A `table` tile takes `source` plus `columns`, or `sql`. The viewer's browser pages, sorts, searches and filters the rows in DuckDB, so there is no row cap. A header click sorts; Shift+click adds a second sort column.

| Key | Meaning |
|---|---|
| `page_size` | Rows per page, `1` to `200`. Default `25`, and `50` in `design: explorer`. |
| `search`, `filters` | `false` hides the search field or the **+ Filter** button. Both narrow this table and its Download only. |
| `summaries` | `charts` (or `true`), `stats` or `false`: a type badge, figures and a small chart under each header. Default `charts` in `explorer`, else `false`. The viewer can switch them with **Summaries**. |
| `fields` | Per column: `label`, `format`, `align` (`left`, `center`, `right`), `bar`, `heatmap`, `wrap`, `freeze` (`left`, `right`), `hidden`, `link`. |
| `footer` | Per column one of `sum`, `avg`, `min`, `max`, `count`, over every row under the filters. |
| `selection` | `none` (default), `single` or `multi`: a checkbox per row. With `click: <dim>` the checked rows set that dimension. |
| `click` | A dimension that a row click sets. |

```yaml
- type: table
  title: Orders
  source: sales
  columns: [order_date, region, revenue]
  page_size: 10
  fields:
    revenue: { label: Revenue, format: currency, bar: true }
  footer: { revenue: sum }
```

A filter pill on a column that is a declared dimension, range or the date offers **Apply to dashboard**, which turns it into that page filter. **Inspect row** opens one row with its full values. The build rejects a `fields` or `footer` column the table does not have, `bar` together with `heatmap`, and `bar`, `heatmap`, `sum` or `avg` on a column that is not numeric.

## Pivots

A `pivot` reads rows `r, c, v`; boolean columns `r_total` and `c_total` mark totals, which the SQL computes. A header click sorts the rows by that column, ascending, then descending, then back to the SQL's order; the corner header sorts by row label. Total rows stay last and total columns stay at the right. `heatmap: true` tints every cell that is not a total by its value. The tile has the same Download menu as the others.

## Query panel

The Query panel runs one SQL statement over the page's tables and shows the result as a table or a chart. The result table is the same table as a `table` tile, with summaries on. Its **Schema** list names every table with its columns and DuckDB types: a click on a name inserts it into the statement as a quoted identifier, and **Preview** runs the table's first 100 rows. `query: tab` gives the panel its own view; `query: false` removes it.

## Where to look next

- Presets and which gestures each supports: [Chart presets](presets.md).
- Built-in and custom page styling: [Themes](themes.md).
- Build errors: [`troubleshooting.md`](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/troubleshooting.md).
- Worked dashboards: the [`examples/`](https://github.com/legout/featherBI/tree/main/examples) folder.
