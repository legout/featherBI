# Plan 0013: selection everywhere

Status: **approved** (owner, 2026-12-08). Implementation by claude-sonnet-5-5 workers, review by gpt-6.2-astra (owner). Source: [spec 0013](../specs/2026-12-08-0013-selection-everywhere.md), **approved revision 3** (owner, 2026-12-08, merged in #249; epic #248). Planning contract v1; provenance unknown. Capture checkpoint: none needed; the decisions are in the spec and in #248. Authorizes no implementation until the owner approves.

## Goal

Every chart selects, and every selection filters the dashboard: click, multi-click, legend, a range along an axis, a rectangle and a lasso, on all ECharts presets, the free ECharts tile, Vega-Lite and maps. Zoom stays a view, syncs across charts and is kept in the link. The order below delivers a usable feature after every task.

## How we keep this small

The same rules as plan 0012 (ADR 0008):

- One owner, one session, tasks in order. Each task has its own branch and PR on `main`, merged when its CI is green; no stacked chain.
- **Examples are the verification.** Each task extends `examples/selection/` (task 1 creates it) with the spec example it delivers, builds it and drives it in Chromium against the spec's hand figures, and writes what it observed into the PR.
- **New tests only where a later task could break a behavior silently** and no example would show it. These are the selection model's state transitions (task 1) and the hash (tasks 6 and 8). Everything else is checked by the example and by the existing `brush`, `zoom`, `ranges` and `filters-multi` specs, which must stay green unchanged: they are the compatibility proof for `click:` and `brush:`.

## Architecture constraints (from the spec)

- A gesture's result is filter state that already exists: a set on a dimension (spec 0007), a range or `date` (spec 0008), one per axis for a rectangle. The only addition is a key set's link cap (§4).
- What a gesture selects is read from the tile's rows and the chart's coordinate conversion, never from pixels alone.
- A tile is never filtered by its own selection targets (`excluded` in `filters.mjs` already does this for `brush`; it extends to `select`).
- `select:` is the documented key. `click:` and `brush:` normalize to it at build time, with no warning.

## Requirement → task

| Spec | Tasks |
|---|---|
| §1 one selection model, own-target exclusion | 1 |
| §2 click, multi-click, legend | 2 |
| §2 range along one axis on every preset | 3 |
| §2 rectangle (value×value, category×category, mixed) | 4 |
| §2 lasso, §4 key sets and the 200-value link cap | 5 |
| §2 maps | 6 |
| §5 Vega-Lite selections, both ways | 7 |
| §6 zoom everywhere, sync, in the link | 8 |
| §6 touch; §2 toolbar keyboard | 9 |
| §3 `select:` config, docs, skill | 1 (key), 10 (docs) |
| Acceptance 1–9 | 2–9 each deliver theirs; 10 runs all |

## Tasks

### 1. The selection module and `select:` (prefactor, no new gesture)

Make the change easy first. The brush code in `renderer.js` (`brushKind`, `isBrushed`, `inBrush`, `brushSpan`, `clearBrush`, `brushSelection`, `applyBrush`, `mountTools`) is preset-bound through `tile.brush` and `preset.click`. Move it to a selection layer keyed by **targets**: for each tile, `targets = {x, y, color, name, key}`, each a dimension, a range, `date` or absent.

- `validate.py`: `select:` accepts a target name, a two-item list (x, y) or a mapping by role (`x`, `y`, `color`, `name`). `click:` and `brush:` normalize into it, and the build writes the normalized `select` into the page data. The target checks are those of spec 0008 §2: a range needs a numeric axis, `date` a date axis, a dimension an existing column. `brush` together with `click` stays refused.
- `filters.mjs` / `filters.py`: `excluded(tile)` reads `select` (all targets) instead of `brush`.
- `renderer.js`: `selection.js`-style functions inside `renderer.js` (no new file unless it shrinks the renderer): `targetsOf(tile)`, `isSelected(target, value)`, `apply(target, value, mode)` with `mode` replace, toggle or add, and `clear(target)`. `brushSelection` becomes `spanSelection(chart, targets, box)`.
- `examples/selection/`: `make.sql` writing the three fixtures of spec 0013 (the 12 orders, the weather readings, the 16 states), a `dashboard.yaml` with a KPI per fixture, and a README with the hand figures.
- **new-test** `tests/selection.test.mjs` (node:test, pure functions): `click: x`, `brush: date` and `brush: [a, b]` normalize to the same targets as `select:`; `excluded` leaves out every target. The oracle is spec 0013 §3 and spec 0008 §2. A silent change here would break every old config.
- Check: `tests/brush.spec.mjs`, `zoom.spec.mjs`, `ranges.spec.mjs` and `filters-multi.spec.mjs` pass unchanged in Chromium, and `examples/selection` builds.
- Done when the four specs are green and nothing observable has changed.

### 2. Click, multi-click and legend on every chart (spec §2; acceptance 1, click and legend part)

- `renderer.js`: one click handler for presets and free ECharts. Plain click replaces, Ctrl/Cmd toggles, Shift adds. The value comes from the clicked datum's column for the `x` (or `name`) target.
- ECharts legend: `legendselectchanged` is intercepted. A plain click sets the `color` target's set, Ctrl/Cmd adds or removes, and Alt-click hides the series only (ECharts' default). The legend shows the selected entries highlighted and the others dimmed, from the filter state, also after a link or Reset.
- Presets: the clicked value comes from each preset's own `click` columns (all 21 presets have one), as today; free ECharts reads the `x` or `name` binding.
- Example: acceptance 1 on the orders. A click on Online gives 1,020.00. The legend entry EU then gives 360.00, and Alt-click on US hides it with the KPI at 360.00.
- Done when the example shows those figures and the four existing specs stay green.

