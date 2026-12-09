# Spec 0013: selection everywhere — brush, rectangle, lasso, cross-select and zoom on every chart

Status: **approved, revision 3** (owner, 2026-12-08). The open questions are answered by the owner, and the acceptance examples carry hand-derived figures. Shaped from the owner's direction; not approved. [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) wins where this spec and it disagree, except that the owner has made this feature area a priority: "brush, (cross) select, zoom, rectangle selection are THE killer features — make everything possible that can be done, in ECharts and in Vega-Lite."

Owner decisions (2026-12-08):
- Every selection form filters the dashboard: a range along one axis, a rectangle, a lasso, and multi-click and legend clicks.
- On every chart: all ECharts presets, the free ECharts tile, the Vega-Lite tile and maps.
- Zoom stays a view, not a filter. It may also pull other charts along the same axis and is kept in the URL.
- A legend click filters by default.
- A key set (lasso, map regions) goes into the link up to 200 values.
- `select:` is the one documented key; `click` and `brush` keep building silently.
- On touch, a drag does what the active toolbar tool does, and two fingers zoom and pan; there is no long-press.
- A Vega-Lite spec's own selection `params` take precedence over `select`.

Builds on spec 0007 (value sets), spec 0008 (brush, range filters, zoom, toolbar) and spec 0012 (free ECharts, Vega-Lite, maps). Their behavior stays; this spec widens where it applies.

## 1. One selection model

A selection a user draws or clicks becomes page filter state. That state is a **set** on a dimension (spec 0007), a **range** (spec 0008, `date` or a declared range), or one of each per axis for a rectangle. Nothing new is added to the filter state except §4 (a key set), and all of it reaches every other tile, the chips, the URL hash and Reset as today.

What a gesture selects comes from the marks under it, read from the tile's rows, never from pixels. A category axis selects the categories it covers, a value or time axis selects the span, and a lasso selects the rows whose marks are inside.

