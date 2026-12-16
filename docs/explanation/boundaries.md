# Boundaries and trust

featherBI moves data from where it lives into a page someone else opens. Knowing what crosses which boundary tells you what to share and what to protect.

## Two phases

**Build time** runs on your machine or CI runner. The Python CLI starts DuckDB, reads each source with your files, network and credentials, checks every tile against the result and writes the output. Source SQL runs here and, for an ordinary source, stays here.

**View time** runs in the viewer's browser. The page has its own DuckDB (WebAssembly engine). It runs the **tile SQL**, which ships in the page, over the data the page holds. Filters become bound parameters in that SQL.

## Snapshot, the default

A normal source is read once at build time and stored as Parquet, inline in the HTML or beside it with `--split`. This makes the page portable: no server, no credentials, and the same figures every time it is opened.

The cost is that **the page is the dataset**. Everything the source SQL selects is embedded, not just what tiles display. Viewers can run SQL in the Query panel and download tile rows. If a column should not be shared, drop it in the source SQL (`SELECT … FROM …`), because hiding it in a tile does not remove it.

## Live, by choice

A `live` source embeds no rows. The page reads the lake by URL when it opens. The page keeps the URL, column names and types. The cost is that the data host must serve public (or presigned) HTTPS with CORS, and anyone with the HTML can read the same URLs. Live reads carry no credentials and no connection.

## Private cloud storage

A **connection** gives the build identity access to private storage. It does not travel into the page. That is why private storage is a snapshot feature only: browser-side credentials would put a viewer's secrets into an artifact anyone can copy, and the project has not approved that trust model.

The consequence is that access control moves to wherever you host or send the built file. A protected CI artifact, an access-controlled site or an expiring `--remote` link is the control. A public Pages site is not.

## What a scope is not

A connection `scope` chooses which secret a path uses. It authorizes nothing. The storage grant is the authorization, so request a read-only role on just the prefixes you need. Read-only DuckDB sessions do not restrict what an identity may write in external storage.

## What the page can run

- **Tile SQL** and the Query panel run in the browser, over data already in the page.
- **Custom tiles** are trusted browser modules. They are not sandboxed and can reach the dashboard's data and the network. Review them as code.
- **Open data** lets a viewer replace a file source with their own files; nothing is uploaded, but that source's `read` SQL is in the page.
- **Source SQL** of ordinary sources never reaches the page. Run only dashboard SQL you trust at build time: it uses your identity.

## Choosing

| If the data is | Use |
|---|---|
| Fixed, and you can share the whole dataset | Snapshot, default mode |
| Fixed, and must open with no network | Snapshot with `--offline` |
| Public or presigned, and should be fresh on open | `live` source |
| Private | Snapshot through a connection, and protect the artifact |
| Too big to embed | Aggregate in source SQL, then `--split` |

See also [Connect to private cloud storage](../how-to/private-cloud.md) and the repository's [ADR 0008](https://github.com/legout/featherBI/blob/main/project/adr/0008-mvp-scope-and-threat-model.md).
