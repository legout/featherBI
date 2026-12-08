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

`select: {x: channel, color: region}` on the bar names what a gesture sets. The bar is not filtered by its own selection.

| Gesture | Result |
|---|---|
| click the Online bar | Revenue $1,020.00 (Ctrl/Cmd toggles, Shift adds a channel) |
| then click the EU legend entry | Revenue $360.00: Online EU 100.00 + 120.00 + 140.00 (Ctrl/Cmd toggles, a plain click replaces, also on the only selected entry; clear with Reset or Ctrl/Cmd-click it) |
| Alt-click the US legend entry | hides the US series in this chart only; Revenue and the link stay as they were |
