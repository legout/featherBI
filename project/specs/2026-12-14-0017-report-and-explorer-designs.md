# Spec 0017: `report` and `explorer` designs

Status: **approved**, revision 1 (owner, 2026-12-14: "ja. die spec passt"). Owner request (2026-12-14): "report und explorer auf jeden Fall dazu" — two built-in designs for data apps that should not look like a dashboard.
Builds on: [spec 0006](2026-11-28-0006-dashboard-designs.md) (designs, tile size), [spec 0012](2026-12-05-0012-interactive-dashboards.md) and [spec 0014](2026-12-09-0014-query-workspace.md) (Query panel and placement), [spec 0016](2026-12-11-0016-page-chrome.md) (header, side panels).
Architecture: [ADR 0004](../adr/0004-built-in-dashboard-designs.md) (built-in designs selected by name); no amendment needed: two more names in the same list. Shell contract unchanged (`shell: 6`): a design is a layout of the default shell, `page.design` already carries the name to other shells.

## Goal

Two kinds of page that are not a KPI board:

- **`report`**: a page that reads like a document. Prose (text tiles) and charts alternate in one column in config order; filters stay out of the way; it prints cleanly. For a weekly or monthly report, often with Open data.
- **`explorer`**: a page for looking things up and browsing rows. The table and the Query panel are the main surface; KPIs and charts are small aids around them.

Both reuse every existing tile type, filter, section and the Query panel; only the layout and density change.

## Scope

### 1. Selection

- `design` accepts `report` and `explorer` in addition to the four of spec 0006. An unknown value still stops the build and now lists six names.
- `--shell` keeps precedence; another shell receives the name as `page.design` (spec 0006 §1).
- A `theme` keeps owning colours, font and logo; both designs use the theme's tokens as `classic-bi` does (no own palette or font).

### 2. `report`

