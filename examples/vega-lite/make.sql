-- Generates revenue.parquet next to this file. Run here: duckdb < make.sql
-- Deterministic: nine hand-written rows (no clock, no random, no network). The README's figures derive from them by hand:
--   Web 1200 + 1350 + 1500 = 4050; App 800 + 900 + 960 = 2660; Store 600 + 640 + 680 = 1920; total 8630.
COPY (
  SELECT month, channel, revenue::DECIMAL(10, 2) AS revenue
  FROM (VALUES
    (DATE '2025-01-01', 'Web',   1200.00),
    (DATE '2025-01-01', 'App',    800.00),
    (DATE '2025-01-01', 'Store',  600.00),
    (DATE '2025-02-01', 'Web',   1350.00),
    (DATE '2025-02-01', 'App',    900.00),
    (DATE '2025-02-01', 'Store',  640.00),
    (DATE '2025-03-01', 'Web',   1500.00),
    (DATE '2025-03-01', 'App',    960.00),
    (DATE '2025-03-01', 'Store',  680.00)
  ) AS t(month, channel, revenue)
) TO 'revenue.parquet' (FORMAT parquet);
