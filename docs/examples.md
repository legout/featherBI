# Examples

Every folder in [`examples/`](https://github.com/legout/featherBI/tree/main/examples) builds as it is: `duckdb < make.sql` writes deterministic data, then `featherbi build <config>`. Each README lists figures worked out on paper from the data rule. Pages are built by the same command you use; the [Gallery](gallery.md) shows eight of them built.

```sh
cd examples/stock-ohlcv
duckdb < make.sql
uvx featherbi@0.10.1 build dashboard-market-desk.yaml
```

## Designs

| Design | Example config | Why it fits |
|---|---|---|
| `classic-bi` (default) | [`sales-ecommerce/dashboard.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard.yaml) | KPIs, trend, ranked categories and a channel share |
| `market-desk` | [`stock-ohlcv/dashboard-market-desk.yaml`](https://github.com/legout/featherBI/blob/main/examples/stock-ohlcv/dashboard-market-desk.yaml) | one dominant candle chart and a compact ranked table |
| `timetable-board` | [`weather/dashboard-timetable.yaml`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard-timetable.yaml), [`dashboard-timetable-minimal.yaml`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard-timetable-minimal.yaml) | readings by station in tabs |
| `visible-grid` | [`sales-ecommerce/dashboard-visible-grid.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard-visible-grid.yaml) | large KPI cells over a flush grid of charts |
| `report` | [`accounting-plan-actual/dashboard-report.yaml`](https://github.com/legout/featherBI/blob/main/examples/accounting-plan-actual/dashboard-report.yaml) | a variance document that prints |
| `explorer` | [`support-tickets/dashboard-explorer.yaml`](https://github.com/legout/featherBI/blob/main/examples/support-tickets/dashboard-explorer.yaml) | looking up tickets in a table with the Query pane beside it |

## Themes

See the [Themes reference](reference/themes.md) for every token, palette behaviour, fonts, logos and contrast checks.

| Theme | Example config |
|---|---|
| `default` | any config without `theme`, for instance [`sales-ecommerce/dashboard.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard.yaml) |
| `corporate` | [`accounting-plan-actual/dashboard-report.yaml`](https://github.com/legout/featherBI/blob/main/examples/accounting-plan-actual/dashboard-report.yaml) |
| `minimal` | [`weather/dashboard-timetable-minimal.yaml`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard-timetable-minimal.yaml) |
| `high-contrast` | [`support-tickets/dashboard-explorer.yaml`](https://github.com/legout/featherBI/blob/main/examples/support-tickets/dashboard-explorer.yaml) |
| your own theme file | [`acme-theme`](https://github.com/legout/featherBI/tree/main/examples/acme-theme) |

## Chart presets

See the [Chart presets reference](reference/presets.md) for result columns, interactions, selection, zoom and a guide to choosing each chart.

| Preset | Example |
|---|---|
| `line` | [`sales-ecommerce`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard.yaml) (daily revenue) |
| `area` | [`weather/dashboard-timetable-minimal.yaml`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard-timetable-minimal.yaml) |
| `bar` | [`stock-ohlcv`](https://github.com/legout/featherBI/blob/main/examples/stock-ohlcv/dashboard.yaml) |
| `stacked-bar` | [`sales-ecommerce/dashboard-visible-grid.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard-visible-grid.yaml) |
| `hbar` | [`logistics`](https://github.com/legout/featherBI/blob/main/examples/logistics/dashboard.yaml) |
| `pie` | [`end-of-line-test`](https://github.com/legout/featherBI/blob/main/examples/end-of-line-test/dashboard.yaml) (pass and fail) |
| `donut` | [`support-tickets`](https://github.com/legout/featherBI/blob/main/examples/support-tickets/dashboard.yaml) |
| `scatter` | [`weather`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard.yaml) |
| `heatmap` | [`air-quality`](https://github.com/legout/featherBI/blob/main/examples/air-quality/dashboard.yaml) |
| `treemap` | [`sales-ecommerce/dashboard-visible-grid.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard-visible-grid.yaml), with a table of the same rows |
| `sunburst` (flat, one ring) | [`accounting-plan-actual/dashboard-report.yaml`](https://github.com/legout/featherBI/blob/main/examples/accounting-plan-actual/dashboard-report.yaml), with a table of the same rows |
| `funnel` | [`web-product-analytics`](https://github.com/legout/featherBI/blob/main/examples/web-product-analytics/dashboard.yaml) |
| `gauge` | [`oee-downtime`](https://github.com/legout/featherBI/blob/main/examples/oee-downtime/dashboard.yaml): OEE against an illustrative 85 % target, not data |
| `sankey` | [`logistics`](https://github.com/legout/featherBI/blob/main/examples/logistics/dashboard.yaml): carrier-to-region allocation of shipments, not routes, with a table of the same rows |
| `waterfall` | [`accounting-plan-actual`](https://github.com/legout/featherBI/blob/main/examples/accounting-plan-actual/dashboard.yaml) |
| `boxplot` | [`room-sensors`](https://github.com/legout/featherBI/blob/main/examples/room-sensors/dashboard.yaml) |
| `calendar` | [`weather/dashboard-timetable-minimal.yaml`](https://github.com/legout/featherBI/blob/main/examples/weather/dashboard-timetable-minimal.yaml) |
| `pareto` | [`sales-ecommerce`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard.yaml) |
| `histogram` | [`end-of-line-test`](https://github.com/legout/featherBI/blob/main/examples/end-of-line-test/dashboard.yaml) |
| `candlestick` | [`stock-ohlcv`](https://github.com/legout/featherBI/blob/main/examples/stock-ohlcv/dashboard.yaml) |
| `timeline` | [`oee-downtime`](https://github.com/legout/featherBI/blob/main/examples/oee-downtime/dashboard.yaml) |

## Vega-Lite

- [`examples/vega-lite`](https://github.com/legout/featherBI/tree/main/examples/vega-lite): `type: vega` tiles (a bar and a layered line) over the tile's rows, with a click that filters.
- [`examples/selection/vega.yaml`](https://github.com/legout/featherBI/blob/main/examples/selection/vega.yaml): Vega-Lite selections both ways, with the figures in its [`vega.md`](https://github.com/legout/featherBI/blob/main/examples/selection/vega.md).

## More

Custom tiles, the Query panel, free ECharts tiles, open data and shells have their own folders listed in the [examples README](https://github.com/legout/featherBI/blob/main/examples/README.md).
