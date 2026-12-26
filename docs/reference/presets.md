# Chart presets

A chart preset tells featherBI how to draw the rows returned by a tile's SQL. The build validates the result columns and types before writing the page.

```yaml
- type: echarts
  preset: bar
  title: Revenue by region
  select: region              # optional: click or drag sets this dimension
  exclude: [region]           # optional: keep every region visible after selection
  sql: >
    SELECT region AS x, SUM(revenue) AS y
    FROM sales WHERE {{filters:sales}}
    GROUP BY 1 ORDER BY 1
```

Rows are drawn in SQL result order. Add `ORDER BY` whenever the sequence matters.

## Common tile keys

| Key | Meaning |
|---|---|
| `preset` | One of the 21 presets below. |
| `sql` | Query returning the required columns. |
| `select` | What a click, legend action, drag, rectangle or lasso sets. |
| `click` | Legacy point/legend selection. Prefer `select` in new configs. |
| `exclude` | Dimensions the chart ignores, so selecting one of its own categories does not remove the other categories. |
| `format` | Tooltip formatting: `number`, `currency`, `percent` or a format mapping. |
| `option` | ECharts styling overrides. Data-binding keys are rejected. |
| `zoom` | `false` to remove local zoom, `true`, or `{ sync: group }` to share a window. |

## The 21 presets

| Preset | Required SQL columns | Optional columns | Click key |
|---|---|---|---|
| `line` | `x, y` | `series` | `x` |
| `area` | `x, y` | `series` | `x` |
| `bar` | `x, y` | `series` | `x` |
| `stacked-bar` | `x, y, series` | — | `x` |
| `hbar` | `x, y` | `series` | `x` |
| `pie` | `name, value` | — | `name` |
| `donut` | `name, value` | — | `name` |
| `scatter` | `x, y` | — | none |
| `heatmap` | `x, y, value` | — | `x, y` |
| `treemap` | `name, value` | — | `name` |
| `sunburst` | `name, value` | — | `name` |
| `funnel` | `name, value` | — | `name` |
| `gauge` | `value` | — | none |
| `sankey` | `source, target, value` | — | `source, target` |
| `waterfall` | `x, y` | — | `x` |
| `boxplot` | `name, min, q1, median, q3, max` | — | `name` |
| `calendar` | `x, y` | — | none |
| `pareto` | `x, y` | — | `x` |
| `histogram` | `lo, hi, count` | `series` | none |
| `candlestick` | `x, open, high, low, close` | `volume` | `x` |
| `timeline` | `name, start, end` | `state` | `name` |

### Series and data notes

- `line`, `area`, `bar`, `stacked-bar` and `hbar` draw one series per `series` value.
- `line` and `area` select the nearest point on a click, even when a dense axis did not draw a visible symbol for every point.
- `hbar` uses `x` as the category and `y` as the bar length. The first row is at the top.
- `funnel` is sorted by value, largest first.
- `waterfall` treats `y` as the change of each step. The bars are positioned on a running total.
- `boxplot` expects quantiles already calculated in SQL with `quantile_cont(...)` and `median(...)`.
- `calendar` expects one `DATE` per day.
- `pareto` is sorted by the renderer. The cumulative line uses a 0–100% right axis.
- `candlestick` can include `volume` for a second panel. A rising candle uses the theme success colour; a falling candle uses error.
- `timeline` expects `DATE` or `TIMESTAMP` values and shows them in UTC.

## Selection and gestures

`select:` is the source of truth for interactions. Declare the page dimension or range that receives the gesture.

```yaml
- type: echarts
  preset: line
  title: Daily revenue
  select: date
  sql: >
    SELECT order_date AS x, SUM(revenue) AS y
    FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
```

| Preset | Point or legend | Span along one axis | Rectangle | Lasso |
|---|---|---|---|---|
| `line`, `area` | `x` (`color` binds the legend) | `x`: date, range or dimension | with a range target on `y` | — |
| `scatter` | — | numeric/date `x` | `select: [x target, y range]` | `lasso: <dim>` |
| `bar`, `stacked-bar` | `x` (`color` binds the legend) | category `x` or numeric range | with a `y` range | — |
| `hbar` | `x` category | category span or numeric bar range | `select: { x: amount, y: channel }` uses physical axes | — |
| `heatmap` | `x`, `y` | `x` | `select: [x dim, y dim]` | — |
| `waterfall`, `pareto`, `candlestick`, `histogram`, `boxplot`, `calendar` | the preset click key, where present | `x`; `name` on boxplot; `lo` on histogram | — | — |
| `pie`, `donut`, `funnel`, `treemap`, `sunburst`, `sankey`, `timeline` | `name`, or `source`/`target` for sankey | — | — | — |
| `gauge` | — | — | — | — |

The roles `x`, `y`, `color` and `name` bind physical chart concepts to the filter. A free ECharts tile can use the same roles with `bind:`; see [Dashboard config](config.md).

A tile is not filtered by its own selection targets. It keeps its points visible and marks the selected area. Add `exclude:` in cases where the same dimensions are used outside the selection-aware chart.

### Dates on a category axis

A `DATE` or `TIMESTAMP` returned as a preset category is rendered as one category per distinct value. Aggregate before the chart when needed:

```sql
SELECT strftime(order_date, '%Y-%m') AS x, SUM(revenue) AS y
FROM sales GROUP BY 1 ORDER BY 1
```

For a category-axis date brush, return one row per day when the drag must be able to end on every day. On a time axis, `option: { xAxis: { type: time } }` lets the span cover the dragged interval even if some dates have no row.

### Zoom

