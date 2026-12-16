# Choose an output mode

Use this guide to decide how to ship a built dashboard. All modes take the same config.

| You want | Build with | Result |
|---|---|---|
| Quick sharing where recipients have internet | `featherbi build dashboard.yaml` | One HTML file in `dist/`; JavaScript comes from a pinned CDN |
| A file that opens with the network blocked | `featherbi build dashboard.yaml --offline` | One self-contained HTML file with the engine and libraries inlined (tens of MB) |
| Big data, or hosting on a web server | `featherbi build dashboard.yaml --split` | A folder with `index.html` and one Parquet file per source |
| Data in a bucket, not in the file | `featherbi build dashboard.yaml --remote s3://bucket/prefix` | HTML with presigned links that expire |

`--offline` and `--split` cannot be combined. `--out <path>` sets the file, or the folder for `--split`.

## Make a page that works offline

```sh
featherbi build dashboard.yaml --offline --out dist/sales.html
```

The default page needs the network to load its libraries, so it is blank offline. The `--offline` build is large because it embeds the DuckDB engine.

## Serve a split build

A `--split` page cannot open from `file://`. Serve the folder:

```sh
featherbi build dashboard.yaml --split --out dist/site
python3 -m http.server --directory dist/site 8000
```

Then open `http://127.0.0.1:8000/`. When the embedded Parquet would pass 25 MB, the build warns; switch to `--split` or aggregate in the source SQL.

## Share data from a bucket

`--remote` uploads each table to an S3-compatible bucket and embeds presigned GET links (default 7 days, `--expires 1h` to `7d`). Credentials come from the environment; the bucket needs a CORS rule that allows GET from any origin. See `remote.md` in the [repository references](https://github.com/legout/featherBI/blob/main/skill/featherbi/references/remote.md). Anyone with the HTML can read the data until the links expire.

## Related

- [Command line reference](../reference/cli.md)
- [Boundaries and trust](../explanation/boundaries.md)
