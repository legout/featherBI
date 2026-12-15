# Spec 0019: Live lakehouse sources in the page

Status: **approved, revision 2** (owner, 2026-12-15). The owner accepted §10, then confirmed HTTPS, one Parquet file per source, SQL tables in place of `source:` paging, and Delta log replay in DuckDB SQL at build and view time.

Builds on: [spec 0001](2026-11-24-0001-featherbi-v1.md) (sources, filters), [spec 0015](2026-12-11-0015-open-data.md) (the source contract; a page that reads data itself), [spec 0002](2026-11-24-0002-remote-snapshot.md) (bucket CORS, presigned URLs). Architecture: [ADR 0001](../adr/0001-dashboard-stack.md) postponed a per-source live mode and allows Delta "only as snapshots"; [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) keeps secrets out of the page; [ADR 0010](../adr/0010-open-local-data-in-the-page.md) makes DuckDB the only reader. Evidence: **probe 2026-12-15** — a browser probe with featherBI's pinned engine (`@duckdb/duckdb-wasm` 1.33.1-dev127.0, DuckDB v2.0.1) against the hand fixture as DuckLake, Iceberg and Delta, served over HTTP with CORS `*` and Range, from `file://` and over http in Chrome and Firefox. The probe did **not** test: Delta checkpoints, deletion vectors or column mapping; real S3 or Iceberg REST catalogs with auth; presigned URLs for lakehouse files; Haybarn as the running engine (its extension CDN was only checked for file availability); large lakes and speed; and it drove the engine directly, not featherBI's renderer and its extension shim.

## Goal

A dashboard whose table lives in a lakehouse — DuckLake, Iceberg, Delta, or Parquet on object storage — reads it **at view time, in the browser**, straight from the URL the author names. Tiles, filters and the Query panel work as over a snapshot table; the header says the data is live and when it was read. The author marks the source `live`; the build checks the tiles once against the real lake and embeds no rows.

## 1. Config and build

A source becomes live with `live`, naming the lake by format (exactly one):

```yaml
sources:
  sales:
    live:
      ducklake: "https://lake.example/sales.ducklake"   # the catalog file
      table: sales                                       # the table inside that catalog
  web:  { live: { iceberg: "https://lake.example/web_ice" } }     # the table's directory
  logs: { live: { delta: "https://lake.example/logs_delta" } }    # the table's root, holds _delta_log/
  raw:  { live: { parquet: "https://lake.example/year=2026/sales.parquet", hive: true } }
```

