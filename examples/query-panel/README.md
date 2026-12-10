# Query panel

Every dashboard has a **Query** button in its header. Placement is the `query:` key: omitted or `dock` (a side pane, full width with **Back** when narrow), `tab` (a dedicated Query view) or `false` (none). This folder has both paths over the same `sales.parquet`:

| File | Placement | Layout |
|---|---|---|
| `dashboard.yaml` | implicit `dock` | flat `tiles:`: one KPI and a table, so everything else you see comes from the panel |
| `dashboard-tabs.yaml` | `query: tab` | `layout: tabs`: **Overview** (the KPI) and **Detail** (the table), design `timetable-board` |

> **Unreleased.** The dock/tab placement and saving into a Dashboard tab are not in the published v0.4.0. Run them with a current checkout, not an older installed or `uvx …@v0.4.0` CLI. In the commands below, `<checkout>` is your featherBI clone; replace `featherbi` with `uv run --locked --project <checkout> featherbi` (a path to the config stays relative to where you run it).

```sh
cd examples/query-panel
duckdb < make.sql                      # writes sales.parquet here (not committed)
uv run --locked --project ../.. featherbi build dashboard.yaml --out /tmp/qp-flat.html
uv run --locked --project ../.. featherbi build dashboard-tabs.yaml --out /tmp/qp-tabs.html
uv run --locked --project ../.. featherbi serve dashboard.yaml   # local 127.0.0.1 preview; Keep as tile needs serve
```

Try, in this order:

1. **Open** Query. The editor starts with `SELECT * EXCLUDE (__row) FROM orders LIMIT 100`: twelve rows, 2,260.50 in total.
2. **Complete**: replace the text with `SELECT orders.ch` and take `channel` from the list.
3. **Run**: finish it as `SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1` and press `Ctrl+Enter`: Online 1,020.00, Retail 1,240.50. A typo shows the engine's message and keeps the last result.
4. **Chart**: switch to *Chart* and see two bars. Pick another kind, category, value or series.
5. **Filter**: close the panel, pick region EU in the header, reopen it and run `SELECT region, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1`: one row, EU 850.00, and the line under the editor says it ran with the page's filters.
6. **Download**: the menu at the right of the panel's bar writes the shown rows as CSV, Parquet or Excel.
7. **Keep as tile** (served page only): the button appends the last run to `dashboard.yaml` as a `table` tile, or as a free `echarts` tile when the chart is shown, and the page reloads with it. Your comments and indentation stay; a result that does not build changes nothing. Opened from a file, the button explains that it needs `featherbi serve`.

## Tabbed path: save into a Dashboard tab

`dashboard-tabs.yaml` opens Query as its own view; the **Dashboard** switch returns to the last active tab. Keep as tile writes your config, so work on a disposable copy, never the repository file:

```sh
mkdir /tmp/qp-try && cp dashboard-tabs.yaml make.sql /tmp/qp-try && cd /tmp/qp-try
duckdb < make.sql
uv run --locked --project <checkout> featherbi serve dashboard-tabs.yaml
```

1. Open the **Detail** tab, then **Query**, run `SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1` (Online 1,020.00, Retail 1,240.50) and press **Keep as tile**.
2. The page reloads on **Detail** with a new `Query 1` table tile, **Overview** unchanged. `dashboard-tabs.yaml` in the copy now has the tile under the `Detail` section; comments stay. With the flat `dashboard.yaml` the tile is appended to `tiles:` as before.
3. Switch to the chart view, go back to **Overview**, open Query again and keep the chart: it lands in **Overview**, the tab active when you pressed the button.

A result that does not build, or a missing tab, changes nothing. A static file or a plain web server can run queries but only explains that it cannot keep a tile. With stacked sections (the default `layout: stack`) (sections without tabs) there is no active tab, so no automatic destination.
