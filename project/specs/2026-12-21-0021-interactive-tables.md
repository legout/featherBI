# Spec 0021: Interactive DuckDB-backed tables, Query schema browser and Pivot upgrade

Status: **approved**, revision 1 (owner, 2026-12-21: "Freigabe", together with [ADR 0011](../adr/0011-unified-duckdb-tables-on-tanstack-table-core.md) and [plan 0021](../plans/2026-12-21-0021-interactive-tables.md)).
Owner shaping choices (2026-12-21): `@tanstack/table-core` (replacing Tabulator + Grid.js); tables before chart interaction; pagination as default; column summaries on by default in `explorer` & Query panel and toggleable elsewhere; local table filters with 1-click promotion to dashboard filters; YAML column formatting/bars/heatmap/links/footer aggregations, multi-row checkbox cross-filter, Query schema browser, and Pivot upgrade all in scope.
Builds on: [spec 0005](2026-11-26-0005-tables-locale-sections-shell.md) (tables, locale, shell), [spec 0007](2026-11-30-0007-multi-value-filters.md) (multi-value filters), [spec 0008](2026-11-30-0008-brush-and-zoom.md) (range filters), [spec 0012](2026-12-05-0012-interactive-dashboards.md) (Query panel), [spec 0017](2026-12-14-0017-report-and-explorer-designs.md) (`report` and `explorer` designs), [spec 0018](2026-12-15-0018-parameters-controls-text-values-ui-language.md) (page language & `labels`), [spec 0019](2026-12-15-0019-live-lakehouse-sources.md) (live sources).
Architecture: [ADR 0011](../adr/0011-unified-duckdb-tables-on-tanstack-table-core.md) (accepted; supersedes ADR 0009), [ADR 0007](../adr/0007-ui-craft-rules.md) (UI craft tiers & WCAG 2.2 AA Floor).
Contract: `planning-contract` v1 (provenance: local skill).

## Goal

Turn featherBI's tables — every `table` tile (`source:`, `sql:`, and `live`), the Query panel's result table, and `pivot` tiles — into fast, exploratory, Marimo-calibre tables powered directly by in-browser DuckDB-WASM, with one unified implementation, full WCAG 2.2 AA accessibility, native styling across all six built-in designs, and a smaller page bundle than before.

## Scope

### 1. Unified DuckDB table engine & pagination (default)

