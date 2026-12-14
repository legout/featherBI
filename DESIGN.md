# featherBI design

The built dashboard is an **Operate** surface: earned familiarity, standard controls, and a visual world that lends only type, palette, density and one signature move. A **design** ([spec 0006](project/specs/2026-11-28-0006-dashboard-designs.md), [ADR 0004](project/adr/0004-built-in-dashboard-designs.md)) owns the layout, navigation placement, density, tile proportions and that one signature treatment; a **theme** ([spec 0003](project/specs/2026-11-26-0003-themes.md)) replaces a design's colours, corners and font and keeps the layout. This file records the four designs as built (`src/featherbi/assets/shell.js`, `tools/app.css`, `src/featherbi/assets/renderer.js`), the Floor every change holds and the decisions that stand. The tiers are [ADR 0007](project/adr/0007-ui-craft-rules.md); the rules for a worker are in `AGENTS.md`.

## What the designs share

- **Palette.** Chart series take the theme's `primary`, `accent`, `success`, `warning`, `secondary`, `error` and `info` hues at one lightness per scheme (0.52 light, 0.75 dark), so each stands out from the surface; a theme file's `palette` replaces them. Axis lines and muted text are `base-content` at 18 % and 75 % on `base-100`. Buttons and chips are neutral; `primary` is the first series and the colour of selection (the KPI sparkline, the brush band, the zoom window). A text pair below 4.5:1 and a `palette` entry below 3:1 on `base-100` draw a build warning (spec 0003 r3, [spec 0011](project/specs/2026-12-02-0011-ui-craft-from-design-skill-review.md) §5).
- **Motion character.** Still on arrival: a chart's first painted frame is its final frame. By default, a chart's transitions after a data update (a filter change, Reset, a tab opening) take at most 250 ms from the moment the chart applies its new data. Under `prefers-reduced-motion: reduce` nothing animates. A tile's own `option` may set `animationDuration` or `animationDurationUpdate` (spec 0011 §4). No design adds motion; the page's other transitions are DaisyUI's control states.
- **Numerals.** KPI values and Δ are tabular; a Δ is neutral text, never a colour alone.
- **Fonts** are system stacks, so the page stays one file. Each design ships a light and a dark scheme.

## classic-bi (the default)

Header, a section rail on the left when the config has sections, the tile canvas, and the filters in a panel docked on the right.

- **Type voice.** The system sans stack, quiet: a semibold title and section headings with tight tracking, small muted card titles, the KPI figure at 2 rem and weight 800.
- **Palette discipline.** DaisyUI winter (light) and night (dark), as [`src/featherbi/themes/default.yaml`](src/featherbi/themes/default.yaml): white and cool grey surfaces, slate ink, one blue primary, white on primary (4.7:1); in dark a deep blue-slate ground with a sky primary.
- **Corners.** Rounded: boxes 1 rem, fields 0.5 rem, selectors 1 rem.
- **Signature move.** The rounded card with a soft shadow: every tile, the KPI and the header sit as cards on the page ground.
- **Motion character.** The shared one; nothing of its own.

## market-desk

A market page: the filters in a rail on the left, the tiles in the middle, the active filters and the header line in a context rail on the right; tables are compact, because a ranked table is read from its top.

- **Type voice.** A serif throughout, Charter, with lining numerals: bold headings (title 1.5 rem, section heading 1.25 rem, card title 1 rem) and the KPI figure at 2.25 rem.
- **Palette discipline.** Ink on paper: cream surfaces (`#fbf3ec`, `#f4e7dc`, `#d8c3b2`), slate ink `#1f2933` for text and rules, teal primary `#0b6b6f`, a brown secondary and a vermilion accent `#c2412d`; in dark a `#231e1a` ground with teal `#5cc2c5` and coral `#f08a72`.
- **Corners.** Square: boxes, fields and selectors at 0.
- **Signature move.** The ink-ruled block: a 2 px ink rule closes the top of every tile, solid when the tile has settled, dashed while it loads, and doubled around a filter control and a chip that is set. The header and the open section tab carry the same rule.
- **Motion character.** The shared one; the rule states a change by switching its line style, not by animating.

## timetable-board

One top bar holds the header and the filters and closes with a 4 px ink rule; below it are the section rail on the left and the board.

