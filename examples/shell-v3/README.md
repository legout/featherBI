# A shell, contract v3

The smallest complete shell: `shell.js`, 151 lines without any styling. It shows every part of the shell contract
(`references/shell.md` in the skill) in one file: header, filters with their chips, sections and tabs, the tile cards
with their busy, empty and error states, the KPI value and sparkline, the Explore dialog, remote progress and alerts.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml --shell shell.js

A shell is one self-contained browser module. Its first line must be exactly `export const manifest = { shell: 3 };`;
the build checks that line and nothing else. `build --shell <file>` uses it instead of the installed default, so one
config can be built with any shell. The built page carries the shell's bytes; the file is not needed when it is opened.

## Migrating from v2

A v2 shell is rejected before anything is written, with a message naming the file and the expected first line. v3 adds
one thing: a tile of `type` `custom` needs a host like the other non-KPI tiles, and the shell must not assume that a
tile's type is one of `kpi`, `echarts`, `pivot`, `table` or `text`. Everything else of v2 is unchanged. Change the first
line, add nothing else, and the shell builds; if it handles tiles by their type, handle `custom` as `echarts` is handled.