### 3. Range along one axis on every axis chart (spec §2; acceptance 1 span part, 2)

- `renderer.js`: the span tool on any chart with a category, time or value x axis: `bar`, `hbar` (y is the category axis), `stacked-bar`, `histogram`, `boxplot`, `candlestick`, `waterfall`, `pareto`, `heatmap` (x only), `calendar` (a day span over its cells) and free cartesian ECharts. The toolbar appears on these tiles.
- `validate.py`: the spec 0008 non-goal list shrinks. A span target on a preset without an axis (pie, donut, gauge, funnel, sunburst, treemap, sankey) is refused, naming the tile and the preset.
- Example: acceptance 1, a drag across both channel bars (KPI 2,260.50), and acceptance 2, a February drag on the daily line (KPI 790.00, the date inputs at 2025-02-01 – 2025-02-28, the six days kept and four dimmed).
- Done when both show in `examples/selection`.

### 4. Rectangle (spec §2; acceptance 3 rectangle part, 4)

- `renderer.js`: the Rectangle tool selects on both axes at once: value×value gives two ranges, category×category two sets (heatmap), and mixed gives a set and a range. The scatter's spec 0008 two-target brush becomes a case of this.
- Example: acceptance 3, a rectangle over temperature 10–15 × precipitation 2–8 (Readings 15, two chips, hash `temperature=10..15&precipitation=2..8`), and acceptance 4, a heatmap block Coast–Valley × Mon–Wed (Readings 76, five chips).
- Done when both show.

### 5. Lasso and key sets (spec §2, §4; acceptance 3 lasso part, 5 cap part)

- `renderer.js`: the Lasso tool draws a polygon on the chart's zrender layer. On release it collects the rows whose marks lie inside (point-in-polygon over `convertToPixel` of each datum) and applies the `key` target's set (`lasso: <dim>`, or `select: {key: <dim>}`).
- `filters.mjs`: the hash writes a set only while it has at most 200 values. Past that the state keeps it, the hash leaves that part out, and the chip is marked "not in the link".
- Shell contract: the chip text gains the suffix from the renderer (`view.filters` already paints chip text; no contract change). Check this against `references/shell.md` and stop for the owner if it needs a new field.
- **new-test** in `tests/filters.test.mjs`: a 201-value set is not serialized and a 200-value set is. The oracle is spec 0013 §4; a silent change would break shared links.
- Example: acceptance 3, a lasso around the points below 10 °C giving `station: Peak` (Readings 90), and acceptance 5's 201-point case.
- Done when the lasso works on the scatter and the cap test is green.

### 6. Maps (spec §2; acceptance 5)

- `renderer.js`: on a `map` series, click and Ctrl-click set the `name` target, and rectangle and lasso select the regions whose centroid (from the embedded geometry) lies inside. The selected regions are highlighted, the others dimmed.
- Example: acceptance 5 on the states map. A lasso around Baden-Württemberg and Bayern gives KPI 30, and Ctrl-click on Berlin gives 60.
- Done when the example shows both.

### 7. Vega-Lite selections, both ways (spec §5; acceptance 6)

- `renderer.js`, `mountVega`: read `select` by encoding. If the spec has a selection param on that encoding or field, use it; otherwise add one (`interval` for `x`/`y`, `point` for `color`/`name`).
  - Spec to page: listen to the param's signal and, on release, apply the target (a time interval gives `date`, a numeric one a range, a categorical one a set).
  - Page to spec: on every filter change, set the param's value with `view.signal(...)` and `runAsync()`, without re-embedding.
  - `click:` keeps working.