- Exactly one of `ducklake`, `iceberg`, `delta`, `parquet`. `table` only with `ducklake` (required there); `hive` is a boolean only for `parquet`. Name one Parquet file per source (path ending in `.parquet` before any query string); HTTP does not expand globs. Each broken rule stops the build naming the source and the key.
- `live` cannot be combined with `read`, `attach` or `open`: the live table is the table as the lake holds it, unprepared. A URL must be `https://`; `http://` passes only for a localhost host (test fixtures). `s3://` is not a live URL; a public bucket is reached by its `https://` address.
- The DuckLake catalog’s `data_path` follows the same URL rule, including the loopback test exception. A local filesystem path stops the build and names the source.
- A `table` tile with `source:` naming a live source stops the build: that tile pages by the snapshot's `__row` column, which a live table does not have. A `table` tile with `sql` (capped at 1 000 rows, filters pushed into the lake) works over a live source.
- The build reads each live source with its native DuckDB — `ATTACH 'ducklake:…' (READ_ONLY)`, `iceberg_scan`, Delta log replay (§3), `read_parquet` — and checks every tile, dim, range and `date` against it as against a snapshot table. The table's column names and types become the source's **contract** (as spec 0015's) and travel into the page with the source's URL and, for DuckLake, its `table`. An unreachable source stops the build naming it and the HTTP status.
- **No rows are embedded** for a live source; there is no fallback snapshot. A live source's location ships in the page, as an openable source's `read` does (ADR 0010's exception pattern).
- `--offline` builds live pages: it inlines the extensions (§4); the data URLs are still fetched, that is the point. `--remote` refuses a config with a live source, naming it — mixing uploaded snapshot tables and live tables is a later revision.

## 2. The page

- At start, before the first tile round, the engine attaches or reads each live source and creates a **view** under the source's name (not a copy, so DuckDB can push predicates into the scan): `ATTACH 'ducklake:<url>' AS … (READ_ONLY)` then the `table`; `iceberg_scan('<url>', allow_moved_paths = true)` (the probe failed on the `metadata.json` file itself — the table directory is the address); `read_parquet('<url>', hive_partitioning = …)`; Delta through the log (§3).
- The page checks each live table against its contract; a mismatch makes it a failing source (§6). Everything derived from data — filter options, range bounds, the default date range, the header line — is recomputed from the live tables, exactly as after an open (spec 0015 §3).
- Recomputing the filter options and bounds reads each dimension, range and date column of a live table once at start (one `DISTINCT` or `min`/`max` per column, comparable to one tile each); the first tile round waits for it.
- Tiles, the Query panel and Download run over live tables as over snapshot tables (neither Query completion nor its starter statement assumes a `__row` column), through the same `{{filters:…}}` expansion: a filter is a `WHERE` predicate with a bound value on the live table, so the lakehouse can prune files and row groups on it. (Probe 2026-12-15: the EU predicate over the attached DuckLake returned 850; it used literals, so whether bound parameters prune the same is verified in the implementation.)
- The data status gains one pair per live source: `{label: "Live", value: <local read time>}`, "not read" for a source that failed. This is `page.status` data (§7). Open data and remote snapshots are unchanged: `open` sources open files as before, `--remote` pages behave as before.
- No polling, no refresh: reloading the page re-reads the lake. Tiles over a live source stay busy until its read completes, as a slow snapshot download keeps them busy.

## 3. Delta through the log

Both the build and the page read the log in **DuckDB SQL**. There is no wasm `delta` extension for the pinned engine. Native `delta_scan` also failed against the loopback HTTP fixture; it remains the independent reference on the local copy. The HTTP probe read the three numbered commits in SQL and matched that reference (two active files, 8 rows, 1,100.00).

1. Read `_delta_log/_last_checkpoint`. When present, start with the checkpoint’s active files, protocol and metadata. Start at version 0 if the marker is missing.
2. Read subsequent newline-delimited commits by name (`<20-digit version>.json`, starting **after** the checkpoint) until the first missing version. Only a 404 for the optional marker or next commit means absence. An unreadable referenced checkpoint, denied request or network error fails the source; never serve a partial result.
3. Apply actions in version order: a removed file stays out unless added again later. Use `read_parquet` with `union_by_name` on active files only. Do not glob the folder. Treat log paths as data, not SQL.
4. Refuse deletion vectors, column mapping and unknown or unsupported reader features by name, both at build time and if the protocol changes after the build. Do not silently include deleted rows. The page isolates this failure as in §6.

## 4. Engine and extensions

- `vendor.lock.json` pins `httpfs`, `ducklake`, `iceberg`, `avro` and `json` beside `parquet`, each with the URL and hash from the engine's own extension CDN, for **both** engines. Probe 2026-12-15: all five exist for DuckDB v2.0.1 `wasm_eh` on both `extensions.duckdb.org` and the Haybarn CDN (checked with a Range GET; only upstream's engine ran in the browser).
- A page loads only what its live sources need, through the same `startEngine` shim that pins `parquet` today: every live source needs `httpfs`; `ducklake` → `ducklake`; `iceberg` → `iceberg` and `avro` (its manifests are Avro); `delta` → `json`; `parquet` → nothing further. (The probe fetched all five across its steps without per-format attribution; acceptance fixes the mapping.) A page without live sources requests exactly the URLs it requests today.
- `--offline` inlines them as it inlines `parquet`. Approximate sizes (Haybarn's builds, probe 2026-12-15): httpfs 1.3 MB, ducklake 5.3 MB, iceberg 6.5 MB, avro 1.1 MB, parquet 4.9 MB.

## 5. Access and security (ADR 0008)

- **v1: public or presigned URLs only.** The `https://` URL answers anonymous GET and HEAD with Range. No credentials in the config, the page or the build. A presigned URL must cover every object the source reads — catalog, metadata and data files; a lake whose metadata names private paths needs a public bucket or a proxy in front. Presigned lakehouse URLs were not probed.
- **CORS:** the bucket allows GET/HEAD, allows the `Range` request header, and exposes `Content-Length`, `Content-Range` and `Accept-Ranges` (the engine reads Parquet footers by range); `Origin: null` from a `file://` page must pass, as spec 0002 requires.
- **Trust boundary.** The asset is the lake data behind the URLs (and, only if credentials ever come, a viewer's secrets). The attacker is whoever controls that host or its DNS, or anyone holding the HTML — a presigned URL is a bearer link, as an embedded file is forever. The native builder reads the author's chosen source; the browser reads it again with the pinned WASM engine. Treat metadata, paths and results as data, never as executable SQL or HTML. Entering credentials in the page (RAM-only, never stored) would put a viewer's secrets into a bearer artifact anyone can copy and re-serve — a later owner decision (4), not v1.
- The build's check is a point-in-time guarantee, as any snapshot is: the lake can change shape after the build; the page's contract check (§2) catches it at view time.

## 6. Guards and errors

- A failing live source shows **one page alert** naming the source, with one of three kinds, mapped from the engine's error: **CORS/network** (no response: blocked, offline, unreachable), **403/expired** (a presigned URL past its lifetime), **404/missing** (path, table or bucket). A contract mismatch is a fourth message naming the column, in spec 0015's wording. Tiles over a failing source show their error state; every other source and tile keeps working.
- Offline (`file://` without network, or a blocked host): the network/CORS alert above; the page, its engine and its snapshot sources load as today.
- A scan budget or row cap is owner decision 5; v1 has none — tiles aggregate, and a default LIMIT would change every figure.

## 7. Shell contract

No change; `shell: 7` stays. The `Live` pair is `page.status` data a shell already renders, failures arrive through the existing `view.alert`, and nothing new mounts or changes shape.

## 8. Acceptance examples

All on the hand fixture (`fixtures/hand`) as a lake served over HTTP with CORS `*` and Range (the probe's `serve.py`), built with the real CLI, opened in Chrome and Firefox, 0 console errors:

1. **DuckLake.** `live: {ducklake: …, table: sales}`: the Revenue KPI shows `$2,260.50`; region EU shows `$850.00`; the data status shows `Live` and the local read time; selecting EU re-runs the KPI against the lake.
2. **Iceberg.** The table directory through `iceberg_scan`: `$2,260.50`, EU `$850.00`.
3. **Delta after append+delete.** Two EU rows appended and the US rows deleted: 8 rows, `$1,100.00`, the native `delta_scan` truth; with a checkpoint written, the same figures. Unsupported reader features stop the build or, if introduced afterwards, fail just this source.
4. **file://.** Examples 1–3 from a `file://` page (`Origin: null` passes the CORS rule).
5. **CORS-blocked.** The same fixture served without the CORS rule: one alert names the source and says CORS/network; a snapshot source on the same page still renders, the live source's tiles show their error state.
6. **Unchanged without live sources.** The hand fixture without `live` requests exactly the assets it requests today and renders spec 0005 acceptance 1's page.
7. **Offline build.** An `--offline` page with a live source makes no CDN request (the extensions are inlined) and reads the lake; with the host blocked it shows the alert of example 5.
8. **Build checks.** Two format keys under `live`, `live` with `read`, `ducklake` without `table`, an `ftp://` or `s3://` URL, a Parquet glob, a DuckLake catalog whose `data_path` is local, a `table` tile with `source:` over a live source, `--remote` with a live source: each stops the build naming the source and the key (or the tile).
9. **Parquet.** One HTTP file: `$2,260.50`, EU `$850.00`. Changing the file after the build changes the figures on reload; an incompatible column is reported by name.

## 9. Non-goals

- Writes to the lake; anything but reading.
- Postgres/MySQL/SQL Server DuckLake catalogs from the browser (no TCP sockets); the file catalog over HTTPS is the v1 path.
- Iceberg REST catalogs with auth in v1.
- Haybarn-specific prefetch beyond the existing shim, unless the implementation needs it.
- Live refresh or polling; a per-tile or per-source cache.

## 10. Owner decisions (2026-12-15, all as proposed)

1. **Config shape:** the `live:` mapping with one format key, HTTPS URLs (loopback HTTP for tests), one URL per Parquet source; use SQL rather than `source:` paging.
2. **Fallback snapshot:** none; a live source embeds no rows.
3. **Delta protocol features:** refuse deletion vectors, column mapping and unsupported reader features by name. Use DuckDB SQL over the log at build and view time.
4. **Credentials entered in the page:** not in v1; a later decision with the risks in §5.
5. **Scan budget / row cap:** none in v1.
6. **ADR 0001 and CONTEXT.md:** amended with this revision (the per-source live mode is this spec; **Live source** and the **Snapshot** wording).

## Capture checkpoint

- **Vocabulary:** add **Live source** (a source marked `live`, read from its lakehouse URL in the page at view time) to `CONTEXT.md`.
- **Decision:** ADR 0001 amendment (owner decision 6); no new ADR.
- **Docs:** `references/config.md` (`live` and its keys), `references/sources.md` (lakehouse URLs and the bucket CORS rule), CHANGELOG.
- **Uncertainty:** the probe's gaps — presigned lakehouse URLs, real S3, Iceberg REST, Haybarn as the running engine, checkpoints, deletion vectors, column mapping, large lakes and speed; whether bound filter parameters prune like literals; the exact per-format extension set; the wording of the three network error kinds is the implementer's within §6.
- **Plan:** [plan 0019](../plans/2026-12-15-0019-live-lakehouse-sources.md) splits: build-side native read and contract; the page's attach per format; the Delta log SQL; extension pinning and the offline inline; the `Live` status pair; alerts and the error mapping.
