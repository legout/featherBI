# Examples

Every folder is a dashboard you can build as it is. Each has a `make.sql` that writes its data next to it (deterministic: no clock, no random, no network), a `dashboard.yaml` and a `README.md` with what it shows and where its figures come from. Generated Parquet files are not in the repository; `make.sql` makes them. The gallery's openly licensed public examples also keep a small, frozen, attributed CSV snapshot in `data/` so a Pages build never downloads external source data.

From any example folder:

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml      # or: featherbi build dashboard.yaml

To work on one, `featherbi serve dashboard.yaml` rebuilds it on every change and serves it on `127.0.0.1`. For a page that opens with no network: `featherbi build dashboard.yaml --offline`. For a folder to serve over HTTP, with the data in Parquet files beside the page: `--split`.

## Domains

Twenty dashboards, one per domain playbook in `skill/featherbi/references/domains/`. Each README names the figures its playbook derives, and the test suite checks that the built page shows them.

`accounting-plan-actual`, `air-quality`, `energy-smart-meter`, `fleet-maintenance`, `hr`, `issue-tracking`, `it-operations-logs`, `logistics`, `oee-downtime`, `saas-subscriptions`, `sales-ecommerce`, `sensor-time-series`, `spc-quality`, `sports-tournament-results`, `stock-ohlcv`, `support-tickets`, `vehicle-telematics`, `weather`, `web-product-analytics`, and `end-of-line-test`.

Several carry more configs: `weather/dashboard-timetable.yaml` (another design, tabs) and `sales-ecommerce/dashboard-minimal.yaml` (the smallest useful dashboard on that data), and the coverage variants below.

## Designs, themes and presets

[`docs/examples.md`](../docs/examples.md) (the *Examples* page of the documentation) is the index: every design, theme and preset with the example that shows it, and the two Vega-Lite examples (`vega-lite` and `selection/vega.yaml`). The extra configs next to the domain examples are variants on the same data:

- `stock-ohlcv/dashboard-market-desk.yaml` (`market-desk`), `accounting-plan-actual/dashboard-report.yaml` (`report`, `corporate`, flat `sunburst`), `sales-ecommerce/dashboard-visible-grid.yaml` (`visible-grid`, `stacked-bar`, `treemap`), `support-tickets/dashboard-explorer.yaml` (`explorer`, `high-contrast`), `weather/dashboard-timetable-minimal.yaml` (`timetable-board`, `minimal`, `area`, `calendar`).
- The `gauge` (`oee-downtime`, an illustrative target), `pie` (`end-of-line-test`) and `sankey` (`logistics`) are tiles in the existing dashboards.

`tests/examples-coverage.spec.mjs` builds each and checks its figures.

## Investigations to follow

Six READMEs walk through a question step by step, with the figure to expect after each step and how it was derived:

- [`sales-ecommerce`](sales-ecommerce/README.md), `dashboard-gallery.yaml`: public UCI Online Retail data, frozen in `data/`. Products, countries and returns; a click selects a country, a drag sets the months, and the monthly charts share one zoom window.
- [`support-tickets`](support-tickets/README.md), `dashboard-explorer-gallery.yaml`: synthetic. Open tickets that missed an illustrative response target, found with the table's summaries, filter pills, footer and row viewer, applied to the page, and checked in Query.
- [`oee-downtime`](oee-downtime/README.md), `dashboard.yaml`: synthetic. Machine, stop cause and week; the page separates what the stop reason filters (stops) from what it does not (shift metrics and the illustrative 85 % target).
- [`energy-smart-meter`](energy-smart-meter/README.md), `dashboard-visible-grid-gallery.yaml`: public UCI household power data, frozen in `data/`. Consumption peaks and the daily pattern: the days by a drag or the date inputs, the hours by a drag or two numbers, weekends by a legend click or the filter, and a table of the hours behind the peak. The README states the aggregation, the units and the missing hours.
- [`open-data`](open-data/README.md), `dashboard.yaml` and `dashboard-excel.yaml`: synthetic. A recurring report the viewer refreshes with **Open data**: before and after figures, replacement instead of appending, a repeated row counted once, a broken file that leaves the page as it was, and a reload back to the sample.
- [`saas-subscriptions`](saas-subscriptions/README.md), `dashboard.yaml`: synthetic. Active MRR by plan, and a hypothetical what-if from three `params` in a `control` tile. It is arithmetic on the snapshot, labelled as such; not a churn rate, not a forecast.

Each README says which steps need a build from this checkout rather than the published package.

## Analysis

- **`room-sensors`**: four room sensors over a week, 40,320 readings. Three tabs: the week, the comfort band with its excursions, and the daily rhythm. The excursion logic is SQL over the snapshot. The largest example that is not a domain.

## Themes and shells

- **`acme-theme`**: a theme file with its own colours, a logo and a font (`references/themes.md`).
- **`shell-v7`**: the smallest complete shell, contract v7, in 183 lines without styling: every part of the shell contract in one file, and how to migrate a v2 shell. Build with `featherbi build dashboard.yaml --shell shell.js`.

## Interactive tiles

- **`query-panel`**: a KPI and a table; the **Query** button is the example (implicit dock; `dashboard-tabs.yaml` adds `query: tab` and a Detail tab to save into): completion, `Ctrl+Enter`, table and chart views, the page's filters in a statement, Download and Keep as tile.
- **`free-echarts`**: `echarts` tiles without a preset (`option` + `bind`): a bar, a clickable bar, a ring and a map of Germany.
- **`vega-lite`**: `type: vega` tiles over the query's rows, with a click that filters.
- **`selection`**: spec 0013 end to end, over orders, weather readings, sixteen states and 201 points, with a KPI each: `dashboard.yaml` (bar, legend, spans, rectangle, lasso, a free chart, the Germany map, synchronized zoom) and `vega.yaml` (Vega-Lite both ways). Its [README](selection/README.md) lists each gesture with the hand-derived figure, and [vega.md](selection/vega.md) the Vega-Lite brush, reverse update and `pick` figures; `weather` and `fixtures/hand/brush.yaml` keep the legacy `click:` and `brush:` forms.

## Open data

- **`open-data`**: a recurring operational report the viewer re-opens in the built page: weekly CSV reports (`dashboard.yaml`) and a monthly Excel export (`dashboard-excel.yaml`). The README names the files to open after **Open data**, including one that breaks the contract, and the figures to expect after each, added up by hand.

## Custom tiles

A custom tile is trusted code of your own inside the page (`references/config.md`). Use the built-in tiles unless you need something they cannot show.

- **`custom-tile`**: the smallest one. A list of channels with their revenue; a click filters the dashboard, and the list follows the filter.
- **`custom-tile-assets`**: the same list over four files, to show what the build embeds: an imported module, a stylesheet and a declared image. The page works with the source folder gone.

## Tests

`tests/examples.spec.mjs` builds every domain example and checks its README's figures on the page; it builds the feature examples and opens the two custom tiles in the browser; `query-panel.spec.mjs`, `free-echarts.spec.mjs` and `vega.spec.mjs` run the interactive ones. Add an example by adding a folder with `make.sql`, `dashboard.yaml` and `README.md`; a new domain needs its playbook and index row first.
