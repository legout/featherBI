# Connect to private cloud storage

Use a **connection** to build a snapshot from private S3, OneLake, Azure Blob or ADLS Gen2, or Google Cloud Storage. The credentials stay on your machine or CI runner: the dashboard names a connection, and the page receives none.

!!! warning "Verification status"
    Only the S3 path in this guide is covered by the repository's synthetic tests; OneLake schema access was resolved on owner-approved objects. Azure and GCS were tested against synthetic fixtures only. Compare a `COUNT` and a sum with the source before you rely on a dashboard.

## 1. Get a read-only identity

Ask for a storage-side read-only role on only the prefixes you need (for example *Storage Blob Data Reader*, *Storage Object Viewer*, or a read-only S3 policy). A connection's `scope` picks which secret a path uses. It does not authorize or restrict anything.

## 2. Write the connections catalog

Create `~/.config/featherbi/connections.yaml`, outside any project. It names providers and variables, never secret values:

```yaml
credentials:
  lake: {provider: env, access_key: LAKE_ID, secret_key: LAKE_SECRET, session_token: LAKE_TOKEN}
connections:
  reports:
    type: s3
    scope: s3://reports/
    region: eu-central-1
    credentials: {provider: aws_profile, profile: reports-readonly}
```

Other types and providers are in the [connections reference](../reference/connections.md).

## 3. Select the connection in the dashboard

```yaml
connections: [reports]
sources:
  sales: { read: "read_parquet('s3://reports/sales/*.parquet')" }
```

The config holds only the name. The build refuses source keys that look like credentials (`password`, `token`, `key_id` …).

## 4. Check, profile, build

```sh
featherbi connections list
featherbi connections scopes
featherbi connections test reports      # local secret creation only
featherbi profile --connection reports "read_parquet('s3://reports/sales/2026.parquet')"
featherbi build dashboard.yaml
```

`connections test` does not call the storage. `profile` on a known object proves access. Each source session gets temporary, scoped secrets for just the selected connections.

## OneLake

Name the item by workspace and item GUID, then use relative paths:

```yaml
# connections.yaml
credentials:
  fabric: {provider: azure_cli}
connections:
  lake:
    type: onelake
    workspace_id: 11111111-2222-4333-8444-555555555555
    item_id: aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee
    credentials: fabric
```

```yaml
# dashboard.yaml
connections: [lake]
sources:
  sample: { connection: lake, file: Files/curated/sales.parquet }
  sales:  { connection: lake, table: dbo.sales }     # Tables/dbo/sales, a Delta table
```

Run `az login` yourself first. Or use `access_token` with a short-lived Storage token in an external file; it is read again for each new build, but a running query is not refreshed.

## Build in CI

A scheduled job on a protected branch can build snapshots with federated or protected credentials. Whoever can read the artifact or the site can read **every embedded row**. Keep Pages and artifacts restricted, set a short retention and fail the job loudly. The repository guide, [Protected snapshot builds](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/ci-snapshots.md), has recipes for GitHub Actions and GitLab CI and a secret-leak check.

## Rules to keep

- Never paste a token into an issue, a config or an agent prompt. An agent with unrestricted shell access is not isolated from your files.
- Do not mix in `live` sources or `--remote` expecting the connection to follow: neither receives it.
- Only run dashboard SQL you trust; it runs with the identity.

## Related

- [Boundaries and trust](../explanation/boundaries.md)
