---
name: featherbi
description: Build a single-file BI dashboard (filters, cross-filtering, KPIs, 21 chart presets, pivot, table) from CSV, JSON, Parquet, Excel, SQLite, Delta, Iceberg, DuckLake, Postgres or S3 data. Use when the user wants a dashboard, report or BI view of data files that they can open by double-click or share.
---

# featherBI

You write one `dashboard.yaml`; `build` turns it into one HTML file. Never write HTML, JS or chart code.

## The `featherbi` command

Every command below is written as `featherbi …`. Before the first one, find out how to run it and use that form for the whole task:

1. `command -v featherbi` finds a command: use `featherbi …`.
2. Otherwise `command -v uvx` finds [uv](https://docs.astral.sh/uv/): use `uvx --from git+https://github.com/legout/featherBI@v0.9.0 featherbi …`. Keep the tag; it pins the CLI this skill was written for. featherBI is not on PyPI.
3. Neither: stop and tell the user "featherBI needs an installed `featherbi` command or uv (https://docs.astral.sh/uv/). Install uv and ask again." Do not install anything yourself and do not build the page by hand.

No Node, npm or DuckDB executable is needed. An installed `featherbi` can be older than this skill: if it rejects an option or a config key that this skill documents, say so and suggest updating it (`references/troubleshooting.md`).

## Workflow

1. **Profile** the data. Pass files or DuckDB table expressions:
   `featherbi profile data/sales.parquet "read_xlsx('data/targets.xlsx')"`
   It prints schema, row counts and sample values as JSON. Lakehouse tables (Delta, Iceberg, DuckLake), remote or credentialed sources: read `references/sources.md` first; never put credentials in the config. For private S3 use `featherbi connections scopes` and `profile --connection NAME`; put the selected names in the dashboard’s `connections` list. For a Microsoft OneLake Lakehouse, name a `connection` source (`file: Files/…` or `table: schema.name`) and profile it with the same item paths. For Azure Blob Storage or ADLS Gen2, select an `azure` connection and give the account-qualified path (`az://<account>.blob.core.windows.net/<container>/…` or `abfss://<container>@<account>.dfs.core.windows.net/…`) in a `read` expression or as the `profile` argument. Do not inspect credential files or token files. For a scheduled build in GitHub Actions or GitLab CI, read `references/ci-snapshots.md`.
2. **Pick tiles.** For each question choose a tile type and, for charts, one of the 21 presets in `references/presets.md` (it lists each preset's required result columns). When no preset fits, use a free `echarts` tile (`option` + `bind`, also maps of `world`, `europe` or `germany`) or a `vega` tile (a Vega-Lite spec); both are in `references/config.md`. Every page has a **Query** panel for SQL over the snapshot; its placement is `query:` (see step 3).
3. **Write `dashboard.yaml`** following `references/config.md`. Source paths are relative to the config file. **Query placement**: for a *new* dashboard whose request has no `query` choice, ask once, even for a specific request that skips brainstorming: recommend `dock` (default), offer `tab` and `off` (`query: false`). Honor an explicit choice without asking; do not ask on a rebuild or an existing config, and the CLI never prompts. Keys and save behavior: `query` in `references/config.md`. **Open data**: for a dashboard over a recurring export (weekly or monthly files of one layout), ask once whether viewers should open new files themselves (default yes) and then write `open` on that source (`references/config.md`, *Open data*). Another look (brand colours, logo, font, high contrast): `theme:`, see `references/themes.md`.
4. **Build**:
   `featherbi build dashboard.yaml`
   Add `--out <path>`, `--offline` (everything inlined, opens with no network) or `--split` (folder, needs a web server). The page runs on upstream `duckdb-wasm` unless the config sets `engine: haybarn`; both work with `--offline`. Details in `references/config.md`. `--remote s3://<bucket>/<prefix>` puts the data in a bucket behind expiring links; it is **unqualified**, read `references/remote.md` before using or recommending it.
5. **While iterating on a dashboard, use the preview.** `featherbi serve dashboard.yaml` watches the project folder, rebuilds `dist/<name>.html` on every change and serves it on `127.0.0.1`; it prints the address. The author opens it in any browser and the page reloads after each build, with filters and the open tab kept. A failed build leaves the last good page and prints the error where `serve` runs. Write all files of a change first, then let it rebuild: changes within a moment count as one. To build and reload deliberately, for example after several files or from a script, run `featherbi build dashboard.yaml --notify`. Stop `serve` with Ctrl+C; `dist/` stays. Each build is a full build; `serve` prints its time and marks it when it is above two seconds.
6. **On error**, the message names the tile (`tile "<id or number>": …`) or source. Fix that tile or source in the config and rebuild. See `references/troubleshooting.md`. Do not change the CLI or its assets.
6. **Report** to the user the output path and its size, as the build prints them, plus any warning. Say how to open it (double-click; `--split` via `python3 -m http.server`).

`references/…` paths are relative to the skill folder (`skill/featherbi/` in a checkout, or wherever `npx skills add` put it). Paths given to the CLI (config, `--out`, `profile` files) are relative to where you run it.

## Brainstorming mode

When the user names data but not what to show, or asks for ideas, read `references/brainstorm.md` and: (1) profile, (2) guess the domain from `references/domains.md` and say why, (3) ask at most five questions with defaults, one of them the `design`, (4) propose 3 ideas with 4–8 tiles each, (5) build the picked one. A specific request skips the mode. Never invent data.

## Rules

- Every tile SQL reads only snapshot tables (the source names) and core DuckDB functions, and puts `{{filters:<table>}}` in each `WHERE`.
- Write repeatable source SQL: no clock functions, no `random()`. The same config, data and DuckDB give a byte-identical file.
- `format: percent` takes a ratio (0.25 → 25 %). A SQL value already multiplied by 100 takes `{ unit: "%" }` instead; both together show 100 times the value.
- Credentials never go in the config.
- Do not claim a remote source works unless `references/sources.md` marks it verified. `--remote` is unqualified until `references/remote.md` says otherwise.
- Both engines work with `--offline`: upstream `duckdb-wasm` (the default) and `engine: haybarn`. `--offline` cannot be combined with `--split`.