- `validate.py`: `select` on a `vega` tile accepts the encoding roles. A role whose field is not in the spec's encoding is refused, naming tile and role.
- Example: acceptance 6. Brushing February gives 790.00, typing 2025-01-01 – 2025-02-28 moves the brush (1,490.00), and the spec with its own `pick` param gives 1,020.00 on Online, with no second param in the view (`view.getState()` lists one).
- Done when all three show.

### 8. Zoom everywhere, synchronized, in the link (spec §6; acceptance 7)

- `renderer.js`: zoom (box, slider, Ctrl+wheel, pinch, reset) on every chart with a value or time axis, as in spec 0008 §3. On Vega-Lite it is `bind: scales` added when the spec has none, and on maps ECharts' `roam`. `zoom: {sync: <group>}` forwards the zoomed window to the other charts of the group with the same axis kind, without a feedback loop: the receiving chart applies it silently.
- `filters.mjs`: the hash carries zoom windows under a separate key, `zoom=<group or tile id>:<start>..<end>`, which is never a filter. On a link, an invalid part is dropped. Reset zoom and page Reset clear it.
- Owner clarification (#248): one primary axis per chart is linked (x if eligible, else y), by tile id when standalone; the other axis and map roam stay local; no-hash assertions change only for a zoom entry; no new shell field.
- **new-test** in `tests/filters.test.mjs`: a zoom part round-trips through `serializeHash`/`parseHash`, an invalid one is dropped, and it never appears in the filter state. The oracle is spec 0013 §6.
- Example: acceptance 7. Two weather lines in one sync group: zooming one zooms the other, Readings stays 270, a reload restores both windows, and Reset zoom restores both.
- Done when the example and the test show it.

### 9. Toolbar, keyboard and touch (spec §2, §6; acceptance 8)

- `renderer.js`, `mountTools`: one toolbar for every selectable chart, offering what the chart supports (range, rectangle, lasso, zoom box, reset zoom, clear selection), with names, `aria-pressed` and Tab order. Escape clears the selection in progress, and Clear selection is a button.
- Touch: one finger drags with the active tool, two fingers zoom and pan, a tap is a click. Selection drawing uses Pointer Events, with no extra library. Owner exception (#267, comment 7548592411): the two-finger pan adapter alone uses ECharts' native `touchstart`/`touchmove`/`touchend` at the ECharts event boundary, keeping native pinch; no dependency, shell or link-format change, and no broader touch handlers.
- Example: acceptance 8 in Chromium with touch emulation (`hasTouch`). A one-finger rectangle gives the figures of acceptance 3, and a pinch zooms.
- Done when the example shows it, and `tests/zoom.spec.mjs` stays green.

### 10. Documents and the final verification (acceptance 9)

- `skill/featherbi/references/config.md`: `select:` replaces the `click`/`brush` sections (both keep building), with the forms, the toolbar, `lasso`, `zoom: {sync}` and the link cap. `references/presets.md`: which presets support which forms. Plus `CONTEXT.md` (selection, target, key set), `CHANGELOG.md` and `examples/README.md`.
- **Final verification:** on a fresh build of `examples/selection`, run every spec 0013 acceptance example against its hand figure, once:
  - in Chromium and Firefox over `file://`, and once from an `--offline` build with the network blocked;
  - in all four designs for examples 1, 3, 5 and 6;
  - with `examples/weather` and `fixtures/hand/brush.yaml` behaving as before.
  
  Write the observations into the PR. `npm test` on GitHub is the gate.
- Done when every acceptance example matches its figure.

## Order and parallel work

1 first: everything reads its targets. Then 2, 3 and 4 in that order, because they share the click, span and box code. After 3, the tasks 5 (lasso), 7 (Vega-Lite) and 8 (zoom) touch different code and can run beside each other in separate worktrees. 6 needs 5, 9 needs 3–8, and 10 is last.

## Residual risks

- Point-in-polygon over ECharts' coordinate conversion may be slow on large scatters. This is checked on the 40,320-row `room-sensors` example in task 5, and if it is slower than 200 ms per lasso, it goes to the owner as a known gap, not fixed silently.
- Vega-Lite's signal names for selection params differ between spec forms (single view, layer, concat). Task 7 covers single and layered specs, and composite views are a known gap until a real dashboard needs them.
- The shell contract stays v4, but if the "not in the link" chip mark (task 5) or the zoom reset need a shell field, that is a contract change and goes to the owner first.

## Open with the owner before the start

None.
