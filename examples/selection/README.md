# Selection

The example for spec 0013 (selection everywhere): one dashboard with the three fixtures the acceptance examples use. It is a feature example, not a domain. Later tasks add the charts that select on it.

```sh
duckdb < make.sql
featherbi build dashboard.yaml
```

| Tile | Shown | Derivation |
|---|---|---|
| Revenue | $2,260.50 | the twelve orders: EU 850.00 + US 1,410.50 (Online 1,020.00, Retail 1,240.50; February 790.00) |
| Readings | 270 | three stations × 90 days from 2025-01-01 |
| State revenue | 1,360 | sixteen states, revenue 10 × alphabetical position: 10 × (1 + … + 16) = 1,360 |

`select: channel` on the bar names what a click sets: a click on Online gives Revenue $1,020.00. The bar is not filtered by its own selection.
