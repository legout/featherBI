# Build your first dashboard

In this tutorial you build a sales dashboard from a small CSV file, open it in a browser and use its filters. You need [uv](https://docs.astral.sh/uv/) and a browser. It takes about ten minutes.

Every command below was run against the commit pinned in the first step.

## 1. Set up a folder and the command

Make an empty folder and a shell alias for the builder. The alias pins a tested commit, so the tutorial keeps working when `main` moves.

```sh
mkdir sales-demo && cd sales-demo
alias featherbi='uvx --from git+https://github.com/legout/featherBI@2aa12ed6ec7543598145a082e21c250b72e6a16c featherbi'
featherbi --version
```

The first run downloads the package; later runs are fast.

## 2. Add some data

Save this as `sales.csv`:

```csv
order_date,region,channel,revenue
2026-01-05,EU,Online,120.50
2026-01-12,EU,Retail,80.00
2026-01-19,US,Online,200.00
2026-02-02,US,Retail,150.25
2026-02-09,EU,Online,310.00
2026-02-16,APAC,Online,95.75
2026-03-03,APAC,Retail,60.00
2026-03-10,US,Online,410.00
2026-03-17,EU,Retail,140.00
2026-03-24,APAC,Online,125.00
```

## 3. Look at it with `profile`

```sh
featherbi profile sales.csv
```

`profile` prints JSON: for each column its type, the share of NULLs, the number of distinct values, the minimum and maximum, and the most frequent text values. You should see `"count": 10`, `order_date` as a `DATE`, and three `region` values (`EU`, `US`, `APAC`). That tells you which columns can be filters and which can be summed.

## 4. Write the config

Save this as `dashboard.yaml`:

```yaml
title: Sales overview
sources:
  sales: { read: "read_csv('sales.csv')" }
dims:
  region: { col: region }
  channel: { col: channel }
date: { col: order_date, default: all }
tiles:
  - id: revenue
    type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - id: by-region
    type: echarts
    preset: bar
    title: Revenue by region
    click: region
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - id: orders
    type: table
    title: Orders
    source: sales
    columns: [order_date, region, channel, revenue]
```

What each part does:

- `sources` names a table, `sales`, read at build time with a DuckDB expression. Paths are relative to the config file.
- `dims` and `date` declare which columns viewers can filter on.
- Each tile has SQL over the source tables. `{{filters:sales}}` is where the page puts the viewer's active filters. Leave it out and the tile ignores the filters.
- `click: region` lets a click on a bar set the region filter.

## 5. Build

```sh
featherbi build dashboard.yaml
```

The command checks every tile's SQL against your data and then writes `dist/sales-overview.html` (the file name comes from the title).

## 6. Open the page

Double-click `dist/sales-overview.html`, or open it from the terminal. You should see:

- **Revenue** of **$1,691.50**.
- A bar chart with APAC, EU and US.
- The ten orders in a table.
- A filter panel with Region, Channel and a date range.

## 7. Use the filters

1. Choose **EU** in the Region filter. Revenue becomes **$650.50** and the table shows four rows.
2. Click the **US** bar. The Region filter is now US only, and Revenue shows **$760.25**.
3. Press **Reset** to clear everything.

The link in the address bar holds the filter state, so you can bookmark or send a filtered view.

## 8. Change something and rebuild

`serve` rebuilds on every save and serves the page on `127.0.0.1`:

```sh
featherbi serve dashboard.yaml
```

Open the address it prints, then add `subtitle: Q1 2026` under `title:` in `dashboard.yaml`, save, and watch the page reload. Press Ctrl+C when you are done.

## 9. Break it on purpose

Change `SUM(revenue)` in the first tile to `SUM(revenu)` and build again:

```text
featherbi: tile "revenue": SQL failed: Referenced column "revenu" not found in FROM clause!
```

The build names the tile and the problem, and writes nothing. Fix the typo before you go on.

## What you built

A single HTML file with its data inside. The default page loads its JavaScript from a CDN; the next guide shows how to make a page that works with no network.

**Next:** [choose an output mode](../how-to/output-modes.md), then browse the [config reference](../reference/config.md) for more tile types.
