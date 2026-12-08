# Selection in Vega-Lite

`vega.yaml` is the Vega-Lite half of spec 0013 §5, over the same `make.sql` as the rest of this example.

```sh
duckdb < make.sql
featherbi build vega.yaml
```

`select` maps an encoding (`x`, `y`, `color`) of a single or layered spec to the filter a selection sets. The page reads the field from that encoding.

- A selection parameter of the spec's own (`params`, `point` or `interval`) that names the encoding or its field is the one used; the page adds none. Otherwise the page adds one (`featherbi_<role>`). `bind: scales` (zoom) is view state and is never linked.
- A drag applies once, when the button is released; a point selection applies at once. Typing in the filter inputs, Reset or a restored link updates the same view's selection without drawing the chart again.
- A `select` naming an encoding the spec lacks (or a `click` next to it) is a build error naming the tile. Concat, facet and repeat specs are not covered.
- `click:` keeps its meaning (see `examples/vega-lite`).

| Gesture | Result |
|---|---|
| drag February on Daily revenue (UTC time axis) | date inputs 2025-02-01 – 2025-02-28, Revenue $790.00 (Feb 10: 340, Feb 25: 450) |
| type 2025-01-01 – 2025-02-28 into the date inputs | the brush widens to that span, Revenue $1,490.00 (+ Jan 5: 300, Jan 20: 400) |
| click the Online bar (the spec's own `pick`) | `channel: Online`, Revenue $1,020.00 (100 + 200 + 120 + 220 + 140 + 240), one selection parameter |
