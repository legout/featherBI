# Read live lakehouse data

Use a `live` source when the browser should read a table when the page opens, not when you build. A normal source is a [snapshot](../explanation/boundaries.md): the rows are fixed at build time.

## Declare the source

Replace `read` with `live`, naming exactly one format:

```yaml
sources:
  sales:  { live: { parquet: "https://lake.example/year=2026/sales.parquet", hive: true } }
  events: { live: { iceberg: "https://lake.example/events" } }
  logs:   { live: { delta: "https://lake.example/logs" } }
  orders: { live: { ducklake: "https://lake.example/sales.ducklake", table: orders } }
```

- **Parquet**: one file per source. HTTP does not expand globs. `hive: true` reads partition keys from the path.
- **Iceberg**: the table directory.
- **Delta**: the table root that holds `_delta_log/`.
- **DuckLake**: the catalog file and its `table`; the catalog's data path must be HTTPS too.

URLs must be `https://`. `http://` works only for localhost, which is for tests. `s3://` is not a live URL; use the bucket's public `https://` address or a presigned URL.

## Write tiles for it

A `table` tile pages a live source like any other, with `source:` and `columns:` or with `sql:`. The viewer's browser asks the lake for each page, so there is no row cap; add `ORDER BY` when the first page should show the newest rows:

```yaml
- type: table
  title: Latest orders
  sql: "SELECT * FROM orders WHERE {{filters:orders}} ORDER BY order_date DESC"
```

## Build and check

```sh
featherbi build dashboard.yaml
```

The build reads the real table once, checks every tile against it and records its column names and types, but embeds no rows. It stops with the source name and HTTP status when the lake is unreachable. `--remote` refuses a config with a live source.

## Prepare the host

The browser reads the files with HTTP range requests, so the host needs:

- anonymous GET and HEAD for **every** object the table reads (catalog, metadata and data files);
- CORS that allows the `Range` request header and `Origin: null` for pages opened from `file://`, and exposes `Content-Length`, `Content-Range` and `Accept-Ranges`;
- for Delta, a **404** (with CORS headers) for a missing `_last_checkpoint` or next commit. Any other error fails the read.

Delta tables with deletion vectors, column mapping or v2 checkpoints are refused by name; use a snapshot with `delta_scan` for those.

## What the viewer sees

On open the page reads each live table, recomputes filter choices, bounds and dates, and shows a **Live** status with the local read time. Reload to read again; there is no polling. A source that fails shows **Not read** and an alert; other sources keep working.

## Offline libraries, live data

`--offline` inlines the DuckDB extensions the page needs, so the browser contacts the lake and no CDN. If the lake is unreachable the page still opens and its snapshot tiles work. For a report that must show every figure with no network, use snapshots.

!!! warning "The URLs are in the page"
    Anyone with the HTML can read its live URLs, including a presigned one, and the data behind them. Never put credentials in a live URL you do not want shared. Private lakes are not supported for live reads; use a [snapshot build](private-cloud.md).
