# Query panel

Every dashboard has a **Query** button in its header (`query: false` removes it). This one has only a KPI and a table, so everything else you see comes from the panel.

```sh
duckdb < make.sql
featherbi serve dashboard.yaml        # Keep as tile needs serve; the rest also works from `featherbi build`
```

Try, in this order:

1. **Open** Query. The editor starts with `SELECT * EXCLUDE (__row) FROM orders LIMIT 100`: twelve rows, 2,260.50 in total.
2. **Complete**: replace the text with `SELECT orders.ch` and take `channel` from the list.
3. **Run**: finish it as `SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1` and press `Ctrl+Enter`: Online 1,020.00, Retail 1,240.50. A typo shows the engine's message and keeps the last result.
4. **Chart**: switch to *Chart* and see two bars. Pick another kind, category, value or series.
5. **Filter**: close the panel, pick region EU in the header, reopen it and run `SELECT region, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1`: one row, EU 850.00, and the line under the editor says it ran with the page's filters.
6. **Download**: the menu at the right of the panel's bar writes the shown rows as CSV, Parquet or Excel.
7. **Keep as tile** (served page only): the button appends the last run to `dashboard.yaml` as a `table` tile, or as a free `echarts` tile when the chart is shown, and the page reloads with it. Your comments and indentation stay; a result that does not build changes nothing. Opened from a file, the button explains that it needs `featherbi serve`.
