# Remote source handoffs

Reference for the sources that need a network, a server or a login. Local files (CSV, JSON, Parquet, XLSX, SQLite, Delta, Iceberg, DuckLake with a local catalog) are covered by the CI fixtures; the lakehouse formats are shown under *Lakehouse tables*. A local file source can also be `open`, so a viewer opens their own file in the built page (`open` in `config.md`).

## Lakehouse tables

Delta Lake, Apache Iceberg and DuckLake tables are sources like any other: the build reads the table **at its current version** and the page gets a snapshot by default. The local cases are covered by tests (`fixtures/formats`, `python-tests/lakehouse.test.mjs`); remote storage follows the S3 rules below.

| Format | Source | Notes |
|---|---|---|
| Delta Lake | `read: "delta_scan('path/to/table')"` | The table directory (with `_delta_log/`). DuckDB applies the log, so removed files are not read. |
| Apache Iceberg | `read: "iceberg_scan('path/to/table', allow_moved_paths = true)"` | The table directory or a `…metadata.json` file. `allow_moved_paths` when the metadata holds absolute paths from another machine. A REST catalog: see *Iceberg REST catalog*. |
| DuckLake | `attach: "ducklake:path/to/catalog.ducklake"` + `table: <name>` | A catalog file (DuckDB or SQLite). A catalog in Postgres is not covered yet; ask the owner. |

```yaml
sources:
  orders:
    read: "delta_scan('lake/orders')"
  events:
    read: "iceberg_scan('lake/events', allow_moved_paths = true)"
  sales:
    attach: "ducklake:lake/sales.ducklake"
    table: sales
```

The build installs the `delta`, `iceberg` or `ducklake` extension when the source names it (`delta_scan`, `iceberg_scan`, the `ducklake:` prefix). On S3, the paths become `s3://…` and the credentials come from a DuckDB secret or the environment (*S3 and SeaweedFS* below); never put them in the config. A Delta table in Microsoft OneLake is a `connection` source (*OneLake files and Delta tables* below). Read only what the dashboard needs: a `read` expression may filter and project (`(SELECT … FROM delta_scan('…') WHERE …)`), so the snapshot stays small.

## Live sources

Use a snapshot for a fixed report. For a table the browser should read when the page opens, use `live` instead of `read`, `attach` or `open`:

```yaml
sources:
  sales: {live: {parquet: "https://lake.example/year=2026/sales.parquet", hive: true}}
  events: {live: {iceberg: "https://lake.example/events"}}
  logs: {live: {delta: "https://lake.example/logs"}}
  orders: {live: {ducklake: "https://lake.example/sales.ducklake", table: orders}}
```

Name one Parquet file (no HTTP globs; optional `hive: true` reads partition keys), an Iceberg or Delta table directory, or a DuckLake file catalog with an HTTPS data path. Use HTTPS rather than `s3://`; loopback HTTP is for tests. The builder checks the real table in a temporary database and embeds its URL, column names and types, not its rows. Use a table tile with `sql`, not `source` paging. Do not combine with `--remote`.

For Delta, name the root containing `_delta_log/`. The builder and page read classic Parquet checkpoints and subsequent numbered commits in DuckDB SQL, then scan only active files. The host must return **404** for an absent `_last_checkpoint` or the next missing commit, including CORS headers on those responses. A denial or a missing referenced file fails the read. For deletion vectors, column mapping, v2 checkpoints or other unsupported reader features, use a snapshot with `delta_scan` instead.

On open, the page reads the tables as DuckDB views and recomputes filter choices, bounds and dates. **Live** shows the local read time. Reload to read again. A failed source says **Not read**; check access or rebuild if the columns changed. Other sources remain available.

Anyone with the HTML can read its URLs, including presigned links. Never supply credentials. Every object must be reachable, not just the catalog. Allow GET and HEAD, the Range request header and origin `null` for `file://`; expose Content-Length, Content-Range and Accept-Ranges.

