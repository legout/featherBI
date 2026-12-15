# Plan 0019: Live lakehouse sources

Status: **approved** (owner, 2026-12-15: "as proposed. continue" — the spec's decisions and its execution through issues and PRs with review and CI). Source: [spec 0019 revision 1](../specs/2026-12-15-0019-live-lakehouse-sources.md).

Capture checkpoint: **Live source** and the **Snapshot** wording are in `CONTEXT.md`, and ADR 0001 is amended, with the spec. No new ADR. The shell contract stays `shell: 7`. No release between tasks; the release is the owner's decision after V.

## Sequence and checks

One issue and one PR per task, in order L1 → L2 → L3 → L4 → V. L2–L4 all write `assets/renderer.js`, so they are never parallel writers. Every PR passes the GitHub gate (`detect`, `test`). L2 and L3 change what the page shows (the data status, alerts), so they carry the `ui` label and get a fresh reviewer with the ADR 0007 contract. Locally: the task's own tests, chromium; a CORS + Range test server (the probe's `serve.py`, moved to `tests/`) serves fixtures written in the test from `fixtures/hand/sales.parquet`.

| Spec acceptance | Task |
|---|---|
| 8 — build checks | L1 |
| 1 — DuckLake | L2 |
| 2 — Iceberg | L2 |
| 4 — `file://` | L2 (DuckLake, Iceberg), L3 (Delta) |
| 5 — CORS-blocked alert | L2 |
| 6 — unchanged without live sources | L2, V |
| 3 — Delta after append and delete, with a checkpoint | L3 |
| 7 — offline build | L4 |

## L1 — Config and build (lane standard)

**Owns:** `config.py` (key `live` per source), `schema/dashboard.schema.json`, `sources.py` (read a live source natively: `ATTACH 'ducklake:…' (READ_ONLY)` + `table`, `iceberg_scan`, `delta_scan`, `read_parquet` with `hive_partitioning`; record the contract; check a DuckLake `data_path` is `https://`), `validate.py` (the rules of spec §1 and acceptance 8), `render.py` (the page gets each live source's format, URL, `table`, `hive` and contract; no snapshot), `references/config.md`, `references/sources.md`, CHANGELOG.

- [ ] Acceptance 8: every rejection names the source and the key (or the tile).
- [ ] A config with live sources builds; the page data holds `live: {<source>: {format, url, table?, hive?, contract}}` and no snapshot for them; a config without them builds byte-identical data to `main`.
- [ ] The tiles are checked against the live table as against a snapshot table (a tile naming a missing column stops the build).

## L2 — The page reads DuckLake, Iceberg and Parquet (lane standard, `ui`)

**Owns:** `assets/renderer.js` (at start: create a view per live source over the lake; check it against the contract; run `derive` over live tables; the `Live` status pair; one alert per failing source with the three kinds; tiles over a failing source show their error), the Query panel's starter statement without `__row`, `assets/vendor.lock.json` and `assets.py` (pin `httpfs`, `ducklake`, `iceberg`, `avro` for both engines, loaded only when a live source needs them), tests.

- [ ] Acceptance 1, 2, 4 (DuckLake, Iceberg), 5, 6 in Chrome; 1 and 2 also in Firefox.
- [ ] A page without live sources requests exactly the URLs it requests on `main`.
- [ ] Filters reach the lake: the EU figure comes from a query with the region predicate on the live view (shown SQL or a query log), not from a copy.

## L3 — Delta through its log (lane standard, `ui` for the refusal message)

**Owns:** `assets/renderer.js` (Delta: `_last_checkpoint`, newest checkpoint Parquet, commits by name upward until the first missing, adds minus removes, `read_parquet` of the live files; refuse deletion vectors and column mapping naming the feature), `json` pinned in the lock, tests.

- [ ] Acceptance 3: after an append and a delete, 8 rows and `$1,100.00`; the same with a checkpoint written; acceptance 4 for Delta.
- [ ] A table with deletion vectors, and one with column mapping, each shows the refusal naming the feature; the rest of the page works.

## L4 — Offline build (lane standard)

**Owns:** `assets.py` and `render.py` (`--offline` inlines the extensions a config's live sources need), tests.

- [ ] Acceptance 7: an `--offline` page with a live source makes no CDN request and reads the lake; with the lake host blocked it shows the network alert.
- [ ] An `--offline` page without live sources is unchanged in size apart from the renderer.

## V — Integrated verification (read-only)

From `main` after L4: the hand fixture as DuckLake, Iceberg and Delta (with a checkpoint) on the test server, one dashboard with three live sources and one snapshot source, default and `--offline`, Chrome and Firefox, from `file://`. Walk acceptance 1–8 and report per example, including what stays unverified (real S3, presigned lakehouse URLs, large lakes).
