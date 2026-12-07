-- Generates sales.parquet next to this file. Run here: duckdb < make.sql
-- Deterministic and small: twelve rows, hand-countable (EU 850.00 + US 1,410.50 = 2,260.50).
COPY (
  SELECT * FROM (VALUES
    (DATE '2025-01-05', 'EU', 'Online', 100.0), (DATE '2025-01-05', 'US', 'Online', 200.0),
    (DATE '2025-01-20', 'EU', 'Retail', 150.0), (DATE '2025-01-20', 'US', 'Retail', 250.0),
    (DATE '2025-02-10', 'EU', 'Online', 120.0), (DATE '2025-02-10', 'US', 'Online', 220.0),
    (DATE '2025-02-25', 'EU', 'Retail', 180.0), (DATE '2025-02-25', 'US', 'Retail', 270.0),
    (DATE '2025-03-15', 'EU', 'Online', 140.0), (DATE '2025-03-15', 'US', 'Online', 240.0),
    (DATE '2025-03-25', 'EU', 'Retail', 160.0), (DATE '2025-03-25', 'US', 'Retail', 230.5)
  ) t(order_date, region, channel, revenue)
) TO 'sales.parquet' (FORMAT parquet);
