# Changelog

## Unreleased

- **Query placement docs and example.** The authoring skill asks where Query goes (recommending `dock`, offering `tab` and `off`) when it creates a new dashboard without a choice, and the config reference documents `query: dock | tab | false` and where **Keep as tile** saves. New `examples/query-panel/dashboard-tabs.yaml` shows `query: tab` with Overview and Detail tabs. The placement and tabbed save are not in v0.4.0.

## 0.4.0 - 2026-12-09

First GitHub release of the standalone Python builder. The old npm package is retired.

### Install and build

- Install the `featherbi` command with uv from tag `v0.4.0` or from the release wheel. A Python 3.13 or newer installation is enough; Node, npm, and a standalone DuckDB executable are not needed. The wheel ships the CLI, templates, schema, themes, and browser assets and uses the DuckDB 2.0.1 Python binding.
- `featherbi serve` rebuilds and reloads a dashboard as its source files change, keeping the last good page if a build fails. `build --notify` hands a successful rebuild to the preview server.
- Default, `--offline`, and `--split` builds remain available, as does `--remote` for the documented stores. Upstream DuckDB-Wasm is the default browser engine; `engine: haybarn` remains available, including offline.

### Dashboards

- **Selection everywhere.** `select:` links supported mark clicks, legend entries, spans, rectangles, and lasso gestures to dashboard filters on ECharts presets, free ECharts, maps, and Vega-Lite. Legacy `click:` and `brush:` stay compatible. Up to 200 selected keys can be shared in the link; larger sets stay applied on the page with a notice. Chart actions support keyboard and touch, and `zoom: {sync: …}` shares compatible view windows without changing filters. See [the worked examples](examples/selection).
- **Query and Download.** The Query panel replaces Explore, with a CodeMirror SQL editor, result tables or ECharts, and **Keep as tile** in preview mode. Chart and table tiles export CSV, Parquet, and Excel. Table tiles now use Tabulator instead of AG Grid.
- **More tiles.** Free ECharts options and data bindings, Vega-Lite with linked selections, and embedded world, Europe, or Germany maps. Trusted custom tiles can bundle local JavaScript, styles, and declared images.
- **Layout and readability.** Four designs, tile sizes, and keyboard-operated tabs. The default `classic-bi` design has a side filter panel. Color contrast warnings and wrapped long filter chips help keep dense dashboards readable.

### Migration

- **Custom shells must use contract v4.** Older manifests are rejected. The Explore hooks have been replaced by Query hooks, and tile handles now provide a toolbar slot. The old `explore:` key is ignored; set `query: false` to omit the Query panel. See the [shell migration reference](skill/featherbi/references/shell.md).
- The old Node builder and npm installation are no longer supported. The optional [authoring skill](skill/featherbi) uses the same pinned Python CLI.

### Validation

- The selection examples were verified offline in Chromium and Firefox. The CI smoke keeps five browser-sensitive Firefox journeys and runs the full browser suite in Chromium. The intermittent Tabulator Reset/sort failure seen in CI was not fixed in this release.
