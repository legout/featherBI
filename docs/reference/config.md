# Dashboard config

`dashboard.yaml` is one YAML mapping. The build validates it against a JSON schema shipped with the CLI and runs every tile's SQL before it writes anything.

This page lists the keys and their meaning. The exhaustive reference, with every tile option, preset and page label, is [`config.md`](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/config.md) in the repository.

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
| `theme` | A built-in theme (`default`, `corporate`, `minimal`, `high-contrast`) or a theme file. |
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
| `pivot` | A cross-table. | Rows `r, c, v`, optional `r_total`, `c_total`. |
| `table` | `source` plus `columns`, or `sql`. | Any; `sql` is capped at 1,000 rows. |
| `vega` | A Vega-Lite `spec` over the rows. | Any. |
| `text` | Markdown, with `{{value:<name>}}` figures. | None. |
| `control` | Page inputs among the tiles. | None. |
| `custom` | A local ES module you trust; not sandboxed. | One result per named query. |

Every tile may set `size`: `small`, `medium`, `large` or `wide`. `format` is `number`, `currency`, `percent` or a mapping with `style`, `decimals`, `currency` and `unit`.

Interaction keys: `click`, `select` (click, drag, rectangle or lasso sets a filter), `zoom` and `exclude`.

## Where to look next

- Presets and which gestures each supports: [`presets.md`](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/presets.md).
- Themes: [`themes.md`](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/themes.md).
- Build errors: [`troubleshooting.md`](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/troubleshooting.md).
- Worked dashboards: the [`examples/`](https://github.com/legout/featherBI/tree/main/examples) folder.
