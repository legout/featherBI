# Plan 0019: Live lakehouse sources

Status: **approved** (owner, 2026-12-15: “Issues und Umsetzung”, including PRs, review and CI). Source: [spec 0019 revision 2](../specs/2026-12-15-0019-live-lakehouse-sources.md). No release without a separate owner decision.

## Sequence and coverage

[GitHub issues](https://github.com/legout/featherBI/issues?q=is%3Aissue+%22Spec+0019%22+in%3Atitle) own the task details. Land one PR per implementation issue in order. Each task depends on the previous one; no parallel writers. Delta's build and browser readers share the same log semantics, so both ship in L3 rather than relying on native HTTP `delta_scan` in L1.

| Task | Result | Spec §8 |
| --- | --- | --- |
| L1 | The CLI checks live sources and tiles and ships only the source description and contract, not live rows. | 8; build side of 1, 2, 6, 9 |
| L2 · UI | The page reads DuckLake, Iceberg and single-file Parquet views. Status, filters, Query and failure isolation work with live and snapshot sources together. | 1, 2, 4–6, 9 |
| L3 · UI | Build and browser read Delta through the log in DuckDB SQL, including checkpoints and explicit feature refusals. | 3, 4, 8 for Delta |
| L4 | `--offline` embeds the required extensions, not the live data. | 7 |
| V | Read-only verification on merged `main`, including mixed sources and offline delivery. | 1–9 |

## Shared checks

Use the hand fixture on a loopback CORS and Range server and the real CLI. Compare Delta with native `delta_scan` on the **local** table, not a second run of replay SQL. Run focused checks locally; every PR needs green GitHub CI (`detect`, `test`). L2 and L3 need a fresh reviewer with the ADR 0007 contract. V checks the combined dashboard from `file://` in Chrome and Firefox, default and `--offline`, and reports remaining gaps such as real buckets, presigned multi-object reads and large-lake performance.

Capture: [CONTEXT.md](../../CONTEXT.md) defines live sources and the source contract. [ADR 0001](../adr/0001-dashboard-stack.md) records the snapshot exception. No new ADR, shell version or runtime dependency. Planning contract v1 (installed revision unknown).
