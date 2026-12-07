# Free ECharts tiles

Three `echarts` tiles without a `preset`: the tile's own `option` shapes the chart and `bind` says which result column feeds which role (`x`, `y`, `name`, `value`, `color`, `size`, `lat`, `lon`). The build checks that every bound column is in the result.

```sh
duckdb < make.sql
featherbi build dashboard.yaml
```

| Tile | What to see |
|---|---|
| Revenue by channel | a bar with axes the build adds: Online 1,020, Retail 1,240.50 |
| Revenue by region (click a bar) | click the EU bar: the region filter is set, Revenue shows $850.00 and the hash says `region=EU`; click it again to clear |
| Share by channel | a ring (`pie`): Online and Retail |
| Revenue by state | a map of Germany (`map: germany`, Natural Earth), shaded by revenue: Nordrhein-Westfalen darkest (310.5), Bayern and Hessen next |

Try `bind: {x: channel, y: total}` in the first tile: the build stops with `missing result column "total"`.

`map:` takes `world`, `europe` or `germany`; another name stops the build and lists the three. The data's `name` column must match the geometry's region names (`src/featherbi/assets/maps/README.md`); a region without a row stays empty.
