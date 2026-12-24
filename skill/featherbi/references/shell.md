# Shell contract v7

The **shell** is the browser module that renders a dashboard's page chrome: header, filters, sections or tabs, tile cards, KPI cards, remote progress and alerts. The renderer keeps everything else. `build --shell <file>` replaces the default shell (`featherbi/assets/shell.js` in the CLI package, DaisyUI markup, the built-in designs of `design:`) for one build. This file is the public interface of contract version 6 (spec 0005 §6 r3 as changed by specs 0007–0009, 0012, 0015 and 0016, ADR 0003). Versions 1 to 5 are no longer supported: see the migration tables below.

Most dashboards never need this. Change colours, fonts and the logo with `theme:` (`references/themes.md`); write a shell only when the page needs another component library.

## Roles

- **Renderer** (core): engine, snapshot, SQL, filter state, URL hash, number and date formats, ECharts, both table models (paging, sorting, row and keyboard clicks), the pivot's result table with its row-link clicks, safe Markdown content.
- **Shell**: all chrome. Header (title, logo left of the title, subtitle, header line, theme control, icons), filter bar (a labelled multi-value control per dimension, All, a minimum and a maximum number input per range filter, From/To, one chip per selected value, per active range and for a date range other than the default, Reset), section/tab container, cards, headings, busy/skeleton, error and empty messages, KPI value/delta/sparkline/note, table host, remote progress, the Explore launcher and dialog.
- The renderer may fill a host it was given and theme a library instance in it. It never reads, queries or changes a shell control, card, heading or dialog. A shell never runs a query.
- A shell is trusted code that runs in the viewer's page; it is **not** sandboxed.

## File format and selection

- One UTF-8, self-contained browser ES module. Its **first line**, after an optional BOM and without its LF or CRLF, is exactly:

  ```js
  export const manifest = { shell: 7 };
  ```

  Its other required named export is `export function mount(root, page, actions) { … }`. No default export, global registry, Node entry point or sidecar file.
- The build checks that first line only. It does not import or run the file. A missing or unreadable file, a first line that is not the declaration, or another version (including `shell: 1`) stops the build with a nonzero exit that names the path and the expected declaration. No output is written or replaced, nothing is uploaded.
- No flag: the installed `featherbi/assets/shell.js`. `build … --shell <file>`: that file (relative to the cwd, or absolute) **instead of** the default. No `dashboard.yaml` key names a shell file, so one config builds with any shell. The config's `design` (spec 0006, ADR 0004) picks a layout of the default shell only: `--shell` wins over it, and the other shell gets the name as `page.design`.
- `featherbi serve <dashboard.yaml> --shell <file>` previews with that shell: every rebuild uses it, and a change to the shell file rebuilds too, also when it lies outside the project folder. A shell that fails the first-line check is reported like any build error; the last good page stays.
- Every mode (single file, `--offline`, `--split`, `--remote`) embeds the shell's bytes as a base64 `data:text/javascript` module. The page imports it before the engine starts; the original file is not needed when the page is opened.
- An incompatible contract change gets a new version number and a CHANGELOG entry. The build rejects a version it does not support; there is no compatibility mode for an older shell.

## SP1 constraints (Web Components and `file://`)

The shell is one base64 data module, so it cannot load anything relative to itself: Chromium refuses relative `file:` module imports, and `new URL(relative, import.meta.url)` fails inside a data module in Chromium and Firefox. A shell therefore **inlines** its JS, CSS, fonts, icons and other assets: no external imports, no component autoloaders, no lazy chunks, no default icon sets fetched at run time. A shell that loads from the network does not work with `--offline`. Shoelace select, tabs and dialog worked in the spike (`../../../project/archive/research/2026-11-26-web-components-shell-spike.md`); that is feasibility evidence, not a dependency and no certification of other components, Safari or CSP. A derived shell owns its accessibility, `file://` and `--offline` behaviour.

## `mount(root, page, actions)`

Called once per page, synchronously, before any tile SQL runs. Returns the **view** (below).

### `root`

The connected, empty frame `HTMLElement`. The shell builds its chrome inside it.

### `page`

Read-only plain values. Strings are **text**, never HTML. `null` means absent. Every member is present.

