# Command line

```text
featherbi build <dashboard.yaml> [--out <path>] [--offline | --split | --remote s3://<bucket>/<prefix> [--expires <n>h|<n>d]] [--shell <file>] [--notify [--port <n>]]
featherbi serve <dashboard.yaml> [--shell <file>] [--port <n>] [--debounce <s>]
featherbi profile [--connection NAME] <source>…
featherbi connections {list,scopes,test NAME}
featherbi --version
```

Errors start with `featherbi:` and exit with status 1. A failed build writes nothing.

## `build`

Reads the sources, checks every tile's SQL, and writes the dashboard.

| Option | Meaning |
|---|---|
| `--out <path>` | Output file (default and `--offline`) or folder (`--split`). Default: `dist/<name>.html` or `dist/<name>` next to the config. A relative `--out` resolves from your working directory. |
| `--offline` | Inline every library and the engine so the page opens with no network. |
| `--split` | Write `index.html` plus one Parquet file per source. Serve it over HTTP; it does not open from `file://`. The folder must be new, empty, or an earlier split build. |
| `--remote s3://<bucket>/<prefix>` | Upload snapshots to a bucket and embed presigned links. Cannot combine with `--offline` or `--split`. Needs `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`; optional `AWS_SESSION_TOKEN`, `AWS_REGION`, `AWS_ENDPOINT_URL`. |
| `--expires <n>h\|<n>d` | Lifetime of `--remote` links, `1h` to `7d` (default `7d`). Needs `--remote`. |
| `--shell <file>` | Render the page chrome with another shell module (contract v7). |
| `--notify` | Tell a running `serve` for this config to reload. |
| `--port <n>` | The `serve` port to notify (default 8790). |

## `serve`

Watches the project folder, rebuilds on a change and serves the page on `127.0.0.1`.

| Option | Meaning |
|---|---|
| `--port <n>` | Port (default 8790, or the next free one). |
| `--debounce <s>` | Seconds to wait for further changes before one build (default 0.3). |
| `--shell <file>` | Build with this shell; a change to it rebuilds. |

The page's **Keep as tile** action writes into your dashboard file and works only through `serve`.

## `profile`

Prints a JSON array, one object per source, and never writes files.

```sh
featherbi profile sales.parquet
featherbi profile "read_csv('sales.csv')"
featherbi profile --connection reports "read_parquet('s3://reports/2026.parquet')"
```

An argument is a DuckDB table expression or a file. With exactly one OneLake connection selected it may also be an item path such as `Files/sales.parquet` or `Tables/dbo/sales`. Repeat `--connection` to select several.

Each entry has `source`, `schema`, `count` (exact), `samples` and `sampled`. Each schema column has `name`, `type`, `nulls`, `distinct`, and for numbers and dates `min` and `max`; text columns with at most 50 distinct values have `top`; dates have `step`. Above 5,000,000 rows statistics use a fixed-seed sample of 1,000,000 rows.

## `connections`

| Subcommand | Meaning |
|---|---|
| `list` | List the connections in the local catalog. |
| `scopes` | Show which scopes each connection covers. |
| `test NAME` | Check that the connection's secret can be created locally. It does not test storage permissions. |

See the [connections catalog](connections.md).