- **Type voice.** Helvetica Neue, bold at every level: title 1.25 rem before a small accent square, section heading 1.125 rem, card title 0.875 rem with a rule under it; the KPI figure at 2.25 rem, flush right.
- **Palette discipline.** A white board with warm grey `#f7f7f2` and cool grey lines `#d8dbd6`, near-black ink `#18191b`, a petrol-blue primary `#176b87` and one signal red `#d52b1e` as the accent, which marks the title and nothing else; in dark a `#1b1c1e` board with `#6fc3de` and `#ff6b5e`.
- **Corners.** Boxes square; fields and selectors at 2 px.
- **Signature move.** The timetable row: each KPI is a row, label left and figure right, closed by a hairline, under a 2 px ink rule across the row; the open section tab is a filled ink block.
- **Motion character.** The shared one; nothing of its own.

## visible-grid

The layout grid drawn: the filters in a column on the left, the title on one filled plane, large KPI cells, tiles flush in their grid spans.

- **Type voice.** A condensed sans (Bahnschrift, DIN Alternate, Avenir Next Condensed, Roboto Condensed), bold at every level: title 1.5 rem on the filled plane, section heading 1.125 rem, rail items and card titles 0.875 rem; the KPI figure at 2.25 rem with tight tracking.
- **Palette discipline.** White, a cool grey-blue `#e8edf5` and `#b4bfd0` for the lines, black ink `#111111`, a blue primary `#1f5eff` that fills the title plane and a green accent `#0a8f6c`; in dark a `#14171c` board with `#8fb0ff` and `#4fd3ad`.
- **Corners.** Square everywhere.
- **Signature move.** The drawn grid: every part is a cell with a hairline around it, flush with its neighbours at 1 px gaps; the KPI and tile grids draw their 12 columns in the gaps; the open tab is filled with ink.
- **Motion character.** The shared one; nothing of its own.

## report

A document, not a board ([spec 0017](project/specs/2026-12-14-0017-report-and-explorer-designs.md) §2): one reading column in config order on the tile surface, the filters in one line under the header.

- **Type voice.** The default theme's sans. Text tiles are body copy at 1.125 rem with a relaxed line height and at most 72 characters a line; headings inside them 1.25 rem bold; section headings 1.5 rem bold; chart and table titles 1 rem semibold; the KPI figure 1.875 rem semibold.
- **Palette discipline.** The default theme's colours, no palette of its own: the whole page stands on `base-100`, with `base-300` hairlines.
- **Corners.** The theme's.
- **Signature move.** No cards: a figure is its title and its content, a run of KPIs is one line of figures between two hairlines, and the contents list of a stacked report hangs in the left margin from `xl`, so header, filters and column share one left edge.
- **Print.** The controls, toolbars and the contents list are not printed; the active filters stay as their chips; a tile does not split across pages where it fits on one.
- **Motion character.** The shared one; nothing of its own.

## explorer

For looking things up ([spec 0017](project/specs/2026-12-14-0017-report-and-explorer-designs.md) §3): the table is the page.

- **Type voice.** The default theme's sans; table rows at 0.8125 rem with tight padding, KPI figures at 1.5 rem.
- **Palette discipline.** The default theme's colours.
- **Corners.** The theme's.
- **Signature move.** The first table of each group fills the width and the height of the window (at least 28rem) between a compact KPI row and the other tiles; the Query pane is docked open beside it on load, and the filter panel stays open beside the dock.
- **Motion character.** The shared one; nothing of its own.

## Floor (never waived)

WCAG 2.2 A and AA, including a single-pointer path for every drag; one self-contained file; no horizontal scroll at 320 px or at doubled text; visible focus; reduced motion; no state by colour alone; tile order as configured within each group and in full on narrow screens.

## Deliberate decisions

Each breaks a rule in at least one design collection and stays until the owner changes it (ADR 0007 §2).

- **The header line**, `Data as of … · Period … · Source …`, with middle dots ([spec 0005](project/specs/2026-11-26-0005-tables-locale-sections-shell.md) §4): three build-time facts in one caption.
- **The KPI tile**, label above a large figure (label left, figure right in timetable-board): the category's native unit.
- **The `pie`, `donut` and `gauge` presets**: category conventions; the playbook carries their *avoid when* rules (spec 0011 §1).
- **The `pareto` preset's second axis** (0–100 %): the second axis is the Pareto.
- **market-desk's paper palette**, which the design detector flags as `cream-palette`: the design stays (ADR 0007).
