# ADR 0001: Dashboard stack (snapshot + Haybarn + ECharts/DaisyUI/AG Grid, Perspective on demand)

Status: accepted. The owner adopted it on 2026-11-24 ("So übernehmen") after the round-3 probe. Amended 2026-12-03: decision 2 now names upstream duckdb-wasm as the default browser engine (the owner chose the switch over a spike, #219). Amended 2026-12-15: the per-source live mode postponed below is [spec 0019](../specs/2026-12-15-0019-live-lakehouse-sources.md): DuckLake, Iceberg, Delta (through its log, in SQL) and Parquet read in the page from public or presigned `https://` URLs (owner approval of spec 0019 revision 2). Amended 2026-12-21: decision 4 now uses `@tanstack/table-core` with semantic DaisyUI HTML tables and a unified DuckDB SQL pipeline ([ADR 0011](0011-unified-duckdb-tables-on-tanstack-table-core.md), [spec 0021](../specs/2026-12-21-0021-interactive-tables.md); supersedes [ADR 0009](0009-tables-without-ag-grid.md)).
Evidence: [archive/research/2026-11-24-dashboard-stack.md](../archive/research/2026-11-24-dashboard-stack.md)

## Context

featherBI is a skill that produces BI dashboards as one HTML file. The owner listed these sources: CSV, JSON, Parquet, Excel, Delta, Iceberg, DuckLake, SQLite, Postgres, S3 and SharePoint/OneDrive.

At the original decision, neither Postgres nor Delta had a DuckDB browser extension, and SharePoint needed OAuth and CORS. In the probe, Perspective was the slow part whenever a filter changed. The previous featherBI collapsed under accidental complexity, so the parts below are deliberately few and fixed.

## Decision

1. **Snapshot at build time.** Native DuckDB 2.0.x on the author's machine reads every source. Data goes into the HTML as Parquet. The browser needs no credentials or reachable sources for a snapshot. **Live exception (spec 0019):** the build checks the table but embeds no rows; the browser needs the source URL to remain reachable. Both use DuckDB SQL for the Delta log because the browser has no Delta extension.
2. **Browser engine: upstream `@duckdb/duckdb-wasm` 2.x** (pinned).
   - Amended 2026-12-03: Haybarn-Wasm 2.0.1-rc3 was the default from 2026-11-24 and stays selectable with `engine: haybarn`. Upstream's `next` build 1.33.1-dev127.0 runs DuckDB v2.0.1, the version the build validates with, ships the same `base` bundle layout and is smaller to download (7.5 MB + 0.7 MB compressed, against 9.2 MB).
   - Both engines autoload a Parquet extension at the first query. The page hands each its pinned copy, so `--offline` works with either and no build downloads the extension without a hash.
   - The engine sits behind one small adapter. The swap changed configuration, one lock entry and that hand-over.
   - One engine instance is shared by all tiles.
3. **Charts and KPIs: ECharts** (pinned major version).
   - The heatmap is an ECharts tile.
   - No other chart library.
4. **Tables:**
   - **Pivot:** DuckDB SQL (`GROUPING SETS`) rendered as a DaisyUI table (sortable, optional heatmap shading, CSV/Excel download; spec 0021).
   - **Interactive tables (`table` tiles and Query results):** `@tanstack/table-core` (MIT, zero dependencies) rendered as a semantic DaisyUI HTML `<table>` backed by bound-parameter DuckDB SQL for pagination, multi-sort, search, column filter pills, footer aggregations and lazy column summaries ([ADR 0011](0011-unified-duckdb-tables-on-tanstack-table-core.md), replacing AG Grid / Tabulator / Grid.js).
5. **Design:** DaisyUI 5 + Tailwind 4 CSS, generated at build time and inlined. No Tailwind runtime. Light and dark themes.
6. **Perspective only as on-demand "Explore".**
   - It loads lazily on first open and is never re-rendered by the filter path.
   - It keeps a pinned, anchor-checked build-time patch so it works on `file://`.
7. **The agent writes configuration, never rendering code.**
   - A dashboard is one config: data sources, SQL and tile JSON.
   - Templates and one generic renderer turn it into HTML.
8. **Libraries load from a pinned CDN by default.** A fully offline file is opt-in.

## Alternatives considered

- **Perspective as the main UI:** rejected. Its tiles took 2–8 s per filter change, against 0.5–1 s for SQL + ECharts. It also needs a `file://` patch on the main path.
- **Plotly, Vega-Lite, Observable Plot:** they overlap with ECharts and add a second config model.
- **TanStack Table or Tabulator instead of AG Grid:** viable, but would mean more of our own code to reach the same sort, filter and infinite-scroll features.
- **Mosaic/vgplot:** strong cross-filtering on DuckDB-Wasm, but it is a second chart model. Revisit only if our own filter path cannot stay under 1 s.
- **Upstream duckdb-wasm as default:** not on DuckDB 2.x on npm until 2026-12-01. It became the default on 2026-12-03, once its `next` build carried DuckDB 2.0.1.
- **Live loading in v1:** originally postponed; superseded for the formats in spec 0019. There is no native Postgres or Delta browser extension.

## Consequences

- Delta, Postgres and SharePoint work in v1, but only as snapshots. (Amended 2026-12-15: Delta can also be a live source through its log, spec 0019; Postgres and SharePoint stay snapshots.)
- The file size is dominated by the data. Large datasets need build-time aggregation or sampling, which the spec decides.
- Libraries come from a CDN, so opening a dashboard needs network access unless the offline option is used. The offline option makes the file larger by tens of MB.
- Both engines are pre-release builds on a moving channel: upstream publishes 2.0.1 under `next`, Haybarn as a release candidate with its own signed extension CDN. The lock pins every file by hash; the engine adapter is the way out.
- The Perspective patch can break on upgrades. The build fails loudly when its anchors are not found.
