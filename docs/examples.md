# Examples

Every folder in [`examples/`](https://github.com/legout/featherBI/tree/main/examples) builds as it is: `duckdb < make.sql` writes deterministic data, then `featherbi build <config>`. Each README lists figures worked out on paper from the data rule. Pages are built by the same command you use; the [Gallery](gallery.md) shows eight of them built.

```sh
cd examples/stock-ohlcv
duckdb < make.sql
uvx featherbi@0.10.1 build dashboard-market-desk.yaml
```

The command above pins the published release. The configs on `main` build with it, but a few page features they show are newer than 0.10.1: the interactive table tools (search, filter pills, column summaries, footer, row viewer), the Schema list in Query, **Edit selection** and the **Zoom** button. To see those, build from a checkout: `uv run --locked --project ../.. featherbi build <config>` in the example folder.

## Investigations to follow

Six examples document a question to follow step by step; each README gives the figure to expect after every step and how it was derived independently of the page.

| Example config | Data | What the journey uses |
|---|---|---|
| [`sales-ecommerce/dashboard-gallery.yaml`](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/dashboard-gallery.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/sales-ecommerce/README.md)) | public: UCI Online Retail, CC BY 4.0, a frozen monthly snapshot built by `make-gallery.sql` | products, countries and returns: a click selects a country, a drag (or the date inputs) sets the months, tables filter by a row, and the monthly charts share one zoom window. Editing the selection in a form and the zoom buttons need `main` |
| [`support-tickets/dashboard-explorer-gallery.yaml`](https://github.com/legout/featherBI/blob/main/examples/support-tickets/dashboard-explorer-gallery.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/support-tickets/README.md)) | synthetic: 800 tickets from `make.sql`, no customer data | open tickets that missed an illustrative response target: column summaries, filter pills, the footer, the row viewer, **Apply to dashboard** and a Query statement under the page's filters. The table tools need `main` |
| [`oee-downtime/dashboard.yaml`](https://github.com/legout/featherBI/blob/main/examples/oee-downtime/dashboard.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/oee-downtime/README.md)) | synthetic: 60 shifts and 60 stops from `make.sql` | machine, stop cause and week by click, drag or filter inputs; the stop reason filters the stops and not the shift metrics, and the 85 % target is illustrative. Builds and works with 0.10.1 |
| [`energy-smart-meter/dashboard-visible-grid-gallery.yaml`](https://github.com/legout/featherBI/blob/main/examples/energy-smart-meter/dashboard-visible-grid-gallery.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/energy-smart-meter/README.md)) | public: UCI household power consumption, CC BY 4.0, a frozen hourly snapshot built by `make-gallery.sql` | consumption peaks and the daily pattern of one household: a drag (or the date inputs) sets the days on two charts that share a zoom window, a drag or two numbers set the hours, a legend click or the filter picks weekends, and a table lists the hours behind the peak. The README states what an hourly kWh and a peak kW are and which hours are missing. The journey works with 0.10.1; editing the selection in a form and the zoom buttons need `main` |
| [`open-data/dashboard.yaml`](https://github.com/legout/featherBI/blob/main/examples/open-data/dashboard.yaml), [`dashboard-excel.yaml`](https://github.com/legout/featherBI/blob/main/examples/open-data/dashboard-excel.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/open-data/README.md)) | synthetic: weekly CSV reports and a monthly workbook from `make.sql` | a recurring report the viewer refreshes in the browser with **Open data**: the figures before and after, replacement instead of appending, a repeated row counted once, a file that breaks the contract (the page keeps its data and names file and column) and a reload back to the sample. No upload. Works with 0.10.1 |
| [`saas-subscriptions/dashboard.yaml`](https://github.com/legout/featherBI/blob/main/examples/saas-subscriptions/dashboard.yaml) ([README](https://github.com/legout/featherBI/blob/main/examples/saas-subscriptions/README.md)) | synthetic: 300 subscriptions from `make.sql` | active MRR by plan, and a hypothetical what-if driven by three `params` in a `control` tile: a price change and an assumed share of cancellations for one plan. The model is stated on the page; it is arithmetic on the snapshot, not a churn rate and not a forecast, and it never changes the actual figures. Works with 0.10.1 |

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
