# featherBI

featherBI turns a short `dashboard.yaml` and your data into **one HTML file**: KPIs, charts, pivots, tables, filters with cross-filtering, and a download for every tile. The recipient double-clicks the file. There is no server to run.

The builder is a Python command, `featherbi`. It reads your sources with DuckDB, checks every tile's SQL against them, and writes a page whose own DuckDB engine runs the tiles in the browser.

!!! note "Install source"
    Run the CLI from [PyPI](https://pypi.org/project/featherbi/) with uv:

    ```sh
    uvx featherbi@0.10.0 --help
    ```

    You need [uv](https://docs.astral.sh/uv/) and nothing else: no Node, no DuckDB executable.

## Where to start

- **[Tutorial: build your first dashboard](tutorials/first-dashboard.md)**: profile a CSV, write a config, build a page, filter it. About ten minutes.
- **[How-to guides](how-to/output-modes.md)**: pick an output mode, read a lake live in the browser, build from private cloud storage.
- **[Examples](examples.md)**: every design, theme and preset, with the example that shows it.
- **[Gallery](gallery.md)**: eight live example dashboards with screenshots, one per design.
- **[Reference](reference/cli.md)**: commands and flags, config keys, the connections catalog.
- **[Explanation](explanation/boundaries.md)**: what is snapshot and what is live, what the page contains, and who can read it.

## Source of truth

These pages summarize the project. The full config reference, the per-source notes and the specs live in the repository: [`skill/featherbi/references/`](https://github.com/legout/featherBI/tree/main/skill/featherbi/references) and [`project/`](https://github.com/legout/featherBI/tree/main/project). Where the two differ, the repository wins; please [open an issue](https://github.com/legout/featherBI/issues).