- Every `table` tile (`source:` over a snapshot, `source:` over a `live` source, or `sql:`) and the Query panel's result table are rendered by one shared module built on `@tanstack/table-core` and semantic HTML `<table>` with DaisyUI tokens.
- **No 1,000-row hard cap.** Both `source:` and `sql:` tables (and the Query panel) wrap their base query as a parameterized DuckDB subquery/CTE:
  - `source:` snapshot table: `SELECT "__row", <columns> FROM "<source>" WHERE {{filters:<source>}}` (retaining `"__row"` as the stable sort tie-breaker, never shown as a column).
  - `source:` live view: `SELECT <columns> FROM "<source>" WHERE {{filters:<source>}}` (lifts spec 0019's build rejection of `source:` tables on live sources).
  - `sql:` table / Query panel: `SELECT * FROM (<expanded sql without trailing semicolon>) AS __fb_base`.
- **Pagination (default):**
  - Default page size: **25** rows (and **50** rows when `design: explorer`), overridable per tile via `page_size` (an integer from `1` to `200`).
  - A compact bottom bar shows: row range and total count (`1–25 of 120 rows`, or `5 of 12 rows (filtered)` when local search/column filters narrow the base result), page-size selector (`10`, `25`, `50`, `100`, plus the configured `page_size` if outside that list), Previous / Next buttons, and page indicator (`Page 1 / 5`) with direct page jump.
  - Every page change, sort change, search change or local filter change runs one bound-parameter DuckDB query (`LIMIT $a OFFSET $b`) plus a count query when the filter set changed.
  - **Latest-wins guard:** an obsolete response from an earlier sort, page, or filter state is discarded and never overwrites or blanks the currently displayed rows.
  - The tile heading continues to show the filtered row count (`<title> · <n> rows` / `<n> rows (filtered)`).
- **Multi-column sorting:**
  - Clicking a column header cycles `ascending` → `descending` → unsorted. `Shift + click` adds or cycles a secondary sort column.
  - Active sort columns show directional arrows, `aria-sort="ascending" | "descending"`, and a numeric precedence badge (`1`, `2`, …) when more than one column is sorted.
  - Sorting executes in DuckDB (`ORDER BY <ident> ASC|DESC NULLS LAST, ...`) across the **entire** filtered result set, not just the visible page. Snapshot `source:` tables append `"__row" ASC` as final tie-breaker for deterministic order on tied values.

### 2. Local search & structured column filter pills (with dashboard promotion)

- **Top bar** (shown by default; hideable via `search: false` and `filters: false`):
  - **Global search input** (debounced ~250 ms; `Escape` clears and blurs; clear `×` button): filters rows in DuckDB where any visible column matches case-insensitively (`CAST(<col> AS VARCHAR) ILIKE $p ESCAPE '\\'`, with `%`, `_` and `\\` escaped in the bound parameter). Matching substrings are highlighted inside visible cells using safe text-node splitting (`<mark>`, never `innerHTML`).
  - **Column filter pills** (`+ Filter` button or via any column header menu / summary bar click):
    - Operators match the column's DuckDB type:
      - Text / other: `contains`, `equals`, `starts with`, `not contains`, `is null`, `is not null`, plus **multi-value picker** (top 50 distinct values with counts from DuckDB, searchable).
      - Numeric (integer, float, `DECIMAL`): `between` (min/max, open-ended allowed), `=`, `>`, `>=`, `<`, `<=`, `is null`, `is not null`. Exact large integers outside `±(2^53 − 1)` follow spec 0008 revision 3 digit binding.
      - Date / Timestamp: `between` (from/to ISO dates), `before`, `after`, `is null`, `is not null`.
      - Boolean: `is true`, `is false`, `is null`.
    - Every value is bound as a DuckDB parameter (`$n`); column identifiers are always quoted via `ident()`.
    - Active local filters appear as removable pills above the table with a **Clear filters** action when ≥ 1 pill is active.
  - **Local scope + 1-click promotion to dashboard filter:**
    - Search and column filter pills filter **only that table** (and its Download export) and do not touch global dashboard filters or the URL hash.
    - When a filter pill targets a column that corresponds to a declared dashboard `dim`, `range`, or `date` (matching by `colOf(spec, tile.source)` on a `source:` table, or by column name on a `sql:` table) and uses a compatible predicate (`equals` / multi-value set → `dim`, `between`/`>=`/`<=` → `range` or `date`), the pill shows a button **Apply to dashboard** (`Als Dashboard-Filter übernehmen`).
    - Activating **Apply to dashboard** writes that selection into the global dashboard filter state (updating all tiles, chips and the URL hash) and removes the redundant local pill.
    - Page **Reset** clears global filters as today and also clears local table search and filter pills.

### 3. Column header summaries & clickable mini-charts (Marimo signature)

- **Visibility & defaults:**
  - Config key `summaries: true | false | stats | charts` (`true` is an alias for `charts`).
  - Default when omitted: **`charts`** in `design: explorer` and in the Query panel; **`false`** in all other designs so compact dashboard cards remain quiet.
  - Every table top bar includes a **Summaries** toggle button (`aria-pressed`) so any viewer can turn header summaries on or off at view time; `summaries: false` sets the initial state to off without removing the viewer toggle.
- **Content per column (when enabled):**
  - **Type label** under the column title (`INT`, `DEC`, `NUM`, `TEXT`, `DATE`, `TIME`, `BOOL`, `LIST/STRUCT`).
  - **Stats line:**
    - Numeric / Date: `Min – Max` (locale-formatted) and `null%` (only shown when > 0 %); tooltip adds `Avg`, `Distinct`, `Nulls`.
    - Text / Categorical: `<n> unique` and `null%` (when > 0 %).
    - Boolean: `<p>% true` and `null%` (when > 0 %).
  - **Inline SVG mini-chart** (when mode is `charts`):
    - **Numeric & Date/Timestamp:** 12-bin histogram as inline `<svg>` (theme `primary` bars on `base-300` track). Hover/focus on a bin announces its range and row count; **clicking a bin adds/replaces a local `between` filter pill** for that bin.
    - **Text / Categorical:** when distinct count ≤ 12, horizontal/vertical Top-K bars (up to 6 bars + "other"); **clicking a bar adds/toggles that value in a local filter pill**. Above 12 distinct values, shows top-value share bar + unique count.
    - **Boolean:** proportional True / False bar; clicking filters to `true` or `false`.
    - **Nested (`LIST`, `STRUCT`, `MAP`, `ARRAY`):** non-null vs. null proportion bar (display only).
- **Performance & lazy evaluation:**
  - Summary queries run **lazily** via `IntersectionObserver` only for columns currently near the horizontal scroll viewport (within ~200 px), and reflect the table's currently active global + local filters.
  - When a table's filtered row count exceeds **100,000 rows**, summary histograms run over a deterministic sample (`USING SAMPLE 50000 ROWS (reservoir, 42)`) and the summary tooltip states `Sampled (50,000 rows)`.

### 4. Column controls, formatting, visual cells & footer aggregations

- **Column header menu** (accessible button in each column header, Escape closes and returns focus):
  - Sort ascending / descending / clear sort
  - Add filter on this column
  - **Pin left / Pin right / Unpin** (rendered via CSS `position: sticky` with computed offsets from `@tanstack/table-core`, solid `base-100` background and hairline separator)
  - **Wrap text** toggle for this column
  - **Resize column** (wider / narrower / auto-fit — providing the WCAG 2.2 AA single-pointer and keyboard path alongside mouse drag on the header resize handle)
  - **Copy column values** (visible page values, newline-separated)
  - **Hide column**
- **Column visibility menu** in the top bar: lists all columns with checkboxes, shows hidden count badge, and provides **Show all**. If a user hides every column, an inline banner with **Show all columns** appears (never an unrecoverable blank table).
- **YAML `fields` configuration** (optional mapping `fields: { <column>: { … } }`, valid on **both** `source:` and `sql:` tables):

  ```yaml
  fields:
    revenue:
      label: Revenue              # optional display header (default: column name)
      format: currency            # same format spec as kpi/echarts/pivot (spec 0005 §2)
      align: right                # left | center | right (default: right for numbers, left otherwise)
      bar: true                   # proportional inline data bar behind formatted text (numeric only)
      heatmap: false              # proportional tinted cell background (numeric only; not with bar)
      wrap: false                 # initial text wrapping
      freeze: left                # left | right (initial column pin)
      hidden: false               # initially hidden (restorable via Column Visibility menu)
    docs_url:
      link: true                  # renders http:// and https:// URLs as safe external links
  ```

  - **Data bars (`bar: true`):** scaled to `[min(0, col_min), max(0, col_max)]` of the filtered dataset (or visible range when null), rendered with theme `primary` at low opacity so text keeps ≥ 4.5:1 contrast. Negative values draw left of zero / marked with a distinct stroke; the formatted numeral always stays visible (never state by colour alone).
  - **Heatmap cells (`heatmap: true`):** tints the cell background smoothly with `primary` alpha scaled from `col_min` to `col_max`, capped so foreground text contrast stays ≥ 4.5:1 in both light and dark themes.
  - **Links (`link: true`):** ONLY values starting with `http://` or `https://` (case-insensitive, valid URL) render as `<a href="…" target="_blank" rel="noopener noreferrer">` built with DOM text nodes. Every other value (including `javascript:`, `data:`, `file:`, relative strings) renders as plain text.
  - **Build rejections** (naming tile and field): a `fields` key not present in `columns` (for `source:`) or the SQL result (for `sql:`); `bar: true` together with `heatmap: true`; `bar` or `heatmap` on a non-numeric column; invalid `format`, `align`, or `freeze`.
- **Footer aggregations (`footer:`):**

  ```yaml
  footer:
    revenue: sum                  # sum | avg | min | max | count
    order_date: count
  ```

  - Computes every declared footer aggregation in **one** DuckDB query over all rows matching the current global + local table filters (not only the current page) and renders a sticky `<tfoot>` row formatted with the column's `format` (and locale).
  - **Build rejections** (naming tile and column): unknown column; unknown aggregator; `sum`/`avg` on a non-numeric column.

### 5. Row viewer, selection, cross-filtering & clipboard/export

- **Row viewer / cell inspector:**
  - Each row offers a subtle **Inspect row** action button (and double-clicking or pressing `Enter` on a truncated or nested/JSON cell opens it focused on that field).
  - Opens a non-destructive panel/drawer inside or beside the table showing every column as a clean `label: full value` list (pretty-printing valid JSON / DuckDB structs/lists as indented text), with per-field **Copy** and **Copy row as JSON**, Next/Previous row buttons, and `Escape` to close and return focus.
- **Row clicks & checkbox selection (`selection:` + `click:`):**
  - `selection: none | single | multi` (default `none`).
  - `click: <dim>` is now supported on **both** `sql:` and `source:` tables (lifting the `sql:`-only limitation):
    - On `source:`: resolves to `colOf(dims[dim], tile.source)`; build rejects if that column is not in `tile.columns`.
    - On `sql:`: resolves to the result column matching `dim` (or its declared `col`) if present, else column 0 (preserving 100 % backward compatibility with spec 0005 §1).
  - With `selection: none` and `click: <dim>`: clicking a row or pressing `Enter` on a focused row sets/toggles that dimension value (Ctrl/Cmd+click toggles in the set), identical to today.
  - With `selection: single | multi`: renders a leading selection column (checkboxes for `multi`, single-select checkboxes for `single`, header "Select all on page" checkbox for `multi`).
    - When `click: <dim>` is also configured, checking/unchecking rows updates the dimension's global filter set to the selected rows' distinct non-null values (and an external filter change syncs the checkboxes; with `exclude: [<dim>]` the table retains all rows with matching rows checked).
    - Without `click:`, selection is local to the table (used for TSV copy and "Selected rows" download).
- **Clipboard & downloads:**
  - Selecting rows or clicking a cell and pressing `Ctrl/Cmd+C` (or via the toolbar Copy button) copies the selected rows (with headers) or focused cell as **TSV** (tab-separated, paste-ready for Excel/Sheets) using the Clipboard API with an accessible status announcement.
  - The tile's **Download** menu (CSV / Excel) exports all rows matching the **current global AND local table filters and active sort** (not capped at the current page); when local rows are selected, it also offers **Download selected**.

### 6. Query panel unification & Schema browser

- **Unified table in Query panel:** replaces Grid.js with the exact same `@tanstack/table-core` + DuckDB table component, with `summaries: charts` on by default, global search, column filter pills, column menu, row viewer, multi-sort and full pagination (no 1,000-row cap!).
  - When a user runs a statement that already has its own `LIMIT`, the CTE wraps it cleanly; when it has no `LIMIT`, DuckDB pages through the full result set on demand.
- **Schema browser:**
  - A compact collapsible side strip / drawer inside the Query panel lists every available snapshot table, opened source and live view, expandable to show each column name and DuckDB type (excluding internal `__row` on snapshot tables).
  - Clicking a table or column inserts its properly quoted identifier at the current CodeMirror cursor position (and focuses the editor); a quick **Preview** button on a table fills `SELECT * FROM <table> LIMIT 100` and runs it.
  - Accessible by keyboard (`Tab`, `Enter`/`Space` to expand/insert) and automatically collapsed on narrow screens (`< lg`).

### 7. Pivot tile upgrade

- **Download:** `pivot` tiles gain the standard CSV / Excel **Download** menu in `handle.toolbar`.
- **Sorting:** clicking any column header sorts non-total rows (`!r_total`) by that column's numeric value (`ascending` → `descending` → original SQL order, with `aria-sort`), keeping total rows (`r_total`) pinned at the bottom and total columns (`c_total`) pinned at the right. Clicking the corner header sorts by row label (`r`).
- **Heatmap shading:** optional `heatmap: true` on a `pivot` tile tints non-total data cells proportionally to their value across the non-total cells using theme `primary` alpha, keeping text contrast ≥ 4.5:1 and formatted values always visible.

### 8. Designs, print, i18n, offline & Shell contract

- **All six designs** (`classic-bi`, `market-desk`, `timetable-board`, `visible-grid`, `report`, `explorer`) render tables with their own design tokens (corners, borders, typography, density — `explorer` keeps compact row padding and taller viewport fill).
- **`report` print (`@media print`):** hides search input, `+ Filter` button, column menus, resize handles, pagination buttons, summary toggle and row-viewer drawer; prints the table rows, sticky headers, footer aggregations, and any active local filter pills as plain text.
- **WCAG 2.2 AA Floor (ADR 0007):** no horizontal page overflow at 320 px or at 200 % font size (tables scroll horizontally inside their own container); visible focus rings on scroll container, headers, buttons, checkboxes, and clickable rows; single-pointer + keyboard path for column resize and sorting; reduced-motion honoured; no state by colour alone.
- **Page language (spec 0018 §5):** every new UI string (search placeholder, filter operators, "Apply to dashboard", pagination, summary labels, row viewer, schema browser, column menu) lives in `src/featherbi/assets/labels.json` for both `en` and `de`, keeping `tests/labels.test.mjs` green.
- **Shell contract stays `shell: 7`:** no shell interface change is required.
- **Offline & file://:** `--offline` inlines `@tanstack/table-core` via the import map; Tabulator and Grid.js are no longer fetched or embedded.

## Non-goals

- Inline cell editing, creating derived SQL columns inside a table tile, or IndexedDB session persistence across reloads.
- Persisting local table filters, local search, column pinning or hidden columns in the URL hash (only explicit **Apply to dashboard** or `click:` cross-filters write to the URL hash).
- Infinite-scroll virtualizer mode in v1 (pagination with up to 100 rows/page covers all sizes cleanly; virtual scrolling can be added later if a real workload needs >100 visible rows simultaneously).
- Chart zoom/brush/selection redesign (covered separately by future Spec 0022).
- Pivot drill-down / expandable multi-level hierarchies.

## Acceptance examples

All figures are hand-derived from `fixtures/hand/sales.parquet` (12 rows; README total `$2,260.50`; EU `$850.00` over 6 rows; US `$1,410.50` over 6 rows; Online `$1,020.00`; Retail `$1,240.50`). Built with the real CLI, opened over `file://` in Chromium (and Firefox for offline/cross-browser checks), 0 console errors.

1. **Pagination, multi-sort & no 1,000-row cap.**
   - A `source: sales` table with `page_size: 5`: shows 5 rows on Page 1 / 3 (`1–5 of 12 rows`), Next shows rows 6–10, Page 3 shows rows 11–12. Changing page size to `25` shows all 12 rows.
   - Multi-sort `region ASC`, `Shift+click` `revenue DESC`: row 1 is `2025-02-15 | EU | Retail | 180.00`, row 6 is `2025-01-05 | EU | Online | 100.00`, row 7 is `2025-02-25 | US | Retail | 270.00`.
   - A `sql:` table over `SELECT id FROM range(1500) t(id)` with `page_size: 50`: reports `1,500 rows`, Page 30 shows `1450..1499` (no 1,000-row truncation).
   - A `source:` table pointing at a `live` Parquet source builds without error and pages its rows.
2. **Global search & SQL-injection counterexample.**
   - Typing `Retail` into the search bar filters the table to 6 rows (matching `Retail` highlighted with `<mark>`), footer `revenue: sum` updates to `$1,240.50`, while the page's Revenue KPI stays `$2,260.50` (local only).
   - Counterexample: typing `' OR 1=1 --` or `%` matches 0 rows, produces 0 errors, and leaves `sales` intact.
3. **Column filter pill & 1-click promotion to dashboard filter.**
   - Adding local filter `revenue between 150 and 220` narrows the table to **5 rows** (`150, 200, 220, 180, 160`), footer `revenue: sum` reads `$910.00`, Revenue KPI stays `$2,260.50`.
   - With `ranges: { amount: { col: revenue } }` declared, clicking **Apply to dashboard** on that pill sets the global `amount` range: Revenue KPI becomes `$910.00`, chip `amount: 150 – 220` appears, hash gains `amount=150..220`, and the local pill clears.
   - Same for `region equals EU` → **Apply to dashboard** sets `region=EU`, KPI `$850.00`, chip `region: EU`.
4. **Column summaries & clickable mini-histograms.**
   - In `design: explorer`, header summaries are visible on load: `revenue` displays `DEC`, `100.00 – 270.00`, and an inline `<svg>` histogram; `region` shows `TEXT`, `2 unique`, and two equal bars (`EU`, `US`).
   - Clicking the `EU` bar in the `region` summary creates a local filter pill `region = EU` and narrows the table to 6 rows.
   - In `design: classic-bi`, summaries start hidden; activating the **Summaries** toggle reveals them.
5. **Column controls, formatting, data bars, safe links & footer.**
   - `fields: { revenue: { label: "Rev", format: currency, bar: true }, url: { link: true } }` and `footer: { revenue: sum }`: header reads `Rev`, cells show `$100.00` … `$270.00` with proportional bars, footer shows `$2,260.50`.
   - Counterexample (XSS boundary): a row with `url = "https://example.com"` renders an `<a rel="noopener noreferrer" target="_blank">`, while a row with `url = "javascript:alert(1)"` renders plain text with no `<a>`.
   - Pinning `order_date` left, hiding `channel`, toggling text wrap on `region`, and widening `revenue` via the header menu all work from keyboard alone; hiding all columns shows the **Show all columns** recovery banner.
6. **Row viewer & checkbox multi-row cross-filter + TSV copy.**
   - Activating **Inspect row** on the first row opens the row-viewer drawer with all four fields and full values; `Escape` closes it and restores focus.
   - A `source: sales` table with `selection: multi`, `click: region`, `exclude: [region]`: checking an EU row filters Revenue KPI to `$850.00` while keeping all 12 rows in the table with EU rows reflected; pressing `Ctrl+C` copies selected rows as TSV with column headers.
7. **Query panel unified table & Schema browser.**
   - Opening Query shows the Schema browser listing `sales` and its 4 columns (without `__row`); clicking `revenue` inserts `"revenue"` into the CodeMirror editor.
   - Running `SELECT * FROM sales` renders the unified table with Summaries enabled by default, search, filter pills, and pagination (no Grid.js script/CSS loaded anywhere).
   - Running `SELECT id FROM range(1500) t(id)` pages all 1,500 rows.
8. **Pivot upgrade.**
   - On `fixtures/hand/pivot-table.yaml` with `heatmap: true`, clicking the `2025-02` column header sorts EU (`$300.00`) and US (`$490.00`) ascending/descending while `Total` stays the last row and last column; non-total cells carry proportional tinting; Download exports the pivot rows as CSV.
9. **Stale-response guard, accessibility, designs, print, i18n & offline.**
   - Changing sort while an earlier page query is delayed never blanks the table or paints stale rows.
   - At 320 px and at 200 % font size across `classic-bi`, `report` and `explorer`, `documentElement.scrollWidth <= viewport.width`, worst-case 64-char unbreakable cell stays readable inside the table container, and `locale: de-DE` renders every new table control in German.
   - `report` print emulation hides search/menus/pagination and prints rows + footer + active filter pills as text.
   - `--offline` build opens over `file://` in Chromium and Firefox with every non-`file:` request blocked, 0 console errors, and contains no Tabulator or Grid.js bytes.
10. **Build validation rejections.**
    - Unknown `fields` column, `bar: true` with `heatmap: true`, `bar: true` on text column `region`, `footer: { region: sum }`, `page_size: 0` or `page_size: 500`, `click: region` on a `source:` table whose `columns` omits `region`, and `columns` on a `sql:` table each stop the build naming the tile and key, with no output written.

## Capture checkpoint (`planning-contract` v1)

- **Vocabulary:** add **Table filter** (local search / column filter pill, promotable to a dashboard filter), **Column summary** (header type badge, stats and clickable mini-SVG chart) and **Row viewer** to `CONTEXT.md` with the tasks that ship them.
- **Decisions:** [ADR 0011](../adr/0011-unified-duckdb-tables-on-tanstack-table-core.md) (accepted, owner 2026-12-21; supersedes ADR 0009, amends ADR 0001 §4 and ADR 0003, including the runtime dependency swap `@tanstack/table-core` in, Tabulator + Grid.js out).
- **Behavior:** this specification (revision 1). Shell contract stays `shell: 7`.
- **Uncertainty:** none blocking product behavior. Exact SVG bar spacing, summary query batching strategy, and German wording for new `labels.json` keys are implementation details verified against ADR 0007's Floor and `tests/labels.test.mjs`.