- **One reading column.** All tiles stand in one column in config order, at a readable width (text at most about 72 characters per line; charts and tables may use a wider column, up to the page width minus margins). `size` changes only height: `large` is a taller chart; `small` KPIs of one group stand together in one row above the group's next non-KPI tile, as a "key figures" line, not as cards.
- **Text tiles** are body text at reading size (larger than the 14 px of a dashboard card), without a card frame; headings in their Markdown become the page's outline.
- **Charts and tables** sit without card chrome: a title, the figure, its toolbar on hover/focus as today; no shadow, no frame, a hairline rule may separate them.
- **Filters** are one compact line under the header: one control per dimension and range, From/To, and the active-filter chips; Reset at its end. Below `lg` it is the `Filters` disclosure as in every design.
- **Sections** with `layout: stack` are chapters: the section title is a heading in the column, and the section rail becomes a table of contents at the left from `xl` (hidden below). With `layout: tabs` the tabs stand above the column.
- **Header**: title, subtitle and the data status line (`header.status: line` is the report's default when the config sets no `header.status`).
- **Print**: printing the page (Ctrl+P) shows the header, the active filters as text, and every tile of the open section or tab, each chart at its drawn size, without the filter controls, toolbar buttons, Query launcher, theme toggle or side panels; a tile does not split across pages where it fits on one.

### 3. `explorer`

- **Main surface.** The first `table` tile of the open group (in config order) takes the full width and the remaining height of the viewport (at least 28rem), its rows scrolling inside it. Without a `table` tile the layout is `classic-bi`'s canvas with the Query panel open (below).
- **Aids.** KPIs stand as one compact row of figures above the main table; other tiles (charts, pivots, text, a second table) stand in a row of `medium`/`small` cards below it, in config order. `size: wide`/`large` on a non-main tile makes it full width below the main table.
- **Filters** are a panel on the left (as `market-desk`'s rail), open by default on desktop, collapsible (spec 0016 §2); the active-filter chips stand above the main table.
- **Query**: unless the config sets `query`, its placement is `dock` and the pane is **open on load** on desktop widths (`lg` and up) beside the main table; the viewer can close and maximize it as in spec 0014. `query: tab` and `query: false` work as elsewhere. An explicit `query: dock` also opens on load in this design.
- **Density**: rows and controls use the compact sizes (`table-sm`, `btn-sm`, `select-sm`); the table shows more rows per screen than in `classic-bi`.

### 4. Common

- Narrow screens (below `lg`): both designs stack in config order under the `Filters` disclosure, like every design (spec 0006 §4); `explorer`'s Query pane is the full-width view with **Back**.
- Every Floor rule of ADR 0007 holds: WCAG 2.2 AA, visible focus, no horizontal scroll at 320 px or doubled text, reduced motion, tile order as configured, no state by colour alone.
- Keep as tile, Open data, cross-filtering, selection, zoom, Download and the URL hash behave as in every design.
- The skill's brainstorming mode offers `report` when the request says report, Bericht, weekly/monthly summary or narrative, and `explorer` when it says look up, browse, search, find rows or audit; `classic-bi` stays the default.

## Non-goals

- New tile types, parameters or controls (spec 0018 candidate), editing, saved views.
- Pagination of a report into fixed pages, a PDF export command, page headers/footers in print.
- A per-tile choice of the main table (`explorer` takes the first `table`); a design-specific palette or font.
- Changing `classic-bi`, `market-desk`, `timetable-board` or `visible-grid`.

## Acceptance examples

1. **Validation.** `design: magazine` stops the build naming `design` and listing the six values; no HTML is written. `design: report` and `design: explorer` build the hand fixture.
2. **Report reading order.** A report config (hand fixture: text tile, KPI Revenue, bar chart, text tile, table) at 1440×900: the tiles appear top to bottom in config order in one column; the text column is at most 72ch wide; no tile has a card shadow or frame; Revenue shows `$2,260.50`; clicking EU in the bar shows `$850.00` and a chip; Reset returns `$2,260.50`.
3. **Report sections.** The hand `sections.yaml` with `design: report`, `layout: stack` at 1440×900: section titles are headings in the column and a table of contents lists them at the left; activating an entry scrolls to its section; at 1024×768 the contents list is hidden and the sections are still headings.
4. **Report print.** Print emulation (`page.emulateMedia({ media: "print" })`) of example 2: the filter controls, Query launcher, theme toggle and toolbars are not displayed; the active filter after the EU click is visible as text; every tile is displayed.
5. **Explorer main table.** An explorer config (hand fixture: KPI Revenue, table of `sales`, bar chart) at 1440×900: the table spans the content width, its top is in the first viewport, it is at least 28rem high and scrolls inside; the KPI row is above it and the chart below; the filter panel is open on the left.
6. **Explorer Query open on load.** Example 5 without `query` at 1440×900: the Query pane is open beside the table after load, the dashboard part keeps the table; closing it with **Close** returns focus to the Query launcher; with `query: tab` the dashboard shows and Query is a tab; with `query: false` there is no launcher.
7. **Responsive.** Both designs at 390×844 and at 320 px with 200 % text: tile order kept, no horizontal overflow, all filters reachable through the disclosure, explorer's Query reachable through its launcher.
8. **Shell precedence.** `design: explorer` built with `--shell tests/fixtures/plain-shell.js` uses the plain shell, which receives `page.design = "explorer"`.
9. **Offline.** Each design built with `--offline` opens with every non-`file:` request blocked in Chrome and Firefox, 0 console errors; example 2's journey passes for `report`, example 5's for `explorer`.
10. **Theme.** `theme: corporate` with each design uses the corporate tokens and keeps the design's layout.

## Capture checkpoint

- **Vocabulary:** extend **Design** in `CONTEXT.md` to six names; add one line each for `report` and `explorer` on approval.
- **Decision:** within ADR 0004 (built-in designs by name); no new ADR.
- **Docs:** `references/config.md` (`design` row), `references/brainstorm.md` (when to offer which), CHANGELOG.
- **Uncertainty:** the exact visual tokens (type scale of report text, explorer density) are design work in the implementation, judged against ADR 0007's tiers; print fidelity of ECharts canvases is checked in example 4 by emulation only, not on paper.