| Member | Type | Meaning |
|---|---|---|
| `lang` | string | The BCP 47 tag of the page's words (spec 0018 §5): the config's `locale` when its language has a table (`de-*`), else `en`. (v7) |
| `labels` | object | The page's words by key, in that language with the config's `labels` applied; each value is text, with `{slot}` placeholders where the key has them (the key list is in `references/config.md`). The renderer already sends localized text in every `update`, `alert`, `data` and `remote` call; a shell needs `labels` only for its own chrome (Reset, Filters, …). (v7) |
| `title` | string | The dashboard title. |
| `logo` | string \| null | The theme's logo as an embedded image URL (`data:`). |
| `subtitle` | string \| null | The config's `subtitle`. |
| `headerLine` | string \| null | The final, locale-formatted status/period/source line, e.g. `Data as of 03/25/2025 · Period 01/05/2025 – 03/25/2025 · Source Sales export`. |
| `status` | `[{label, value}]` | The same parts as label–value pairs, in that order, e.g. `{label: "Data as of", value: "03/25/2025"}`; empty when there is no header line. Both strings are text. (v5) |
| `panels` | `{sections, filters}` | The author's side-panel choices (`panels:` in the config), each `open`, `closed` or `fixed`; defaults `open`. A shell may use or ignore them. (v5) |
| `header` | `{title, status}` | The author's header choices (`header:` in the config): `title` is `medium`, `large` or `x-large`, `status` is `row`, `line` or `none`; defaults `large` and `row`. A shell may use or ignore them. (v5) |
| `canToggleTheme` | boolean | False when the theme has only one scheme: hide the theme control. |
| `hasDate` | boolean | The config has a date filter: show From and To. |
| `query` | boolean | The query panel is on (`query: false` turns it off). |
| `queryPlacement` | `'dock'` \| `'tab'` \| undefined | The config's `query: dock` (default) or `tab`; optional hint. `dock`: a non-modal pane beside the dashboard from `lg`, in place of it below. `tab`: in place of the dashboard at every width. Only the standard shell applies `dock`/`tab` and the non-modal pane; a custom shell may ignore the hint and keep a dialog, with an Escape path that calls `closeQuery()`. |
| `defaultDates` | `{from, to}` \| null | The date range Reset restores; null without a date filter. Each end is `YYYY-MM-DD`, null, or a snapshot-derived DuckDB date string the input cannot represent (such as `infinity` or `-infinity`). Dates other than these are an active filter: show a chip whose × passes each default end unchanged to `actions.date`. A shell that ignores it still runs; it shows no date chip. |
| `dimensions` | `[{name, options}]` | In config order. `options` are the original non-null option values (strings, numbers or booleans), not their DOM string forms. |
| `ranges` | `[{name, min, max}]` | The config's range filters (`ranges`), in config order; empty without any. `min` and `max` are the snapshot's smallest and largest value of the range's column (a **range value**, see below, or null when it has no value): bounds for the inputs, not a selection. |
| `open` | `[{name, label, accept, multiple}]` | The config's openable sources (`open:` on a source), in config order; empty without any. `name` is the source, `label` its button text (the source name when the config has none), `accept` the one file extension it takes (`.xlsx`, `.csv`, …), `multiple` is true. Show an **Open data** control only when the list is not empty. (v6) |
| `params` | `[{name, type, label, default, min, max, step, options}]` | The config's parameters (`params:`, spec 0018 §1), in config order; empty without any. `type` is `number` or `choice`; `label` is the config's label or the name; `min`, `max`, `step` are numbers or null (a number parameter), `options` the choice's values (strings or numbers) or null. Show one control per parameter; a parameter is not a filter and has no chip. (v7) |
| `layout` | `'flat'` \| `'stack'` \| `'tabs'` | `flat` without sections. |
| `design` | string | The config's `design`, `classic-bi` without one: `classic-bi`, `market-desk`, `timetable-board`, `visible-grid`, `report` or `explorer`. A shell may use or ignore it. |
| `groups` | `[{title, tiles}]` | In config order. `flat` has one group with `title: null`. Each tile is `{type, title, note, hasSpark, size}`: `type` is `kpi`, `echarts`, `pivot`, `table`, `text`, `custom` or `control` (v7); `title` a string; `note` a string or null (KPI note); `hasSpark` true when a KPI has a sparkline; `size` is `small`, `medium`, `large` or `wide` (the config's `size`; without one `small` for a KPI, `medium` otherwise), the tile's priority, which a shell may use or ignore. Every tile also has `showSql` (v7): true when the config's `show_sql` (the tile's, else the page's) asks to show the tile's SQL; always false for a control tile. A `control` tile (v7) also has `controls: [{kind, name}]`, `kind` `param`, `dim`, `range` or `date`, in config order: show those inputs in its host, the same controls the filter panel shows, painted from `view.filters` and changing them through the same actions; the renderer runs no query for it and never marks it busy, and it has no Download. |

**Range value.** Every range bound and endpoint, in `page.ranges`, `view.filters` and `actions.range`, is `number | string | null`. It is a number, except for an integer JavaScript cannot hold exactly (outside ±(2^53 − 1), such as a BIGINT counter): that one is a **string of its exact decimal digits** (`"9007199254740993"`, an optional leading `-`, no other characters). `null` is an open end or a missing bound. Show a string as it is, compare two values exactly (`BigInt(value)` for a string compares correctly with a number), and never pass one through `Number()` or an input's `valueAsNumber`, which round it.

No source paths, SQL, signed URLs, engine or library objects reach a shell. That holds for every message too: an engine line passes one filter before `update({error})`, `alert` or any text the renderer writes itself, which replaces an address of any scheme and a credential parameter with `…`; the browser console keeps the whole error.

### `actions`

The shell calls these for **user gestures only**, never in response to a setter. Each returns `undefined`. The renderer ignores a call it cannot apply (an undeclared dimension, a value that is not one of its options, a `dim` argument that is not an array, an undeclared range, a range endpoint that is not a range value, a minimum above the maximum, a tab out of range).

| Action | Effect |
|---|---|
| `dim(name, valuesArray)` | Replace the dimension's set with these values, each one of `dimensions[].options` exactly as given. An empty array is All. If any value is not an option, the whole call is ignored. |
| `toggle(name, value)` | Add one option to the dimension's set, or remove it when it is selected (a checkbox, a chip's ×). The other values stay. Which of the two is decided by the filters the shell last painted: a chip's × only ever removes its value, also when a table's row click that was still waiting is applied first. |
| `range(name, minOrNull, maxOrNull)` | Set a range filter's two endpoints at once, each a range value: a finite number, the digit string of an integer beyond a number's precision, or `null` for an open end. A digit string of an integer a number does hold is accepted and becomes that number. Both are inclusive; `range(name, null, null)` clears the filter (a chip's ×). Always pass both: the endpoint the gesture did not change is the one last painted. A minimum above the maximum is ignored, so a shell should say so at its input; call the action with `null` only for a field the viewer emptied, never for text it could not read, or the filter widens. A value outside `page.ranges` bounds is applied as given. |
| `date('from' \| 'to', value)` | Change one date input (`YYYY-MM-DD`); an empty input is `null`. The date chip's × may also pass the corresponding `page.defaultDates` value unchanged, even if the input cannot represent it. |
| `reset()` | Restore the global filter defaults. The open tab stays. |
| `tab(n)` | Open tab `n`, **1-based**; also for keyboard navigation. |
| `param(name, value)` | Set a parameter: a number for a `number` parameter (within its `min` and `max` and on its `step` grid), one of its `options` for a `choice`. Any other value or name changes nothing, so a shell should say at its input why a value was not taken. Only the tiles whose SQL names the parameter run again. (v7) |
| `theme(dark)` | Ask for the dark (`true`) or light (`false`) scheme. |
| `openQuery()` | The Query launcher was used (only when `page.query`). |
| `closeQuery()` | Close the Query pane (the return control). |
| `openData(name, files)` | The viewer chose `files` (a `FileList` or an array of `File`) for the openable source `name` (a `page.open` entry). Nothing leaves the browser. Ignored for another name or an empty list. (v6) |

## The view

The object `mount` returns. Setters return `undefined`, take effect synchronously and are safe to call again with the same values. Only `alert` appends. No promises, selectors, CSS-class protocol or required IDs.

| Member | Shell responsibility |
|---|---|
| `tiles: TileHandle[]` | One per tile in flattened config order (all groups, text tiles and closed tabs included). Built once, kept for the page's lifetime. |
| `filters({dims, from, to, ranges, params})` | Paint each dimension's control (All when nothing is selected), each range filter's two inputs, From/To when `hasDate`, a chip with a remove button per **selected value**, per active range and for dates other than `page.defaultDates`, and Reset. `ranges` maps a range name to `{min, max}`, each a range value or null (open); a missing name is open at both ends, and it is read as an own property like `dims`. `dims` maps a dimension name to the **array** of its selected values, in option order; a missing name or an empty array is All. Read a name as an own property (`Object.hasOwn(dims, name)`): a dimension may be named `constructor`. The values are the original option values: compare them by identity (`Object.is`), not by their text. `from`/`to` are `YYYY-MM-DD`, null, or the corresponding snapshot-derived default; show a value the input cannot represent as blank without reporting a change. Keep no authoritative copy of the filters. First called when the filter bar is ready (after the engine started), then after every change. |
| `tab(n, focus)` | `tabs` only. Show panel `n` (1-based), mark its tab selected, roving `tabindex`. Move focus to the tab only when `focus === true` (a user gesture, not a hash restore). The shell owns `tablist`/`tab`/`tabpanel`, wrap-around arrow keys, Home and End. `stack` shows titled sections; `flat` the page's usual regions. |
| `theme(dark)` | Reflect the scheme on the theme control; hide the control when `!canToggleTheme`. The renderer sets the document scheme itself (`data-theme` `winter`/`night` on the root element, before first paint: the system preference, or a one-scheme theme's scheme) and re-themes charts, grids and the viewer. Nothing is saved. |
| `queryHost: HTMLElement \| null` | Null when `page.query` is false; otherwise a stable, sized element **inside** the shell's Query pane (non-modal in the standard shell; a custom shell may use a dialog; it keeps its contents while closed). The renderer builds the panel (editor, run button, result) in it on the first open. |
| `query(phase)` | `hidden`: no launcher and no Query host shown (initially, and when the data link has expired). `closed`: launcher available, Query host not shown. `open`: show the Query host. In the standard shell this is a non-modal pane: the dashboard stays in the page, only hidden where the pane replaces it, so its section, filters and hash do not change, and the return control asks `closeQuery()` and focuses the launcher. An existing v4 custom shell may show a dialog instead, with Escape calling `closeQuery()`. |
| `data({dimensions, ranges, defaultDates, status, headerLine, message})` | After data was opened: the data-derived `page` values again, with the shapes of the `page` members of the same names (`status` and `headerLine` as `page.status` and `page.headerLine`), so repaint the filter controls from the new options and bounds, the header's data status, and the date chip's default. The renderer calls `filters(…)` right after, with the selection pruned to values that still exist. `message` is a sentence for the status region (`Opened 2 files for Ofendaten: 24 rows.`); announce it. (v6) |
| `opening(name, busy)` | An open is running for `name` (`busy` true) or has ended (false, also after a failure, which also calls `alert('error', …)`): disable that source's control and show progress. (v6) |
| `remote(until, progress)` | `until`: the complete local-time line `Data available until …`, or null. `progress`: `{loaded, total}` in bytes, or null. Null removes that UI. One progress bar (`max`/`value`) labelled `Loading data x / y MB` (bytes / 2²⁰, one decimal). |
| `alert(kind, message)` | `kind` is `'error'` or `'warning'`; `message` is plain text. Show one accessible alert (`role=alert`) per call: engine, library, snapshot and download errors, and the expiry warning. |

**Optional `round()`:** after every settled `refresh()` except the first load, the renderer calls `view.round()` when the shell provides it. A round includes the latest pass of every open group; a superseded round has no visible result. The default shell uses this signal for its filter-round status region. A shell may omit the method, and the contract stays `shell: 3`.

### `TileHandle = {host, toolbar, update(patch), sql?}`

- `toolbar` is `null` for `kpi`. For every other type it is an `HTMLElement` beside the tile's heading in which the renderer puts its buttons (the Download menu). The shell places it and never fills it.

- `sql(list)` (v7, optional): give it on a tile whose `page` entry has `showSql: true`. After each run the renderer calls it with `[{label, sql}]`: the statements the tile last ran, the placeholders expanded and each bound value written in as a SQL literal (text only, for reading and copying); `label` is `""` for the tile's `sql`, `compare` or `spark` for a KPI's other queries, the value or query name for a text or custom tile. Show them on demand, for instance behind a SQL entry by the title, with Copy. A shell without `sql` shows nothing.

- `host` is `null` for `kpi`. For every other type it is a stable `HTMLElement` whose **contents belong to the renderer** (chart canvas, grid, pivot table, Markdown), or to the custom module for `custom`. The shell sizes it (a chart or grid host needs a nonzero width and height when shown) and never replaces or clears it on a patch or tab switch.
- `update(patch)` returns `undefined`. A key missing from the patch leaves its previous value:
  - `title: string` replaces the heading (a table's row count and the SQL cap arrive preformatted).
  - `busy: boolean` loading state and `aria-busy`. Every tile starts busy except `control` and a `text` tile without `values`.
  - `empty: string | null` shows or clears the no-data text, outside the host.
  - `error: string | null` sets or clears the tile's error. The text is the page's `tileFailed` or `tileQueryFailed` label (the tile's name and what the reader can do) followed by the first line of the engine's message, in which `…` stands for every source address and everything that looks like a credential: untrusted and of any length, so show it as text that wraps (`overflow-wrap: anywhere`). The default shell shows it as an alert inside the tile, under its title; the renderer does not also send a page alert.
  - `kpi: {value, delta, points}` replaces all KPI results: `value` and `delta` are formatted text (`–` for no value, an empty delta when there is none); `points` is an SVG polyline `points` string in a `0 0 100 24` viewBox, empty for no line. The KPI's `note` comes from `page`.

## Order and failures

1. The page imports the shell, checks `manifest.shell === 4` and `mount`, reads the URL hash and mounts once, before any SQL. It then checks the view: every setter is a function, one handle per tile, a host element for every non-KPI tile, an `exploreHost` when Explore is on.
2. The initial scheme and tab are reflected at once (`theme`, `tab(n, false)`, `query('hidden')`); cards start busy. Engine, snapshot and libraries load in the background. Tabs and the hash work during startup. Chart and table clicks, with their Ctrl/Cmd modifier, stay inside the renderer: a shell is not involved in them. On every gesture, cross-filter click or `hashchange` the renderer applies the one filter state, calls `filters`/`tab`, writes the hash and runs the open group(s) only. Only current results patch a tile; a setter never starts a query. After the first load, each settled refresh also calls the optional `round()`.
3. Remote data (`--remote`): `remote(until, progress)` while downloading, `remote(until, null)` when done. On an expired link (viewer clock, or a 403): `remote(null, null)`, `alert('warning', …)`, filters and layout stay, no tile runs SQL. Another failed table: an alert naming the table and status; unaffected tiles still render.

**Contract errors.** If the import, `mount` or the view check fails, the page stops and shows `featherBI: this page's shell does not meet shell contract v3 (…)` as text in `root`. There is no fallback shell and no teardown API.

## Minimal example

For a dashboard with `query: false` and no openable source (`data` and `opening` are empty here; with `page.open` they must repaint and show progress): it returns `queryHost: null`, which the page rejects when the panel is on. It shows no filter bar, tabs or remote progress; the complete plain-DOM shell named below has them.

```js
export const manifest = { shell: 7 };

export function mount(root, page, actions) {
  const add = (tag, parent, text) => parent.appendChild(Object.assign(document.createElement(tag), text == null ? {} : { textContent: text }));
  const header = add("header", root);
  add("h1", header, page.title);
  const main = add("main", root);
  const tiles = page.groups.flatMap(group => group.tiles).map(tile => {
    const card = add("div", main);
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", tile.title);
    const title = add("h2", card, tile.title);
    const value = tile.type === "kpi" ? add("div", card) : null;
    const host = value ? null : Object.assign(add("div", card), { style: "height:320px" });
    return { host, update(p) {
      if ("title" in p) title.textContent = p.title;
      if ("busy" in p) card.setAttribute("aria-busy", String(p.busy));
      if (p.kpi) value.textContent = p.kpi.value;
    } };
  });
  return { tiles, queryHost: null, filters() {}, tab() {}, theme() {}, query() {}, remote() {}, data() {}, opening() {}, alert(kind, message) { add("p", main, message).setAttribute("role", "alert"); } };
}
```

A complete plain-DOM shell with multi-value selectors, range inputs, dates, chips, tabs and remote progress is `tests/fixtures/plain-shell.js` in the featherBI repository.

## Changes from v6

Version 7 (spec 0018, plan 0018) adds `page.params`, `actions.param(name, value)` and `params` in `view.filters({…, params})` (each parameter's current value, by name). The builder and the page reject a `shell: 6` file and name v7. To migrate: change the first line to `shell: 7` and show a control per `page.params` entry that calls `actions.param` and is painted from `view.filters`' `params`; a v6 shell that only changes its first line builds and runs, its parameters stay at their defaults. It also adds `showSql` on each tile entry and the optional `sql(list)` member of a tile handle (spec 0018 §4), and the `control` tile type: a tile entry with `controls: [{kind, name}]` (see `groups`); a shell that does not know it shows its title and the names. Finally `page.lang` and `page.labels` (spec 0018 §5): a shell that writes its own chrome reads its words from `page.labels`.

## Changes from v5

Version 6 is **additive** (spec 0015, ADR 0010; numbered 6 because v0.7.0 already released v5 with spec 0016): `page.open`, `actions.openData(name, files)`, `view.data(…)` and `view.opening(name, busy)` are new. A v5 shell builds once its first line declares v6, but it then shows no **Open data** control and ignores the new members, so a dashboard with openable sources cannot be opened with it; add `page.open`, the control, `view.data` and `view.opening`. The builder rejects v5 and names v6; the page rejects a v5 shell with the same message.

## Changes from v4

Version 5 is **additive** (spec 0016, ADR 0003 decision 6): `page.status`, `page.header` and `page.panels` are new. A v4 shell builds and runs once its first line declares v5; it then ignores both members. The builder rejects v4 and names v5.

## Changes from v3

Version 4 is a **breaking change for every shell** (spec 0012, ADR 0003). The builder rejects v3 and names v4.

| v3 | v4 |
|---|---|
| `export const manifest = { shell: 3 };` | `export const manifest = { shell: 4 };` |
| `page.exploreTable`, `actions.openExplore()`, `actions.closeExplore()` | `page.query`, `actions.openQuery()`, `actions.closeQuery()` |
| The view returns `exploreHost` and `explore(phase)` | `queryHost` and `query(phase)`: `hidden`, `closed`, `open`; no `loading` |
| A tile handle is `{host, update}` | `{host, toolbar, update}`; `toolbar` is a node beside the heading, `null` for a KPI |

Rename the launcher, its dialog and the two members as above, drop the `loading` phase, and add the toolbar node to each non-KPI card. A config with `explore:` still builds, and the key does nothing.

## Changes from v2

Version 3 is a **breaking change for every dashboard**, with or without a custom tile (spec 0009, ADR 0005). The builder rejects v2 before writing output or uploading anything.

| v2 | v3 |
|---|---|
| `export const manifest = { shell: 2 };` | `export const manifest = { shell: 4 };` |
| `page.groups[].tiles[].type` excludes custom tiles | `type` also admits `custom`; give it a stable, sized host as for other non-KPI tiles |
| The renderer owns every non-KPI host's contents | A custom module owns its own host's contents; the shell still owns the card, headings, busy/empty state and tile-attributed error chrome |

All v2 controls and callbacks remain, including `round()`, ranges, multi-value filters, tabs and `defaultDates`. Custom code is trusted browser code, not sandboxed; the author owns its keyboard, labels and focus inside the host.

## Changes from v1 (through v2)

Version 2 is a **breaking change** (spec 0007 §7): a dimension holds a set of values, not one. A v1 shell does not build; port it as follows.

| v1 | v2 |
|---|---|
| `export const manifest = { shell: 1 };` | `export const manifest = { shell: 2 };` |
| `view.filters`: `dims[name]` is the one selected value | `dims[name]` is an array of the selected values, in option order; missing or empty is All |
| `actions.dim(name, value)` selects one value | `actions.dim(name, [value, …])` replaces the set |
| `actions.dim(name, null)` clears the dimension | `actions.dim(name, [])` |
| one chip per active dimension, × clears it | one chip per selected value, × calls `actions.toggle(name, value)` |
| (none) | `actions.toggle(name, value)` adds or removes one value |
| (none) | `page.defaultDates`: the default date range, for the date chip's × (added to v2 before its release) |
| (none) | `page.ranges`, `ranges` in `view.filters`, `actions.range(name, min, max)`: numeric range filters (spec 0008 §6) |

Everything else is as in v1, including `page.design` and the tile `size` that spec 0006 added to it.
