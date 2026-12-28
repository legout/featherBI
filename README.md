# featherBI

Documentation: **<https://legout.github.io/featherBI/>** (tutorial, how-to guides, reference and explanation).

A command-line builder that turns a short `dashboard.yaml` into one HTML file: KPIs, 21 chart presets, pivot, table, filters with cross-filtering, and a download of every tile's rows. The recipient double-clicks the file; no server. An agent skill (`skill/featherbi`) teaches agents to write the config and run the same CLI.

## Install

featherBI is a Python package with a `featherbi` command. It needs [uv](https://docs.astral.sh/uv/) (or any Python >= 3.13 installer); no Node, npm or DuckDB executable. The DuckDB engine and the page assets come with the package. Install it with uv:

```sh
uv tool install featherbi==0.10.0
featherbi build dashboard.yaml
```

Without installing, run the same release with `uvx`:

```sh
uvx featherbi@0.10.0 build dashboard.yaml
```

The [GitHub release](https://github.com/legout/featherBI/releases/tag/v0.10.0) also provides the Python wheel and source archive.

## Use

A minimal example, from the folder that holds the data:

```yaml
# dashboard.yaml
title: Sales
sources:
  sales: { read: "read_parquet('sales.parquet')" }
tiles:
  - { id: revenue, type: kpi, title: Revenue, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

```sh
featherbi profile sales.parquet       # schema, row count and samples as JSON
featherbi build dashboard.yaml
featherbi --help
```

Output modes: default (one file in `dist/`, JS from a CDN), `--offline` (everything inlined), `--split` (folder, serve it over HTTP). The page runs on upstream `duckdb-wasm` unless the config sets `engine: haybarn`; both work with `--offline`. The config reference is `skill/featherbi/references/config.md`; worked examples are in `examples/`.

On supported charts, **Zoom**, **Pan** and **Undo zoom** adjust the viewport without changing filters. Linked guides compare the same time or numeric coordinate across eligible plots. ECharts **Inspect** isolates legend series and adjusts highlighting on preset-generated continuous colour scales. Authored free-ECharts `dataZoom` and Vega scale bindings stay in charge of their navigation; an author-supplied `visualMap` keeps its own behavior and has no page highlighting controls.

Every chart tile's **Download** menu exports its rows as CSV, Parquet or Excel and, for ECharts and Vega-Lite, the current plot as PNG. The PNG is rendered locally at twice the displayed resolution, including axes, the visible legend, the current zoom and committed selection; tile controls, tooltips and hover guides are omitted. It contains only the chart, not its title or the rest of the dashboard, and is offered only while a plot is available. Zoom changes the view, not the filters; a committed selection is filter state. Exporting does not change either. If the browser cannot render the PNG, retry it or download the rows instead; the dashboard remains usable.

With an agent, install the skill (`npx skills add legout/featherbi`) and ask: "build a dashboard of revenue by region and month from `data/sales.parquet`". It profiles the data, writes `dashboard.yaml` and runs the CLI. The skill is authoring guidance only; the CLI does not need it.

## Development

Python package: `uv run --locked featherbi …` from the checkout. The tests and asset tools use Node >= 22 and the DuckDB CLI >= 2.0: `npm ci`, then `npm test` (node:test and Playwright: everything in Chrome, a smoke run in Firefox; builds go through the Python CLI). Rebuild the CSS with `npm run build:css`. Specs and decisions are in `project/`; terms in `CONTEXT.md`.

## The old npm package

`featherbi` on npm is retired; the builder is the Python package above ([ADR 0006](project/adr/0006-standalone-python-builder.md)).

## License

MIT, see [LICENSE](LICENSE). Bundled third-party libraries keep their own licenses (pinned in `src/featherbi/assets/vendor.lock.json`).
