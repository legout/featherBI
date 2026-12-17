# Vega-Lite charts

A bar chart and a layered line chart, both drawn by Vega-Lite: the tile's SQL result goes in as the spec's `data.values`,
the page's theme paints text and axes, and a click on a mark filters the dashboard.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml      # add --offline for a page that opens with no network

- `dashboard.yaml`: a KPI and two `vega` tiles over nine hand-written rows (three months × three channels:
  Web 1200/1350/1500, App 800/900/960, Store 600/640/680, 8,630 in total).
- the bar tile: `mark: bar` over the `channel`/`revenue` encodings.
- the line tile: a `layer` of a `line` and a `point` mark, coloured by channel, on a `temporal` x.

## What to look at

Click **Web**'s bar: the Revenue KPI drops from $8,630.00 to $4,050.00, the address bar reads `#channel=Web`, and both
charts keep only Web. Click it again (or the chip's ×): everything returns. Ctrl+click adds a channel instead of replacing
the selection. Each tile's Download menu writes the tile's rows for the current filters as CSV, Parquet or Excel.

## Gallery snapshot: `dashboard-gallery.yaml`

    duckdb < make-gallery.sql
    uv run --locked --project ../.. featherbi build dashboard-gallery.yaml

The gallery uses the same compact UCI Online Retail snapshot as the Classic BI
example: Chen, D. (2015),
[doi:10.24432/C5BW33](https://doi.org/10.24432/C5BW33), CC BY 4.0. The checked-in
`data/retail_monthly.csv.gz` produces 1,477 aggregated rows and `9,747,747.93`
net revenue. Vega-Lite receives SQL results from the generated page and never
fetches the source dataset in the browser. Customer IDs are not present.
