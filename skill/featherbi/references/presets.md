# Tiles and presets

Reference for the `kpi`, `echarts` and `text` tiles. Every tile is configured, never coded: pick a type (and a preset), write SQL that returns the listed columns, and the build checks the result before it writes any HTML.

All tile SQL runs in the browser over the snapshot tables. Put `{{filters:<table>}}` (or `{{filters:<table> AS <alias>}}`) in every `WHERE` so the tile follows the filters.

## `kpi`

```yaml
- type: kpi
  title: Revenue
  format: currency            # or number (default)
  sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  compare: "SELECT SUM(target) AS value FROM targets WHERE {{filters:targets}}"
  spark: "SELECT date_trunc('month', order_date) AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
```

| Key | Result contract | Shown as |
|---|---|---|
| `sql` | one row, column `value` | the figure; `–` when there is no row or the value is NULL |
| `compare` (optional) | one row, column `value` | Δ % of `sql` against `compare`: `(value - compare) / abs(compare)`, e.g. `-1.7%`. Nothing is shown when either value is missing or `compare` is 0. |
| `spark` (optional) | rows `x, y`, ordered by `x` | a small trend line of `y` |

`format: currency` is US dollars with two decimals; `format: number` has up to two decimals.

## `echarts`

```yaml
- type: echarts
  preset: bar
  title: Revenue vs target by region
  click: region               # optional: a declared dimension
  exclude: [region]           # optional: keep every region visible after a click
  format: currency            # optional: tooltip number format
  sql: >
    SELECT s.region AS x, SUM(s.revenue) AS y, 'revenue' AS series
    FROM sales s WHERE {{filters:sales AS s}} GROUP BY 1
    UNION ALL
    SELECT region, target, 'target' FROM targets WHERE {{filters:targets}}
    ORDER BY 3, 1
```

Rows are drawn in the order the SQL returns them, so add an `ORDER BY`.

