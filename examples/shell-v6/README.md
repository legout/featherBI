# A shell, contract v6

The smallest complete shell: `shell.js`, 174 lines without any styling. It shows every part of the shell contract
(`references/shell.md` in the skill) in one file: header, filters with their chips, sections and tabs, the tile cards
with their busy, empty and error states, the KPI value and sparkline, remote progress and alerts.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml --shell shell.js

A shell is one self-contained browser module. Its first line must be exactly `export const manifest = { shell: 6 };`;
the build checks that line and nothing else. `build --shell <file>` uses it instead of the installed default, so one
config can be built with any shell. The built page carries the shell's bytes; the file is not needed when it is opened.

## Migrating from v5

A v5 shell is rejected before anything is written. v6 adds the members that let a viewer open their own files (spec 0015): `page.open` (the openable sources), `actions.openData(name, files)`, `view.data({dimensions, ranges, defaultDates, status, headerLine, message})` (the data-derived values again after an open) and `view.opening(name, busy)`. Add a file input per `page.open` entry, make `view.data` repaint the filter controls and the header status, and change the first line.

## Migrating from v4

A v4 shell is rejected before anything is written. v5 adds `page` members (spec 0016): `page.status` (the header line as `[{label, value}]` pairs) and `page.header` (`{title, status}`, the author's header choices) and `page.panels` (`{sections, filters}`). A v4 shell that ignores them works unchanged: change the first line.

## Migrating from v3

A v3 shell is rejected before anything is written. v4 renames the Explore members to the query panel's (`exploreTable` → `query`, `openExplore`/`closeExplore` → `openQuery`/`closeQuery`, the view's `exploreHost`/`explore(phase)` → `queryHost`/`query(phase)`, without the `loading` phase) and adds `toolbar` to every non-KPI tile handle: a node beside the heading for the renderer's Download menu. Delete the launcher and its dialog, add the node, change the first line.

## Migrating from v2

A v2 shell is rejected before anything is written, with a message naming the file and the expected first line. v3 adds
one thing: a tile of `type` `custom` needs a host like the other non-KPI tiles, and the shell must not assume that a
tile's type is one of `kpi`, `echarts`, `pivot`, `table` or `text`. Everything else of v2 is unchanged. Change the first
line, add nothing else, and the shell builds; if it handles tiles by their type, handle `custom` as `echarts` is handled.