**Offline libraries, live data.** `featherbi build dashboard.yaml --offline` embeds the engine and the extensions the dashboard needs. The browser contacts the lake, not a CDN. If the lake is unreachable, the page still opens and its snapshot tiles still work. For a report that must show every figure without a network, build snapshots instead of using `live`.

## Rules for remote snapshots

- The DuckDB engine in the featherBI CLI (DuckDB 2.0.1) reads the source in the **source phase** and writes a snapshot table. Nothing else touches the source, and the HTML never contains source SQL, connection strings or credentials.
- **Credentials never go in `dashboard.yaml`.** Use the environment, `~/.pgpass`, or a DuckDB secret (created once, outside the config). The build refuses any source key whose name contains `password`, `passwd`, `secret`, `key_id` or `token`.
- Host, database and bucket names are not secrets and may appear in the config. Do not put a password in a URL or connection string.
- `attach` sources are opened `READ_ONLY`. Prefixes the build installs extensions for: `postgres:`, `sqlite:`, `ducklake:`. Everything else goes through `read` (any DuckDB table expression).
- Keep source SQL repeatable: no clock functions, no `random()`.

## Qualification status

**Unqualified until verified.** Each remote source below is *unqualified* until the owner has built a dashboard from it once on their own servers and checked that a `COUNT(*)` KPI and a sum KPI match the source (spec 0001, acceptance 10). Do not tell a user that a source is supported until it is marked verified here. To mark a source verified, change its status line to `verified <date>, <DuckDB version>`.

| Source | Status |
|---|---|
| Postgres | unqualified until verified |
| pg_lake | unqualified until verified |
| pg_ducklake | unqualified until verified |
| S3 | unqualified until verified |
| OneLake Files and Delta Tables | schema access only: resolved on owner-approved objects with DuckDB 2.0.1 (2026-12-16); rows and aggregates not yet compared |
| Azure Blob Storage and ADLS Gen2 | unqualified until verified: read with DuckDB 2.0.1 (2026-12-16) against synthetic fixtures only; no real storage account was read |
| Google Cloud Storage | unqualified until verified: read with DuckDB 2.0.1 (2026-12-16) against synthetic fixtures only; no real bucket was read |
| SeaweedFS | unqualified until verified |
| Iceberg REST catalog | unqualified until verified |
| SharePoint / OneDrive | unqualified until verified |

`--remote` (data in a bucket, presigned links in the HTML) is a different feature: `remote.md`.

## Postgres

**Status: unqualified until verified.**

**Handoff:** `attach` with host and database in the config. The password comes from libpq: set `PGPASSWORD` in the environment, or add a line to `~/.pgpass` (mode `0600`). A DuckDB secret of type `postgres` also works.

```yaml
sources:
  orders:
    attach: "postgres:host=db.internal port=5432 dbname=shop user=report"
    table: orders
  daily:
    attach: "postgres:host=db.internal port=5432 dbname=shop user=report"
    sql: "SELECT order_date, region, SUM(revenue) AS revenue FROM src.orders GROUP BY 1, 2"
```

```sh
# the password stays in the shell, never in the config
PGPASSWORD="$(cat /path/to/secret-file)" featherbi build dashboard.yaml
```

Notes: the attached database is called `src`; with `sql`, refer to tables as `src.<table>` (add the schema if it is not `public`: `src.sales.orders`). Use a read-only database role.

## pg_lake and pg_ducklake

**Status: unqualified until verified** (each).

**Handoff:** both are Postgres extensions, so DuckDB reaches them through the normal Postgres protocol. Use the Postgres handoff above and point `table` or `sql` at the lake-backed tables the extension exposes. Credentials are the same as for Postgres. The object-store credentials of the lake belong to the Postgres server, not to featherBI.

```yaml
sources:
  events:
    attach: "postgres:host=lake-pg.internal dbname=lake user=report"
    table: events          # a pg_lake / pg_ducklake table
```