A tile is never filtered by its own selection (spec 0008's implicit `exclude`). It shows its full data with the selected part marked and the rest dimmed.

## 2. Forms

- **Click and multi-click:** a mark selects its key; Ctrl/Cmd toggles; Shift adds. This already holds for presets with `click` and for Vega-Lite; it becomes uniform on every chart.
- **Legend:** clicking a legend entry selects that series value as a dimension's set, and Ctrl/Cmd adds or removes. This is the default. Alt-click hides the series in that chart only, without filtering, as ECharts' own legend does.
- **Range along one axis:** what spec 0008 does today on `line`, `area` and `scatter`, extended to every chart with a category, time or value axis: `bar` (a category span), `boxplot`, `candlestick` (a date span), `heatmap` (one axis), `calendar` (a day span), free cartesian ECharts and Vega-Lite `x`.
- **Rectangle:** two axes at once. Value×value sets two ranges, as spec 0008's two-target scatter does. Category×category sets two sets (a heatmap block), and category×value sets a set and a range.
- **Lasso:** a free shape around marks. It selects the key set of the marks inside (§4), which works on any chart whose marks carry a key, scatter and maps above all.
- **Maps:** click, rectangle and lasso select regions as a set on the dimension bound to `name`.

The chart toolbar (spec 0008 §4) offers the tools each chart supports: Select range, Rectangle, Lasso, Zoom box, Reset zoom and Clear selection, with keyboard access and names.

## 3. Config

```yaml
- type: echarts
  preset: bar
  select: region            # a dimension: clicks, legend and a span select a set of x values
- type: echarts
  preset: scatter
  select: [temperature, precipitation]   # two ranges: a span, a rectangle
  lasso: customer           # optional: a lasso selects a key set (§4)
- type: vega
  spec: {...}
  select: {x: date, color: region}       # which encoding feeds which filter
```

`select` is the one key the documentation and the skill name. `click` and `brush` keep building with the same meaning and no warning, so existing configs stay valid. It names, per axis or encoding, the dimension, the range or `date` that a gesture sets. The build checks each target the way spec 0008 §2 does: a range needs a numeric axis, `date` a date axis, and a dimension needs a column of that name.

## 4. Key sets (lasso, map regions)

A lasso or a map selection may pick values that are not one contiguous span, such as some customers on a scatter or some states on a map. These become a set on a declared dimension, the key named by `lasso:` or by the map's `name`. Large sets are fine in the filter state. The hash stores a set of up to 200 values as spec 0007 does. Past 200 the selection stays active on the page, but the link does not carry it, and the chip says so ("not in the link").

## 5. Vega-Lite

When the spec already has its own selection `params`, they take precedence: the page links each one to the `select` target of the encoding or field it selects, and creates no second one. The page reads Vega-Lite's own selection parameters (`params` with `select: interval | point`, legend bindings) and maps them to the filter targets in `select`. An interval on `x` sets a range or a set, and a point on `color` sets a set. When the filter state changes elsewhere, the page writes it back into the selection, so the chart shows it. A spec with no matching selection param gets one from `select`. Vega-Lite's `bind: scales` (zoom) stays a view (§6).

## 6. Zoom

Zoom stays a view on every chart with a value or time axis, including Vega-Lite (`bind: scales`) and maps (roam). New:

- **Synchronized zoom:** `zoom: {sync: <group>}` makes charts that share the group and the same axis kind pull each other along.
- **In the URL:** the zoomed windows are kept in the hash under a separate key, and they are not filters. A link restores the view, and an invalid part is dropped.

Reset zoom and the page's Reset clear it, as today.

**Owner clarification (task 8, #248):** a chart links one primary value or time axis, x when eligible, otherwise y; a standalone chart links by its tile id (`zoom=<id>:<start>..<end>`), a group by its name. The other axis and a map's roam stay local: they are neither in the link nor synchronized. The earlier no-hash assertions change only for such a zoom entry; filters, KPIs, queries and selections are unchanged, and there is no new shell v4 field. A group holding both a date and a number window keeps one `zoom=<group>:…` part per kind, told apart by their endpoints. Only `zoom=<key>:<start>..<end>` with a literal colon and a declared key is a viewport; any other `zoom` part (an escaped colon, an unknown key, an invalid window) stays an ordinary filter value of a dimension or range named `zoom`. Plain wheel scrolls the page; Ctrl/Cmd wheel zooms.

**Touch:** a one-finger drag does what the toolbar's active tool does (range, rectangle, lasso or zoom box), two fingers zoom and pan, and there is no long-press gesture. A tap acts as a click. Selection drawing uses Pointer Events; the two-finger pan on an ECharts plot is an adapter on ECharts' own touch events at the library boundary that keeps its native pinch (owner exception, #267; no dependency, shell or link change).

## Non-goals

- Polygon editing after the lasso is drawn; several disjoint spans on one axis (a rectangle or a lasso covers that need).
- Selection on `text`, `kpi`, `pivot` (it has its row clicks) and custom tiles (they call `pick` themselves).
- Sankey and graph charts (custom tiles).

## Acceptance examples

Hand data, so every figure can be recomputed. **Orders** is the twelve-row fixture of `examples/free-echarts` (EU 850.00 + US 1,410.50 = 2,260.50; Online 1,020.00, Retail 1,240.50; February 790.00). **Weather** is `examples/weather` (270 readings, 3 stations × 90 days from 2025-01-01, `temp_c` and `precip_mm`). **States** is one hand row per German state, `revenue` = 10 × its alphabetical position (Baden-Württemberg 10, Bayern 20, Berlin 30 … Thüringen 160; 1,360 in total). Each example has a Revenue or Readings KPI that follows the filters.

1. **Bar span, legend, multi-click (ECharts preset).** A `bar` of Orders' revenue by channel with `select: channel`, a stacked series per region, and a legend.
   - A drag across both bars selects Online and Retail, and the KPI stays 2,260.50.
   - A click on the Online bar selects only Online: KPI 1,020.00, chip `channel: Online`, hash `channel=Online`.
   - A click on the legend entry EU adds `region: EU`: KPI 360.00. Alt-click on US only hides the US series, and the KPI stays 360.00.
2. **Date span on a line (ECharts preset).** A `line` of Orders' daily revenue with `select: date`. A drag from 2025-02-01 to 2025-02-28 sets the date inputs to those days: KPI 790.00, hash `date=2025-02-01..2025-02-28`. The line itself keeps all six days (two in February) and dims the four outside it.
3. **Rectangle and lasso (ECharts scatter).** A scatter of Weather `temp_c` × `precip_mm` with `select: [temperature, precipitation]` (ranges on both columns) and `lasso: station`.
   - A rectangle over temperature 10–15 and precipitation 2–8 sets both ranges: Readings 15, two chips, hash `temperature=10..15&precipitation=2..8`.
   - Reset clears both. A lasso around every point below 10 °C (all are Peak's) sets `station: Peak`, the one key inside: Readings 90, as Peak has 90 readings. The lasso selects keys, not the readings under it.
4. **Heatmap block (category × category).** A `heatmap` of Weather station × weekday with `select: [station, weekday]`. A rectangle over Coast–Valley × Mon–Wed sets both sets: Readings 76, chips `station: Coast`, `station: Valley`, `weekday: Mon`, `weekday: Tue`, `weekday: Wed`.
5. **Map (free ECharts).** A `germany` map of States with `select: state`.
   - A lasso around Baden-Württemberg and Bayern selects both: KPI 30.
   - Ctrl-click on Berlin adds it: KPI 60.
   - A key set of more than 200 values (a second fixture with 201 `id` points on a scatter, lassoed all at once) stays applied on the page, its chip says "not in the link", and the hash carries no `id` part.
6. **Vega-Lite, both ways.** A Vega-Lite line of Orders' daily revenue with `select: {x: date}`.
   - Brushing 2025-02-01 to 2025-02-28 sets the date inputs: KPI 790.00.
   - Typing 2025-01-01 to 2025-02-28 into the date inputs moves the Vega-Lite brush to that span: KPI 1,490.00.
   - A second Vega-Lite spec with its own `params: [{name: pick, select: {type: point, fields: [channel]}}]` and `select: {color: channel}` uses `pick`: a click on Online gives KPI 1,020.00, and the page adds no second selection.
7. **Synchronized zoom, in the link.** Two Weather lines (daily mean `temp_c`, daily `precip_mm`) with `zoom: {sync: days}`.
   - Zooming the first to 2025-02-01 – 2025-02-28 zooms the second to the same window. Readings stays 270, because zoom is not a filter.
   - The hash gains a zoom part, a reload restores both windows, and Reset zoom on either restores both.
8. **Keyboard and touch.** Each toolbar tool (range, rectangle, lasso, zoom box, reset zoom, clear selection) is reachable by Tab, named, and shows `aria-pressed`. Clear selection works from the keyboard. With touch emulation, a one-finger drag with the rectangle tool sets the same two ranges as example 3, and a two-finger pinch zooms.
9. **Everywhere.** Examples 1, 3, 5 and 6 pass in Chromium and Firefox over `file://`, from an `--offline` build with the network blocked, in all four designs. An existing config with `click:` and `brush:` (`examples/weather`, `fixtures/hand/brush.yaml`) builds and behaves as before.

## Open questions

None. The owner answered all five on 2026-12-08 (see the decisions at the top), and the acceptance examples carry hand-derived figures (revision 3). Approved 2026-12-08.
