# Plan 0012: Download, query panel, free charts

Status: **proposed, revision 3** (2026-12-05), minimal on the owner's instruction. Source: [spec 0012](../specs/2026-12-05-0012-interactive-dashboards.md) revision 3, proposed. Planning contract v1; provenance unknown. Creates no issue and authorizes no implementation until the owner approves.

## Goal

Download, the query panel that replaces Explore, the free ECharts tile with maps, the Vega-Lite tile, and Tabulator and Grid.js in place of AG Grid — in that order, each with an example.

## How we keep this small

One owner, one session, tasks in order, each task its own commits. **The verification is the examples:** each task's check is that the example it adds or touches builds and opens in Chromium and shows what the spec names, plus the existing suite on GitHub. A new automated test is written only where a later change could break the behavior silently and no example would notice it — that is the case for the YAML write (task 6), and for nothing else. Hand checks are written into the PR, not into test files.

## Order

1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9. Task 7 (maps) can run beside 6; task 8 (Vega) beside 6 and 7.

## Tasks

### 1. Vocabulary and ADRs

`CONTEXT.md`: **query panel**, **keep as tile**, **free ECharts tile**, **map geometry**; Explore and Shell say v4. `project/adr/0009-tables-without-ag-grid.md`: AG Grid leaves; Tabulator and Grid.js come; Tabulator draws an ARIA grid. An amendment to [ADR 0003](../adr/0003-replaceable-page-shell.md): the shell contract is v4. Check: the links resolve.

### 2. Download (spec §1)

`renderer.js` gets `download(sql, params, name)` — CSV with header, Parquet, Excel through the pinned `excel` extension loaded at the first Excel download, date and big-integer columns cast to text for Excel — and a button on the table and ECharts tiles; `shell.js` a toolbar slot (the v4 change of task 3 starts here). `vendor.lock.json`, `assets.py`, `render.py`: the extension pinned and inlined offline. Check: on `room-sensors`, download **Readings per sensor** (an aggregate: four rows, one per sensor, `readings` = 10,080 in each) as CSV — four rows, the declared columns — and with sensor S1 set, one row; as Parquet (`PAR1`); open the Excel once with `read_xlsx`; all three written into the PR. The example's README names the four rows.

### 3. The `table` tile in Tabulator; Explore out; shell v4 (spec §5, "The shell contract")

`renderer.js`: `mountTable`/`mountSqlTable` on Tabulator (source tiles `progressiveLoad` with a SQL callback and remote sort; `sql` tiles local over 1,001 rows), rows focusable with Enter where a row can be clicked; the Explore block leaves. `shell.js`, `tests/fixtures/plain-shell.js`, `examples/shell-v3/shell.js`, `references/shell.md` (v4 and a migration table), `cli.py` and `render.py` (require `shell: 4`), `CHANGELOG.md`. Leaves with Explore: `config.py` and the schema's `explore`, `vendor.lock.json`'s perspective, `tools/patch-perspective.mjs`, `perspective-charts.patched.js`, `tests/explore.spec.mjs`, `tests/patch-perspective.test.mjs`, the `explore: false` lines in the examples, `explore` in `playwright.config.mjs`'s Firefox `testMatch`, the Explore cases in `tests/outputs.spec.mjs` and `python-tests/local.browser.mjs`, the skill's mentions. `tools/app.css`: the `.ag-*` styles leave. Check: the existing table cases of `journey.spec.mjs` pass with their expected values (their locators move from `aria-rowindex` to the n-th row); a v3 shell is refused naming v4; no file names Explore or Perspective.

### 4. The query panel: editor, run, table, chart (spec §2)

`tools/build-editor.mjs` makes one ESM bundle of CodeMirror with `lang-sql` into `src/featherbi/assets/editor.bundle.js` (a bundler as a dev dependency needs the owner's yes; else the bundle is built once outside the repo and the script documents how). `assets.py`, `render.py`: the bundle and Grid.js load when the panel first opens, inlined offline. `renderer.js`: the panel (completion from the snapshot's tables and columns, `Ctrl+Enter`, the filter line, the Grid.js table, the chart view with ECharts loaded when no tile has it, errors kept); `shell.js`: launcher and panel host; `config.py` and the schema: `query`. Check: on a dashboard with only a table and a KPI, and from an `--offline` build of it — complete `orders.ch` to `channel`; run a statement and see the table; switch to the chart and see four bars; run one with a placeholder under a filter and read the line; a page before the panel opens requests neither CodeMirror nor Grid.js.

### 5. The free ECharts tile (spec §3)

`validate.py`: `preset` or `option` with `bind`; the data keys rejected; an unknown `bind` column refused naming tile and column. `render.py`, the schema, `renderer.js`: the bound rows as the series' data; category and value axes for a cartesian series without axes; `click` filters by the clicked row's bound column. Check: `examples/free-echarts` (task 9) builds and opens — a bar with axes, a bar without, a pie; a click on a bar filters the KPI.

### 6. Keep as tile (spec §2)

`preview.py`: `POST /__featherbi/tile` — reads the file's indentation, appends the tile with `ruamel.yaml` to a candidate beside the file, builds from the candidate, replaces the author's file with `os.replace` only on success and sets the reload; else the candidate goes and the error returns to the panel. Refuses another config and another `Origin`. `renderer.js`: the button; a `table` tile or a free `echarts` tile from the last successful run. Check, and the **one new test** (`python-tests/preview.test.mjs`): a config with comments and the examples' indentation gains the tile and keeps both; a tile that does not build leaves the file byte-identical; another config's path is refused. By hand: keep a chart and see it after the reload.

### 7. Maps (spec §3)

Natural Earth (public domain), admin-0 world and Europe, admin-1 Germany, as GeoJSON under `src/featherbi/assets/maps/` with a `README.md` naming source, version and the region names. `render.py` embeds a geometry when a tile names it; `validate.py` refuses another name listing the three; `renderer.js` registers them. Check: the Germany map in `examples/free-echarts` draws; `map: france` is refused.

### 8. The Vega-Lite tile (spec §4)

`validate.py`: `type: vega`, `spec` without `data`. `assets.py`, `render.py`, `vendor.lock.json`: the three UMD files, loaded when a `vega` tile exists, inlined offline. `renderer.js`: `vegaEmbed` with the rows as `data.values`; `click` filters; the theme as config. Check: `examples/vega-lite` builds and opens; a click filters; `data` is refused; a page without a `vega` tile requests no Vega.

### 9. Examples and the end

`examples/query-panel/` (README: open, complete, run, filter, keep as tile), `examples/free-echarts/`, `examples/vega-lite/`, `examples/shell-v3` → `examples/shell`, `examples/README.md`, `tests/examples.spec.mjs` (the feature loop builds and opens the new folders; each asserts one visible element). The skill describes the panel, the free tile and the Vega tile. One `--offline` build of the example with a Vega tile, a table and the map, opened with the network blocked. `npm test` on GitHub is the gate.

## Open with the owner before the start

- A bundler as a dev dependency for the CodeMirror bundle (task 4) — or a bundle committed once.
