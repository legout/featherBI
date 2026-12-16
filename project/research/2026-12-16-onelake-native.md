# Native OneLake feasibility (N0)

Evidence for [Spec 0020 A2](../specs/2026-12-16-0020-private-cloud-connections.md) from #375, 2026-12-16. No new tenant access for this report.

Can a read-only DuckDB 2.0.1 source session resolve both Lakehouse Files and Tables without a persistent secret or a SQL endpoint? **Yes for schema inspection** on the two owner-approved objects. The REST metadata requests returned HTTP 200 for the file and the table's transaction log directory. This independently established the targets, not the contents.

| Temporary Azure secret | Parquet file | Delta table |
| --- | --- | --- |
| Native, credential chain restricted to CLI | Schema resolved | Schema resolved |
| Native, explicit Storage bearer token | Schema resolved | Schema resolved |
| Local Linux container, token via stdin, no Azure CLI | Schema resolved | Schema resolved |

The probe used a GUID-based ABFSS item prefix, a read-only catalog and DESCRIBE with read_parquet or delta_scan. Schema widths agreed across the three runs. No data rows were requested. The non-root container had a read-only root filesystem and temporary scratch space. The host acquired the token; the container did not acquire or refresh it.

Proceed with explicit CLI or token-file authentication. Reopen the token file for each new source session. Test rotation, expiry, removed Delta files and aggregate correctness independently with synthetic data. This evidence does not establish row accuracy, mid-query renewal, browser support, listing rights or storage write denial. Require read-only storage grants: neither a scoped secret nor a read-only DuckDB catalog restricts object-store permissions.