Local zoom is available for `line`, `area`, `scatter` and ordinary category/value charts such as `bar`, `stacked-bar` and `hbar`.

- **Zoom box** or a chart slider changes the visible window.
- **Reset zoom** or a double-click restores the full view.
- **Zoom** opens a panel over the plot with **Zoom in**, **Zoom out**, **Undo zoom** and four move buttons. It stays open while you use it; its button, a press outside it or Escape closes it. It closes when its chart is scrolled out of the window. A Vega-Lite tile with `zoom: { sync: group }` and no scale binding of its own has **Zoom** too, with **Reset zoom** in its panel; a free chart with its own `dataZoom` has no **Zoom** button.
- Ctrl/Cmd + wheel and a two-finger pinch zoom.
- An unmodified wheel scrolls the page.
- `zoom: false` removes these controls.
- `zoom: { sync: market }` shares the window between charts in that group.

Zoom never changes filters or re-runs SQL.

## Click and legend filtering

```yaml
- type: echarts
  preset: bar
  title: Revenue by region
  click: region
  exclude: [region]
  sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1"
```

- `click: <dim>` reads the first click key column.
- `click: [<dimX>, <dimY>]` binds two key columns, for example heatmap or sankey.
- Clicking the active element again clears that selection.
- Every target must be declared in `dims` and its values must match the chart key column.
- Presets without click keys, such as `scatter`, `gauge`, `calendar` and `histogram`, ignore `click`. Use a supported `select` form instead.

## Choose the right preset

| Preset | Use when | Avoid when | Fallback |
|---|---|---|---|
| `line` | An ordered trend with at least 4 points and at most 6 series. | Fewer points or too many series. | `kpi` for one figure; split series or use `table`. |
| `area` | A trend where filled volume helps interpretation. | Few points or many series. | `kpi`, split tiles or `table`. |
| `bar` | Up to about 15 categories with short names. | Long names or many categories. | `hbar` or `table`. |
| `stacked-bar` | A few categories split into parts. | Exact values per part matter. | `pivot` or `table`. |
| `hbar` | Long names or about 16–50 categories. | More categories than can be scanned. | `table` of top rows. |
| `pie` / `donut` | At most 5 slices and one dominant share. | Similar shares, many slices or exact comparison. | `hbar` or `table`. |
| `scatter` | Relationship of two numbers across at least 20 points. | Fewer points. | `table`. |
| `heatmap` | Two dimensions and at least 20 cells. | Few cells. | `pivot`. |
| `treemap` / `sunburst` | Part-to-whole across many items. | The table of the same rows is missing. | Always pair with `table`. |
| `funnel` | 3–8 ordered stages. | Fewer or more stages. | `kpi` or `table`. |
| `gauge` | One value against a stated target. | Several gauges. | `kpi` with `compare`. |
| `sankey` | Flows between nodes. | The same rows are not available in a table. | Pair with `table`. |
| `waterfall` | Up to about 12 steps explaining a change. | Many steps. | `table`. |
| `boxplot` | Distribution per group with at least 20 values. | Few values per group. | Quantile table. |
| `calendar` | One value per day over a date range. | Only a few days. | `table` or `kpi`. |
| `pareto` | At least 5 ranked categories and cumulative share. | Fewer categories. | `table`. |
| `histogram` | Distribution of one numeric measure in bins. | Too few values for several bins. | `table` or `kpi`. |
| `candlestick` | Open, high, low and close per period. | Missing any OHLC value. | `table`. |
| `timeline` | Named states or sessions from `start` to `end`. | Exact start/end values are the main task. | `table`. |

## SQL recipes

### Histogram bins

Choose a bin width and return one row per bin:

```yaml
- type: echarts
  preset: histogram
  title: Order value distribution
  sql: >
    SELECT floor(revenue / 50) * 50 AS lo,
      floor(revenue / 50) * 50 + 50 AS hi,
      COUNT(*) AS count
    FROM sales WHERE {{filters:sales}}
    GROUP BY 1 ORDER BY 1
```

The lower edge is included and the upper edge excluded. Empty bins are absent and appear as gaps.

### Boxplot quantiles

```yaml
- type: echarts
  preset: boxplot
  title: Temperature spread
  sql: >
    SELECT station AS name,
      MIN(temp_c) AS min,
      quantile_cont(temp_c, 0.25) AS q1,
      median(temp_c) AS median,
      quantile_cont(temp_c, 0.75) AS q3,
      MAX(temp_c) AS max
    FROM readings WHERE {{filters:readings}}
    GROUP BY station ORDER BY station
```

### Candlestick and volume

```yaml
- type: echarts
  preset: candlestick
  title: Daily prices
  sql: >
    SELECT day AS x, open, high, low, close, volume
    FROM prices WHERE {{filters:prices}}
    ORDER BY day
```

## `option` styling

`option` is deep-merged over the preset option. Use it for labels, axes, grid and legend styling:

```yaml
option:
  yAxis: { name: USD }
  series: [{ label: { show: true } }]
```

Objects merge key by key; arrays merge by position. These data-binding keys are rejected wherever they appear: `data`, `dataset`, `datasetIndex`, `encode`, `links`, `nodes` and `source`. SQL remains the only data source.

When a `series` column creates several lines or bars, `option.series[0]` styles all of them.

## Theme interaction

Chart colours, text, grid lines and default legend styling come from the dashboard [theme](themes.md). Light and dark schemes switch together. Prefer theme values over fixed colours in a tile; a fixed colour in `option` does not change with the theme.

## Examples

The [Examples](../examples.md#chart-presets) page maps every preset to a working repository example.
