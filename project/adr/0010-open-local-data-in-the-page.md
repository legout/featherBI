# ADR 0010: Viewers can open their own data files in the page

Status: **accepted** (owner, 2026-12-11: "ja" to ADR 0010, spec 0015 and spec 0016 revision 1), with [spec 0015](../specs/2026-12-11-0015-open-data.md). Owner request (2026-12-11): a recurring export (weekly, monthly) is a common need; "Daten öffnen" belongs in featherBI itself, not only in the Siemens edition. Owner choices: CSV, Parquet and Excel; the source SQL prepares the opened file in the page; the start state is chosen per dashboard; several files of one export can be opened together.

Amends [CONTEXT.md](../../CONTEXT.md) (**Snapshot**: "The browser only ever reads the snapshot"; **Source SQL**: "never shipped") and [spec 0001](../specs/2026-11-24-0001-featherbi-v1.md) ("[source SQL] is never shipped to the browser") for sources the author marks `open`. Supersedes the 2026-11-26 note "Datei-Drop zur Laufzeit nicht übernehmen (bricht Snapshot-Modell)" for those sources.

## Context

A dashboard today is fixed at build time: the builder reads the sources, writes the snapshot into the page, and checks every tile against it. A recipient who gets next month's export needs the author, Python and the CLI to see it. Many real requests are exactly that: one dashboard, one export format, a new file every week or month.

The page already runs DuckDB in the browser. A spike on 2026-12-11 (DuckDB-Wasm 1.33.1, the `excel` extension the page already pins for Download) opened the real 3.7 MB Ofendaten workbook from a file chosen in the page, read sheet `2026` with `read_xlsx(…, range='A3:AQ5000', header=false, all_varchar=true)` and matched the workbook's own pivot totals (205,793 m³, 1,501,705.06 kg) in about 3.4 s. No upload, no new dependency.

## Decision

1. **A source can be opened in the page.** The author marks a file source `open` in `dashboard.yaml`. The page then offers **Open data** for it. The chosen files are read by the page's engine, from the viewer's disk, and never leave the browser.
2. **The source SQL travels for `open` sources only.** The page runs the source's own SQL over the opened files, so a raw export (sheets, text dates, duplicates) is prepared as at build time. Other sources keep the old rule: their SQL stays out of the page. An `open` source may only read local files by its declared file pattern; it has no credentials, host or bucket to leak.
3. **The build fixes the contract, the page checks it.** The build records the prepared table's column names and types from the author's sample file and checks every tile against them as today. An opened file must produce the same columns and types; otherwise the page keeps the data it had and says which column is missing or of another type.
4. **Everything derived from data is recomputed after an open.** Filter options, range bounds, the default date range, the header line and every tile follow the opened data. The shell contract changes for that (`shell: 5`).
5. **The engine stays the only reader.** CSV and Parquet through DuckDB's readers, Excel through the pinned `excel` extension (`read_xlsx`). No SheetJS or other parser is added.

## Alternatives considered

- **Keep build-only data** (status quo): every new export needs the author and the CLI. Rejected by the owner.
- **Open only files that already have the snapshot's columns**: simpler, but every user needs a preparation script; the owner chose SQL in the page.
- **SheetJS for Excel**: a new runtime dependency of about 1 MB; DuckDB's `excel` extension already reads the files and is already pinned.
- **A server that receives the file**: breaks the one-file, no-server promise.

## Consequences

- A page with an `open` source contains that source's SQL. An author who does not want to show it does not mark the source `open`.
- The page needs the `excel` extension at open time when a source reads `.xlsx`; `--offline` inlines it as it does for Download.
- Large files are limited by the viewer's browser memory; the page reports a failed read instead of hanging.
- Validation at build time remains the guarantee for the author's sample. Data a viewer opens may still contain values the sample did not (new categories, empty months); tiles show them or their empty state.
