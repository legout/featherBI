# Spec 0013: selection everywhere — brush, rectangle, lasso, cross-select and zoom on every chart

Status: **draft, revision 2** (2026-12-08): the open questions are answered by the owner (below). Shaped from the owner's direction; not approved. [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) wins where this spec and it disagree, except that the owner has made this feature area a priority: "brush, (cross) select, zoom, rectangle selection are THE killer features — make everything possible that can be done, in ECharts and in Vega-Lite."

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

**Touch:** a one-finger drag does what the toolbar's active tool does (range, rectangle, lasso or zoom box), two fingers zoom and pan, and there is no long-press gesture. A tap acts as a click.

## Non-goals

- Polygon editing after the lasso is drawn; several disjoint spans on one axis (a rectangle or a lasso covers that need).
- Selection on `text`, `kpi`, `pivot` (it has its row clicks) and custom tiles (they call `pick` themselves).
- Sankey and graph charts (custom tiles).

## Acceptance examples (to sharpen before approval)

1. A `bar` of revenue by region with `select: region`. Dragging across EU and US selects both, the KPI shows their sum and the chips read `region: EU`, `region: US`. Clicking the legend entry for a channel adds that channel.
2. A scatter with `select: [temperature, precipitation]` and `lasso: station`. A rectangle sets both ranges, and a lasso around five points sets `station` to those five. The hash carries both, and Reset clears both.
3. A heatmap of weekday × hour. A rectangle over Mon–Fri × 9–17 selects those weekdays and hours.
4. A map of Germany with `select: state`. A lasso across Bavaria and Baden-Württemberg selects both, and Ctrl-click adds Berlin.
5. A Vega-Lite line with `select: {x: date}`. Brushing February sets the page's date range. Changing the date inputs moves the Vega-Lite brush.
6. Two line charts with `zoom: {sync: days}`. Zooming one zooms the other, the hash keeps the window, and a reload restores it with no filter applied.
7. Keyboard: each tool is reachable and named, and a selection can be cleared without a mouse.
8. Every example passes in Chromium and Firefox over `file://`, offline, in all four designs.

## Open questions

None. The owner answered all five on 2026-12-08 (see the decisions at the top). The acceptance examples are still to sharpen before approval.
