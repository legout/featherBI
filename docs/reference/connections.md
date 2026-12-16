# Connections catalog

The catalog is a local YAML file, `~/.config/featherbi/connections.yaml`. It describes **how** to obtain credentials for snapshot builds. It holds provider and variable names, never secret values, and is never read by the browser.

A dashboard selects entries by name with a top-level `connections: [name, …]` list. See [Connect to private cloud storage](../how-to/private-cloud.md).

## Shape

```yaml
credentials:            # optional named identities
  <name>: {provider: …, …}
connections:
  <name>:
    type: s3 | onelake | azure | gcs
    …
    credentials: <name of a credentials entry> | {provider: …, …}
```

A named `credentials` entry carries the identity only (provider and its fields). Scope, endpoint and other settings belong to the connection. Unknown names, entries with connection settings and providers that do not fit the type are rejected before any network access.

## Types

| `type` | Keys | Provider values |
|---|---|---|
| `s3` | `scope` (prefix or list, each ending `/`), `region`, `endpoint`, `url_style`, `use_ssl` | `env`, `dotenv`, `aws_profile` |
| `onelake` | `workspace_id`, `item_id` (GUIDs) | `azure_cli`, `access_token` |
| `azure` | `account_name`, `scope` (`az://<account>.blob.core.windows.net/<container>/` or `abfss://<container>@<account>.dfs.core.windows.net/`) | `azure_cli`, `access_token` |
| `gcs` | `scope` (`gs://` or `gcs://`, ending `/`) | `access_token`, `gcloud_cli`, HMAC via `env` or `dotenv` |

## Providers

| Provider | Fields | Notes |
|---|---|---|
| `env` | `access_key`, `secret_key`, `session_token` (variable names) | S3 defaults to the `AWS_*` variables. GCS HMAC needs the names explicitly. |
| `dotenv` | `file`, same names as `env` | Literal `NAME=value` lines, optional quotes, whole-line comments, no shell expansion. Use an absolute or `~/` path outside the project. |
| `aws_profile` | `profile` | Shared AWS credentials file or DuckDB's named config provider. |
| `azure_cli` | none | Uses your `az login`. Nothing else is tried. |
| `access_token` | `token_file` | A short-lived bearer token in an external absolute or `~/` file. Reopened for each new source session; a running query is not refreshed. |
| `gcloud_cli` | none | Runs `gcloud auth print-access-token` without a shell. |

No provider falls back to another identity: no managed identity, metadata server or application default credentials.

## Scope rules

- Each prefix ends in `/`. DuckDB picks the longest match.
- Selecting two connections with the same scope is rejected before any session, even on different endpoints.
- A scope chooses a secret; it is not an allowlist. Storage permissions decide access.
- OneLake paths stay inside the item: `..`, `.`, empty segments, backslashes, percent-encoding, queries and fragments are rejected.

## Sources that use a connection

```yaml
connections: [lake]
sources:
  sample: { connection: lake, file: Files/curated/sales.parquet }   # OneLake Parquet
  sales:  { connection: lake, table: dbo.sales }                    # OneLake Delta
```

S3, Azure and GCS sources use ordinary `read` expressions with full paths. Only OneLake uses `connection` with `file` or `table`.

Read-only sessions get temporary secrets for the selected connections only. For OneLake, Azure or GCS, persistent DuckDB secrets are ignored; select every connection you need.