**Dates on a category axis.** The click key column of a preset (`x`, `name`, ...) is its category. A `DATE` there is shown as `2025-01-05` and a `TIMESTAMP` as `2025-01-05 14:30:00` (the fraction of the second is kept to the column's precision, as in `14:30:00.25`; a `TIMESTAMP WITH TIME ZONE` is shown in UTC as `14:30:00+00`), one category per distinct value, so `SELECT order_date AS x, SUM(revenue) AS y ... GROUP BY 1 ORDER BY 1` works as written, and a click sets a dimension on that column to the same value as its select. Use `strftime` only to change the grain or the label: `strftime(order_date, '%Y-%m') AS x` for one point per month, `strftime(ts, '%Y-%m-%d %H:00') AS x` per hour. Raw timestamps give one category per distinct instant, so aggregate them first. The axis has no gaps for missing days: it shows the categories the SQL returns.

**Brush.** A `line`, `area` or `scatter` tile may set `brush`, and the viewer then selects by dragging over the plot; the selection applies when the mouse button is released.

```yaml
- type: echarts
  preset: line
  title: Daily revenue
  brush: date                 # or a range filter, or a dimension
  sql: >
    SELECT order_date AS x, SUM(revenue) AS y
    FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
```

| `brush` | `x` must be | A drag sets |
|---|---|---|
| `date` | a `DATE` or `TIMESTAMP` (the config needs `date`) | the global date range, in whole days, both ends included |
| a range filter (`ranges`) | a number | that range filter's minimum and maximum |
| a dimension (`dims`), `line` and `area` only | any category | the dimension's set: the `x` values inside the span, replacing the set |
| `[<x target>, <y target>]`, `scatter` only | as above for `x`; `y` a number | both targets from one rectangle; the x target is `date` or a range filter, the y target a range filter |

- The brushing tile is **not filtered by its own target(s)** (no `exclude` needed): it keeps every point and marks the selection. Every other tile filters. A span follows the filter wherever it is changed (inputs, chip, link, Reset).
- On `line` and `area` a drag selects the `x` values the SQL returns inside the span, so for `brush: date` return one row per day (also for days without data) when a drag should be able to end on any day. On a `scatter` a drag selects the dragged interval itself, rounded to the precision of the drag.
- The tile gets a small toolbar: **Select range** (the default drag tool with `brush`), **Zoom box**, **Reset zoom** and **Clear selection**. The selection is also cleared by its filter chip (dates other than the default have one), by Reset and by a plain click on an empty place of the plot. A drag of a few pixels is a click, not a selection.
- The build stops, naming the tile, for `brush` on another preset or tile type, an undeclared target, `brush: date` without `date` in the config or with an `x` that is no date (a list of dates is none), a range filter with an `x` (or `y`) that is no number, two targets outside `scatter`, a dimension on a `scatter`, and `brush` together with `click`.

**Zoom.** Every `line`, `area` and `scatter` tile has local zoom by default; set `zoom: false` to remove its zoom controls. Without `brush`, **Zoom box** is the default drag tool. A rectangle zooms both axes, and the slider under the plot zooms or pans x. Ctrl/Cmd + mouse wheel and a two-finger pinch zoom x; an unmodified wheel scrolls the page. **Reset zoom** or a double-click restores the full view. Zoom never changes filters, queries or the URL hash. It survives a data refresh while its window overlaps the data, and the page's Reset clears it.

### The 21 presets

| Preset | Required columns | Optional | Click key columns | Notes |
|---|---|---|---|---|
| `line` | `x, y` | `series` | `x` | One line per `series` value. A click must hit a point, not the line. |
| `area` | `x, y` | `series` | `x` | A line with a filled area. A click must hit a point. |
| `bar` | `x, y` | `series` | `x` | Bars side by side per `series` value. |
| `stacked-bar` | `x, y, series` | | `x` | Bars stacked per `series` value. |
| `hbar` | `x, y` | `series` | `x` | Horizontal bars; `x` is the category, `y` the length. First row on top. |
| `pie` | `name, value` | | `name` | |
| `donut` | `name, value` | | `name` | |
| `scatter` | `x, y` | | none | Both columns numeric; `x` may be a `DATE` or `TIMESTAMP` with `brush: date`. |
| `heatmap` | `x, y, value` | | `x, y` | One cell per row. Takes two click dimensions. |
| `treemap` | `name, value` | | `name` | Flat: one rectangle per row. |
| `sunburst` | `name, value` | | `name` | Flat: one ring. |
| `funnel` | `name, value` | | `name` | Sorted by `value`, largest on top. |
| `gauge` | `value` | | none | One row; the scale is 0 to 100, so return a percentage. |
| `sankey` | `source, target, value` | | `source, target` | One link per row. A click on a link sets the dimensions; nodes are not clickable. The links must not form a cycle. |
| `waterfall` | `x, y` | | `x` | `y` is the **change** of each step; the bars float on the running total. Rises and falls have different colours. |
| `boxplot` | `name, min, q1, median, q3, max` | | `name` | One box per row; compute the quantiles in SQL (`quantile_cont`, `median`). |
| `calendar` | `x, y` | | none | `x` is a DATE, one row per day; the range runs from the first to the last date. |
| `pareto` | `x, y` | | `x` | Bars sorted by `y`, largest first, plus a line of the cumulative share on a 0–100 % right axis. The page sorts and sums; the SQL needs no `ORDER BY`. |
| `histogram` | `lo, hi, count` | `series` | none | One bar per row from `lo` to `hi` on a numeric axis, `count` high. The bins come from SQL, see the recipe below. With `series`, the series of one bin share its width side by side. |
| `candlestick` | `x, open, high, low, close` | `volume` | `x` | `x` is text or a DATE, one candle per row. A rising row (`close` > `open`) has the theme's success colour, a falling one its error colour. `volume` adds bars in a second panel below. |
| `timeline` | `name, start, end` | `state` | `name` | One line per `name`, one bar per row from `start` to `end` (TIMESTAMP or DATE), coloured by `state`. For downtime, machine states, sessions. Times are shown in UTC. |

### Choosing a preset

Pick the preset by these rules (spec 0011 §1), not by habit. Every Fallback is a tile the builder has: `kpi`, `table` or `pivot`.

| Preset | Use when | Avoid when | Fallback |
|---|---|---|---|
| `line` | A trend over an ordered `x` with at least 4 points and at most 6 series. | Fewer than 4 points, or more than 6 series. | Fewer points: `kpi`. More series: split into tiles, or a `table`. |
| `area` | A trend over an ordered `x` with at least 4 points and at most 6 series, where the filled volume helps. | Fewer than 4 points, or more than 6 series. | Fewer points: `kpi`. More series: split into tiles, or a `table`. |
| `bar` | Comparing at most 15 categories with short names. | More than 15 categories, or long names. | `hbar` for long names or 16 to 50 categories; a `table` of the top rows beyond about 50. |
| `stacked-bar` | A total split into parts by `series` across a few categories. | Exact values per part matter, or there is no `series` split. | `pivot` (or a `table`). |
| `hbar` | Long names, or 16 to 50 categories. | Beyond about 50 categories. | A `table` of the top rows. |
| `pie` | At most 5 slices and one dominant share. | More than 5 slices, slices within 5 percentage points of each other, or exact values matter. | `hbar`, or a `table`. |
| `donut` | At most 5 slices and one dominant share. | More than 5 slices, slices within 5 percentage points of each other, or exact values matter. | `hbar`, or a `table`. |
| `scatter` | The relation of two numbers over at least 20 points. | Fewer than 20 points. | `table`. |
| `heatmap` | Two dimensions against a value, at least 20 cells. | Fewer than 20 cells. | `pivot`. |
| `treemap` | Part-to-whole of many items, always beside a `table` of the same rows. | Standing alone, without the `table`. | `table` of the same rows. |
| `sunburst` | Part-to-whole of many items, always beside a `table` of the same rows. | Standing alone, without the `table`. | `table` of the same rows. |
| `funnel` | 3 to 8 ordered stages. | Fewer than 3 or more than 8 stages. | Fewer stages: `kpi`. More stages: `table`. |
| `gauge` | One value against a stated target or threshold. | Several gauges where KPI tiles with `compare` would do. | `kpi` with `compare`. |
| `sankey` | Flows between nodes, always beside a `table` of the same rows. | Standing alone, without the `table`. | `table` of the same rows. |
| `waterfall` | At most 12 steps that add up to a change. | More than 12 steps. | `table`. |
| `boxplot` | A distribution per group with at least 20 values per group. | Fewer than 20 values in a group. | `table` of the quantiles. |
| `calendar` | One value per day over a date range. | A few days only. | `table`, or `kpi` for a single day. |
| `pareto` | At least 5 categories ranked by `y`, with their cumulative share. | Fewer than 5 categories. | `table`. |
| `histogram` | The distribution of one number in bins. | Too few rows to fill several bins. | `table`, or `kpi` for a single figure. |
| `candlestick` | Open, high, low and close per period. | Data without all four prices. | `table`. |
| `timeline` | States or sessions as bars from `start` to `end`. | Exact start and end times are what matters. | `table`. |

Each preset file (`featherbi/assets/presets/<name>.json` in the CLI package) holds `columns`, `optional`, `click` (the click key columns) and `option` (the ECharts option template). In the template, a string starting with `@` binds data from the tile's rows: `@rows`, `@uniq:<column>`, `@min:<column>`, `@max:<column>`, `@names:<column>,<column>` (sankey nodes), `@steps` (waterfall running totals), `@pareto` (rows sorted by `y` with their cumulative `share`), `@days` (the rows, for candlestick), `@bins` and `@spans` (the histogram and timeline bars) and `@bin` and `@span` (their tooltips). Two optional keys: `with: {<column>: <option part>}` merges a part into `option` only when the rows have that optional column (candlestick `volume`), and `split: <column>` names the column that splits the series when it is not `series` (timeline `state`).

### Histogram bins

A histogram tile gets its bins from SQL. Pick a bin width (here 50) and `floor` every value to the start of its bin:

```yaml
- type: echarts
  preset: histogram
  title: Order value distribution
  sql: >
    SELECT floor(revenue / 50) * 50 AS lo, floor(revenue / 50) * 50 + 50 AS hi,
      COUNT(*) AS count
    FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
```

Each bin includes `lo` and excludes `hi`, so the `hi` of one bar is the `lo` of the next and the bars touch. A bin without rows is left out and shows as a gap. For about 20 bins over the whole range, use `(SELECT (MAX(revenue) - MIN(revenue)) / 20 FROM sales)` as the width.

### `click`

- `click: <dim>` sets that dimension to the value of the clicked element's **first** click key column. `click: [<dimX>, <dimY>]` sets two dimensions from the first and second key column (heatmap, sankey).
- Clicking the same element again clears the dimension(s). A click on another element replaces the value.
- Every `click` dimension must be declared in `dims`, and its values must match the key column's values (click on `region` needs `region AS x`).
- A tile that is filtered by its own click shrinks to the clicked element. Add `exclude: [<dim>]` to keep the other elements visible and clickable.
- Presets without click key columns (`scatter`, `gauge`, `calendar`, `histogram`) ignore `click`.

### `option`

`option` is deep-merged over the preset's option and is for **styling only**: labels, colours, axis formats, legend, grid. Objects merge key by key, arrays item by item.

```yaml
option:
  yAxis: { name: USD }
  series: [{ label: { show: true } }]
```

Keys that bind data are ignored wherever they appear: `data`, `dataset`, `datasetIndex`, `encode`, `links`, `nodes`, `source`. Data always comes from the tile SQL through the preset. When a `series` column splits a chart into several series, `option.series[0]` styles all of them.

### Theme

Chart colours, text and grid lines come from the dashboard theme and switch with the light/dark toggle. Leave colours out of `option` unless a chart needs a fixed one; a fixed colour does not change with the theme.

## `text`

```yaml
- type: text
  title: About
  markdown: |
    ## Notes

    Revenue is **net** of returns.

    - Click a bar to filter.
    - See [the source](https://example.com/report).
```

`markdown` takes a small Markdown subset: `#`, `##` and `###` headings, paragraphs separated by a blank line, `- ` lists, `**bold**`, `*italic*` and `[label](https://…)` links (`http` and `https` only). Anything else, including HTML, is shown as literal text. A text tile has no SQL and no click.
