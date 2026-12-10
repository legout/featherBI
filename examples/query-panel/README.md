# Query panel

Every dashboard has a **Query** button in its header. Placement is the `query:` key: omitted or `dock` (a side pane, full width with **Back** when narrow), `tab` (a dedicated Query view) or `false` (none). This folder has both paths over the same `sales.parquet`:

| File | Placement | Layout |
|---|---|---|
| `dashboard.yaml` | implicit `dock` | flat `tiles:`: one KPI and a table, so everything else you see comes from the panel |
| `dashboard-tabs.yaml` | `query: tab` | `layout: tabs`: **Overview** (the KPI) and **Detail** (the table), design `timetable-board` |

> Dock/tab placement and saving into a Dashboard tab require featherBI v0.5.0 or later. The commands below use the checkout; if you installed the release, use `featherbi` in place of `uv run --locked --project "$CHECKOUT" featherbi`.

Keep as tile writes the served YAML, so work in a fresh disposable copy, never in the checkout. From the root of your featherBI checkout:

```sh
CHECKOUT="$PWD"                        # the checkout root; captured before changing directory
WORK="$(mktemp -d)"                    # fresh scratch folder; both walkthroughs use it
cp examples/query-panel/dashboard.yaml examples/query-panel/dashboard-tabs.yaml examples/query-panel/make.sql "$WORK"
cd "$WORK"
duckdb < make.sql                      # writes sales.parquet here
uv run --locked --project "$CHECKOUT" featherbi build dashboard.yaml --out "$WORK/flat.html"
uv run --locked --project "$CHECKOUT" featherbi build dashboard-tabs.yaml --out "$WORK/tabs.html"
uv run --locked --project "$CHECKOUT" featherbi serve dashboard.yaml   # local 127.0.0.1 preview; Keep as tile needs serve
```

Stop the preview with `Ctrl+C` before the tabbed walkthrough below.

Try, in this order:

1. **Open** Query. The editor starts with `SELECT * EXCLUDE (__row) FROM orders LIMIT 100`: twelve rows, 2,260.50 in total.
2. **Complete**: replace the text with `SELECT orders.ch` and take `channel` from the list.
3. **Run**: finish it as `SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1` and press `Ctrl+Enter`: Online 1,020.00, Retail 1,240.50. A typo shows the engine's message and keeps the last result.
4. **Chart**: switch to *Chart* and see two bars. Pick another kind, category, value or series.
5. **Filter**: close the panel, pick region EU in the header, reopen it and run `SELECT region, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1`: one row, EU 850.00, and the line under the editor says it ran with the page's filters.
6. **Download**: the menu at the right of the panel's bar writes the shown rows as CSV, Parquet or Excel.
7. **Keep as tile** (served page only): the button appends the last run to `dashboard.yaml` as a `table` tile, or as a free `echarts` tile when the chart is shown, and the page reloads with it. Your comments and indentation stay; a result that does not build changes nothing. Opened from a file, the button explains that it needs `featherbi serve`.

## Tabbed path: save into a Dashboard tab

`dashboard-tabs.yaml` opens Query as its own view; the **Dashboard** switch returns to the last active tab. In the same `$WORK` folder, with the flat preview stopped:

```sh
uv run --locked --project "$CHECKOUT" featherbi serve dashboard-tabs.yaml
```

1. Open the **Detail** tab, then **Query**, run `SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1` (Online 1,020.00, Retail 1,240.50), look at it as **Table** or **Chart**, then press **Keep as tile**.
2. The page reloads on **Detail** with a new `Query 1` table tile (an `echarts` tile if you kept the Chart view), **Overview** unchanged. The reload resets the panel to its starting query. Stop the preview and read the file back: `grep -n -B2 -A6 'Query 1' "$WORK/dashboard-tabs.yaml"` shows the tile under the `Detail` section; comments stay. With the flat `dashboard.yaml` the tile is appended to `tiles:` as before.
3. To land one in **Overview**, serve again, open **Overview**, open Query, run the grouped query again, switch to **Chart** and press **Keep as tile**: it lands in **Overview**, the tab active when you pressed the button.

A result that does not build, or a missing tab, changes nothing. A static file or a plain web server can run queries but only explains that it cannot keep a tile. With stacked sections (the default `layout: stack`) (sections without tabs) there is no active tab, so no automatic destination.
