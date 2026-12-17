# Selection

The example for spec 0013 (selection everywhere): one dashboard with the three fixtures the acceptance examples use. It is a feature example, not a domain. Later tasks add the charts that select on it.

## Gallery snapshot: `vega-gallery.yaml`

    duckdb < make-gallery.sql
    uv run --locked --project ../.. featherbi build vega-gallery.yaml

The linked-selection gallery page uses the frozen UCI Dow Jones snapshot from
Brown, M. (2013), *Dow Jones Index*,
[doi:10.24432/C5788V](https://doi.org/10.24432/C5788V), CC BY 4.0. It contains
750 real weekly OHLCV rows for 30 stocks. The small test fixtures below remain
unchanged so every selection gesture keeps its hand-derived oracle.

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

A drag spans the chart's own axis (the Select range tool, on by default). The tile is not filtered by its own span; it marks it.

| Gesture | Result |
|---|---|
| drag across the Online and Retail bars | channel: Online, Retail; Revenue stays $2,260.50 |
| drag 2025-02-01 to 2025-02-28 on Daily revenue (a time axis) | date inputs 2025-02-01 – 2025-02-28, hash `date=2025-02-01..2025-02-28`, Revenue $790.00; the line keeps all six days and dims the four outside |

`select: [x, y]` makes the drag a Rectangle (the toolbar names it; a single target keeps Select range). Both targets are set when the button is released; the chart keeps all its data and marks the rectangle.

| Gesture | Result |
|---|---|
| Rectangle over temperature 10–15 × precipitation 2–8 on the scatter | Readings 15, chips `temperature: 10 – 15` and `precipitation: 2 – 8`, hash `temperature=10..15&precipitation=2..8` |
| Rectangle over Coast and Valley × Mon–Wed on the heatmap | Readings 76, chips `station: Coast`, `station: Valley`, `weekday: Mon`, `weekday: Tue`, `weekday: Wed` |
| Rectangle over Coast and Peak × precipitation 3–8 on the free chart (a set × a range) | Readings 30, chips `station: Coast`, `station: Peak`, `precipitation: 3 – 8` |

Rain falls on days d = 5, 11, …, 89 of each station (15 days) at 4 mm (Coast), 2 mm (Valley), 8 mm (Peak); temperature is the station's base (10, 14, 2) + d mod 10.

- 10–15 °C × 2–8 mm: Coast 9 (10 + d mod 10 ≤ 15), Valley 3 (14 + d mod 10 ≤ 15), Peak 3 (2 + d mod 10 ≥ 10) = 15.
- Heatmap: 2025-01-01 is a Wednesday, so each station has 38 readings on Mon, Tue and Wed over 90 days; Coast + Valley = 76.
- Mixed: Coast's 15 rainy readings (4 mm) and Peak's 15 (8 mm) lie in 3–8 mm; Valley (2 mm) and dry days do not: 30.

`lasso: <dim>` (or `select: {key: <dim>}`) adds the Lasso tool: on release, the dimension's values of the marks inside the polygon become its set. The scatter keeps all its points and dims the other keys.

| Gesture | Result |
|---|---|
| Lasso around every point below 10 °C on the scatter | chip `station: Peak`, Readings 90 (all of them are Peak's, and the lasso selects keys, not the points under it) |
| Lasso around all of Points by id | Points 201, 201 chips `id: p000` … (one per value), no `id` in the hash and the notice “Not in the link: id (201 values).”; 200 or fewer ids are in the link |

`select: state` on a free `map` series binds the `name` target. Click replaces, Ctrl/Cmd-click toggles; the map keeps every region, outlines the selected ones and dims the rest. Its toolbar offers Rectangle and Lasso (roam as configured stays while neither is chosen): on release the regions whose centroid (area-weighted mean of the embedded geometry's outer rings) lies inside become the `state` set.

| Gesture | Result |
|---|---|
| Lasso around Baden-Württemberg (9.05, 48.54) and Bayern (11.41, 48.94) | State revenue 30 (10 + 20), chips `state: Baden-Württemberg`, `state: Bayern`, hash `state=Baden-Württemberg&state=Bayern` |
| then Ctrl-click Berlin | State revenue 60 (+ 30) |
| Rectangle from (10.5 °E, 52.2 °N) to (13.8 °E, 50.5 °N) | Sachsen (13.35, 51.04), Sachsen-Anhalt (11.7, 52.0), Thüringen (11.02, 50.9): 130 + 140 + 160 = 430 (Berlin and Brandenburg lie north of 52.2) |

`zoom: {sync: <group>}` puts charts with the same kind of primary axis (x when it is a date or a number, otherwise y) in one zoom group. Zoom is a view, not a filter: Readings and the filter chips stay as they are, and nothing is queried. A chart without a group links its window by its `id` (`zoom=temperatures:…`). The other axis, and a map's roam, stay local.

| Gesture | Result |
|---|---|
| Zoom box on Daily temperatures over 2025-02-01 – 2025-02-28 | Daily rainfall shows the same 28 days, Readings stays 270, hash `zoom=days:2025-02-01..2025-02-28` and nothing else |
| reload that link | both lines open on February |
| Reset zoom on either line, or the page's Reset | both lines show all 90 days, the hash has no `zoom` |

Every selecting chart has a named “Chart actions” group in its tile header: the tools the chart really supports (`aria-pressed` marks the active tool only), Reset zoom (view only) and Clear selection. Click- or legend-only charts and Vega-Lite tiles get Clear selection alone. Clear removes only what the chart's own targets set, then focus moves to another control of the group.

With touch (Chromium `hasTouch`, 390 px wide):

| Gesture | Result |
|---|---|
| one finger drags 10–15 °C × 2–8 mm on the scatter (Rectangle is on) | applied once on release: Readings 15, chips `temperature: 10 – 15`, `precipitation: 2 – 8`, hash `temperature=10..15&precipitation=2..8` |
| Escape during a drag | the shape disappears, the release changes nothing, the next drag works; a committed selection stays |
| Tab to Clear selection, Enter | Readings 270, no hash, the button switches off and focus stays in the group |
| two fingers pinch or move | the window changes, Readings stays 270 and the hash has no `temperature`; the first finger's drag is dropped, not completed |
| tap the Online bar | the click: Revenue $1,020.00, hash `channel=Online` |
