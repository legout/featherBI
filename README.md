# featherBI

A command-line builder that turns a short `dashboard.yaml` into one HTML file: KPIs, 21 chart presets, pivot, table, filters with cross-filtering, and an Explore view. The recipient double-clicks the file; no server. An agent skill (`skill/featherbi`) teaches agents to write the config and run the same CLI.

## Install

featherBI is a Python package with a `featherbi` command. It needs [uv](https://docs.astral.sh/uv/) (or any Python >= 3.13 installer); no Node, npm or DuckDB executable. The DuckDB engine and the page assets come with the package. Pin the version, in CI as well:

```sh
uvx featherbi@0.1.0 build dashboard.yaml
```

**Not yet published:** 0.1.0 is the first planned release and is not on PyPI yet, so the command above works only after that release. Until then, run the CLI from a checkout of this repository:

```sh
uv run --locked --project /path/to/featherBI featherbi build dashboard.yaml
```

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
uvx featherbi@0.1.0 profile sales.parquet       # schema, row count and samples as JSON
uvx featherbi@0.1.0 build dashboard.yaml
uvx featherbi@0.1.0 --help
```

Output modes: default (one file in `dist/`, JS from a CDN), `--offline` (everything inlined), `--split` (folder, serve it over HTTP). The page runs on upstream `duckdb-wasm` unless the config sets `engine: haybarn`; both work with `--offline`. The config reference is `skill/featherbi/references/config.md`; worked examples are in `examples/`.

With an agent, install the skill (`npx skills add legout/featherbi`) and ask: "build a dashboard of revenue by region and month from `data/sales.parquet`". It profiles the data, writes `dashboard.yaml` and runs the pinned CLI. The skill is authoring guidance only; the CLI does not need it.

## Development

Python package: `uv run --locked featherbi …` from the checkout. The tests and asset tools use Node >= 22 and the DuckDB CLI >= 2.0: `npm ci`, then `npm test` (node:test and Playwright: everything in Chrome, a smoke run in Firefox; builds go through the Python CLI). Rebuild the CSS with `npm run build:css`. Specs and decisions are in `project/`; terms in `CONTEXT.md`.

## The old npm package

`featherbi` on npm is retired; the builder is the Python package above ([ADR 0006](project/adr/0006-standalone-python-builder.md)).

## License

MIT, see [LICENSE](LICENSE). Bundled third-party libraries keep their own licenses (pinned in `src/featherbi/assets/vendor.lock.json`).