Notes: only what Postgres returns through a `SELECT` is supported. Direct reads of the lake's files from DuckDB are a different handoff (see S3 and Iceberg below) and are not covered by this entry.

## S3 and SeaweedFS

**Status: unqualified until verified** (each).

**Handoff:** an `s3://` URL in a `read` expression. Credentials come from a DuckDB secret, or from the AWS environment variables (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`). DuckDB loads the `httpfs` extension for `s3://` URLs on first use, so the machine needs network access to the extension repository or a pre-installed `httpfs`.

```yaml
sources:
  sales:
    read: "read_parquet('s3://reports/sales/*.parquet')"
```

### Private connections for authoring

Keep the following in `~/.config/featherbi/connections.yaml`, never in the dashboard. Use storage identities with read-only permissions. Scopes choose a secret; they do not enforce permissions.

```yaml
credentials:
  lake: {provider: env, access_key: LAKE_ID, secret_key: LAKE_SECRET, session_token: LAKE_TOKEN}
connections:
  reports:
    type: s3
    scope: [s3://reports/, s3://archive/]
    region: eu-central-1
    credentials: {provider: aws_profile, profile: reports-readonly}
  internal:
    type: s3
    scope: s3://reports/internal/
    endpoint: seaweed.internal:8333
    url_style: path
    use_ssl: true
    credentials: lake
  development:
    type: s3
    scope: s3://development/
    endpoint: localhost:9000
    url_style: path
    use_ssl: false
    credentials: {provider: dotenv, file: ~/.config/featherbi/development.env}
```

Add `connections: [reports, internal]` at the top level of `dashboard.yaml` for `build` and `serve`. Each source session gets temporary secrets for just the selected names. End each prefix with a slash. DuckDB picks the longest match; identical selected scopes are rejected, even on different endpoints. Use distinct prefixes or separate builds.

A connection's `credentials` is either an inline mapping or the name of a top-level `credentials` entry. Named entries carry the identity only — provider and its fields, never scope, endpoint or other connection settings — so several connections reuse one identity with their own scopes and endpoints. Unknown names, entries with connection settings and providers that do not fit the connection type are rejected when the catalog is read, before any network access.

```sh
featherbi connections list
featherbi connections scopes
featherbi connections test reports
featherbi profile --connection reports --connection internal "read_parquet('s3://reports/internal/sales.parquet')"
```

`test` checks local secret creation, not storage permissions. Use `profile` on a known object to exercise access. Named profiles use the shared AWS credentials file (default `~/.aws/credentials`) or DuckDB's named config provider. Environment and dotenv values default to `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and optional `AWS_SESSION_TOKEN`. With custom key names, specify the token variable explicitly if needed. Dotenv accepts literal `NAME=value` lines, optional surrounding quotes and whole-line comments, without shell expansion. Use absolute or `~/` paths outside the project. Restrict file access; an agent with unrestricted shell access is not isolated.

Source sessions use read-only catalogs. Use temporary views, not persistent views. DuckDB read-only mode does not restrict writes to external storage. The builder still creates local working files and embeds snapshot **data**. Connections are not passed to browser-side `live` sources or to the separate `--remote` uploader. Only run trusted dashboard SQL.

For scheduled builds in GitHub Actions or GitLab CI, see [Protected snapshot builds](ci-snapshots.md): protected inputs or federation, refresh and stale builds, and restricted artifact and site access for all embedded rows.

### OneLake files and Delta tables

**Status: unqualified until verified.** The schema of a Parquet file and a Delta table was resolved on two owner-approved Lakehouse objects, with the Azure CLI, with a Storage token and in a container without the CLI. Row counts, aggregates, a token that expires during a query, listing rights and the refusal of writes were not tested against OneLake. Compare a `COUNT` and a sum with the source before you rely on a dashboard.

A Lakehouse item is reached by its workspace and item GUIDs. Keep the connection in `~/.config/featherbi/connections.yaml`, never in the dashboard:

```yaml
credentials:
  fabric: {provider: azure_cli}
connections:
  lake:
    type: onelake
    workspace_id: 11111111-2222-4333-8444-555555555555
    item_id: aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee
    credentials: fabric
  reports:
    type: onelake
    workspace_id: 11111111-2222-4333-8444-555555555555
    item_id: bbbbbbbb-cccc-4ddd-8eee-ffffffffffff
    credentials: {provider: access_token, token_file: ~/.config/featherbi/onelake.token}
```

Two providers, and nothing else is tried when one fails:

- `azure_cli` uses the sign-in of the Azure CLI: run `az login` yourself; DuckDB asks `az` for a Storage token when a request needs it. No managed identity, environment variable or other account is used.
- `access_token` is a short-lived Storage bearer token in an external file with an absolute or `~/` path, for example what `az account get-access-token --resource https://storage.azure.com --query accessToken -o tsv` prints. The file is read again at the start of every source session, so a new token in the same file is used by the next `build`, `serve` rebuild or `profile`. A query that is already running is not refreshed.

Name the item's `Files/` for Parquet files and `Tables/` for Delta tables. A source takes either one:

```yaml
connections: [lake]
sources:
  sample: { connection: lake, file: Files/curated/sales.parquet }
  dbo_sales: { connection: lake, table: dbo.sales }   # Tables/dbo/sales
  plain_sales: { connection: lake, table: sales }      # Tables/sales
```

`table` is read with `delta_scan`, at the current version of its transaction log; removed files are not read, and a `Tables/` path is never a folder of files. `profile` takes the same paths as item-relative arguments when exactly one OneLake connection is selected:

```sh
featherbi connections scopes
featherbi profile --connection lake Files/curated/sales.parquet Tables/dbo/sales Tables/sales
```

Paths stay inside the item: a segment of `..` or `.`, an empty segment, a backslash, percent-encoding, a query or a fragment stops the build before any sign-in. A `table` is `name` or `schema.name` of letters, digits, `_` and `-`. Several selected connections with the same workspace and item are rejected as one scope, and an item path is ambiguous when more than one OneLake connection is selected; give the full `abfss://…` path in a `read` expression instead.

Use literal spaces in file paths, for example `Files/Quarterly Reports/sales.parquet`. Each source session gets one temporary Azure secret for the selected connection, covering that item only. Sessions with OneLake selected ignore the user’s persistent DuckDB secrets, so select any other needed connections explicitly. The identity needs read access granted in Fabric or Azure: a scope picks a secret, it does not authorize anything. Ask the workspace admin for a role that can read but not write. When OneLake refuses a request, the error names the connection and how to renew; it repeats neither the token nor the server’s response. Do not read the token file into a prompt and do not paste tokens into issues; an agent with unrestricted shell access is not isolated.

### Azure Blob Storage and ADLS Gen2

**Status: unqualified until verified.** DuckDB 2.0.1 selected the expected temporary secrets for synthetic Blob and ADLS Gen2 URLs (2026-12-16). Tests then replaced those URLs with local Parquet and Delta fixtures. No Azure account was accessed. Row counts, aggregates, a token that expires during a query, listing rights and the refusal of writes were not tested against Azure. Compare a `COUNT` and a sum with the source before you rely on a dashboard.

A storage account is reached by account-qualified paths. Keep the connection in `~/.config/featherbi/connections.yaml`, never in the dashboard:

```yaml
credentials:
  fabric: {provider: azure_cli}
connections:
  blob:
    type: azure
    account_name: reports2026
    scope: [az://reports2026.blob.core.windows.net/sales/, abfss://sales@reports2026.dfs.core.windows.net/]
    credentials: fabric
  lake:
    type: azure
    account_name: analytics
    scope: abfss://curated@analytics.dfs.core.windows.net/
    credentials: {provider: access_token, token_file: ~/.config/featherbi/azure.token}
```

`account_name` is the storage account, and every scope must name it. A scope is one prefix or a list of them, each ending in a slash: Blob `az://<account>.blob.core.windows.net/<container>/` or ADLS Gen2 `abfss://<container>@<account>.dfs.core.windows.net/`, each optionally followed by a folder path. Only the global Azure endpoints `blob.core.windows.net` and `dfs.core.windows.net` are accepted; other Azure clouds are not qualified. A short form such as `az://sales/` leaves the account to the secret, so it is rejected, as is a scope that names another account; both stop before any sign-in. The providers are the two of OneLake above (`azure_cli` and `access_token`), and nothing else is tried when one fails.

Sources use `read` expressions with the full paths; `profile` takes the same paths:

```yaml
connections: [blob, lake]
sources:
  sales: {read: "read_parquet('az://reports2026.blob.core.windows.net/sales/2026.parquet')"}
  orders: {read: "delta_scan('abfss://curated@analytics.dfs.core.windows.net/warehouse/orders')"}
```

```sh
featherbi connections scopes
featherbi profile --connection blob --connection lake "az://reports2026.blob.core.windows.net/sales/2026.parquet" "delta_scan('abfss://curated@analytics.dfs.core.windows.net/warehouse/orders')"
```

Two accounts with the same container name keep their own identity: a path resolves to the secret of the connection whose scope it is in, and a path that no selected connection covers gets none. A Delta table on ADLS Gen2 is read with `delta_scan` at the current version of its transaction log. Each source session gets one temporary Azure secret per selected connection, covering its prefixes only, and sessions with OneLake or Azure selected ignore the user’s persistent DuckDB secrets; select any other needed connections explicitly.

**Require a read-only grant.** The identity needs a role such as *Storage Blob Data Reader* on the storage account, the container or the ADLS folder, assigned in Azure. A scope picks a secret; it does not authorize anything, and a read-only DuckDB catalog does not restrict what the identity may write in the storage. Ask the account owner for read-only access, and do not build dashboards with an account-wide Owner or Contributor sign-in. When Azure storage refuses a request, the error names the connection and how to renew; it repeats neither the token nor the server’s response. Nothing is forwarded to the browser or to the separate `--remote` uploader. Do not read the token file into a prompt and do not paste tokens into issues; an agent with unrestricted shell access is not isolated.

### Google Cloud Storage

**Status: unqualified until verified.** DuckDB 2.0.1 selected the expected temporary `gcs` secret for synthetic `gs://` and `gcs://` URLs (2026-12-16). Tests then replaced those URLs with local Parquet fixtures. No Google Cloud bucket was accessed. Row counts, aggregates, a token that expires during a query, listing rights and the refusal of writes were not tested against Google Cloud. Compare a `COUNT` and a sum with the source before you rely on a dashboard.

Keep the connection in `~/.config/featherbi/connections.yaml`, never in the dashboard:

```yaml
credentials:
  gtoken: {provider: access_token, token_file: ~/.config/featherbi/gcs.token}
connections:
  events:
    type: gcs
    scope: gs://reports-bucket/exports/
    credentials: gtoken
  archive:
    type: gcs
    scope: [gs://archive-bucket/2026/]
    credentials: {provider: gcloud_cli}
  hmac:
    type: gcs
    scope: gcs://hmac-bucket/
    credentials: {provider: env, access_key: GCS_HMAC_KEY, secret_key: GCS_HMAC_SECRET}
```

A scope is one prefix or a list, each `gs://<bucket>/<prefix>/` or the alias `gcs://<bucket>/<prefix>/`, ending in a slash; both spellings name the same prefix and one secret answers both. Selecting two connections whose scopes name the same prefix (in either spelling) is rejected before any session or sign-in. Providers: `access_token` (an OAuth token in an external file with an absolute or `~/` path, read again for each source session), `gcloud_cli` (runs `gcloud auth print-access-token` explicitly, without a shell; run `gcloud auth login` yourself), and HMAC keys through `env` or an external `dotenv` file with `access_key` and `secret_key` naming the variables explicitly. Nothing else is tried: no application-default credentials, no metadata server, no AWS variables. A failed provider stops with `check credentials and options`; the token and key never appear in the message.

Sources use `read` expressions with the full paths; `profile` takes the same paths. A path outside every selected scope gets no selected secret. Scopes are not an allowlist: storage permissions determine whether the read succeeds. Each read-only source session gets one temporary secret per selected connection, covering its prefixes only; sessions with GCS selected ignore the user's persistent DuckDB secrets, so select any other needed connections explicitly.

**Require a read-only grant.** The identity needs a role such as *Storage Object Viewer* on the bucket (an HMAC key belongs to a service account with only that role), granted in Google Cloud. A scope picks a secret; it does not authorize anything, and a read-only DuckDB catalog does not restrict what the identity may write in the bucket. When Google Cloud refuses a request, the error names the connection and how to renew; it repeats neither the token nor the response. Nothing is forwarded to the browser or to the separate `--remote` uploader. Do not read the token file into a prompt and do not paste tokens into issues; an agent with unrestricted shell access is not isolated.

## Iceberg REST catalog

**Status: unqualified until verified.**

**Handoff:** the catalog URI, with credentials from a DuckDB secret (type `iceberg`) or the environment. Create the secret outside the config; featherBI only reads from it.

```sql
CREATE PERSISTENT SECRET lake_rest (TYPE iceberg, TOKEN '<from your secret store>');
```

Known gap: the source phase's `attach` runs `ATTACH '<string>' AS src (READ_ONLY)` and has no way to pass `TYPE iceberg` or an `ENDPOINT`, and it only installs extensions for the `postgres:`, `sqlite:` and `ducklake:` prefixes. A catalog attach therefore cannot be written in the config yet, and no tested example exists. Until the owner qualifies this source, use one of: `iceberg_scan('<metadata file or table location>')` in a `read` expression (works against the storage, with S3 credentials as above), or ask the owner for catalog support. Do not invent an `attach` string for it.

## SharePoint / OneDrive

**Status: unqualified until verified.**

**Handoff**, in order of preference:

1. **A locally synced folder.** Sync the library with the OneDrive client, then read the file by its local path. This is the supported route.
2. **A URL the CLI can read without an interactive login**, such as an anonymous share link that returns the file bytes directly.

```yaml
sources:
  targets:
    read: "read_xlsx('/home/user/OneDrive - Contoso/Reports/targets.xlsx')"
  budget:
    read: "read_csv('https://contoso.sharepoint.com/:x:/s/team/<anonymous-link-id>?download=1')"
```

Anything that needs an interactive login (Microsoft sign-in, MFA, a cookie) is **unsupported**. Do not put a session cookie or token in the config or URL. A share link that embeds an access token is a credential: treat it like one and do not commit it.

## `profile` output

`profile` prints a JSON array, one object per source: `source`, `schema`, `count` (always exact), `samples` (up to 5 distinct values per column), and `sampled: true` when the statistics come from a sample. An argument is a DuckDB table expression, a file, or (with one OneLake connection selected) an item path such as `Files/sales.parquet` or `Tables/dbo/sales`. It never writes files or sends data anywhere. Each `schema` entry (`name`, `type`) also carries:

| Field | For | Meaning |
|---|---|---|
| `nulls` | all | share of NULLs, 0–1 |
| `distinct` | all | distinct values; approximate above 100 000 rows, then `distinct_approx: true` |
| `min`, `max` | numeric, date, timestamp | |
| `top` | text with ≤ 50 distinct values | up to 10 `{value, count}`, most frequent first |
| `step` | date, timestamp | median gap between consecutive distinct values as a DuckDB interval (`10 days`, `00:15:00`) |

Above 5 000 000 rows the statistics use `USING SAMPLE 1000000 ROWS (reservoir, 42)` (fixed seed, repeatable).
