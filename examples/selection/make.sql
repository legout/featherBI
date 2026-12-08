-- Generates orders.parquet, observations.parquet and states.parquet next to this file. Run here: duckdb < make.sql
-- Deterministic: no clock, no random, no network. The three fixtures of spec 0013 (selection everywhere).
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
) TO 'orders.parquet' (FORMAT parquet);

COPY (
  SELECT ['Coast', 'Valley', 'Peak'][i % 3 + 1] AS station,
         DATE '2025-01-01' + (i // 3)::INTEGER AS day,
         [10, 14, 2][i % 3 + 1] + (i // 3) % 10 AS temp_c,
         CASE WHEN (i // 3) % 6 = 5 THEN [4, 2, 8][i % 3 + 1] ELSE 0 END AS precip_mm
  FROM range(270) t(i) ORDER BY i
) TO 'observations.parquet' (FORMAT parquet);

-- Sixteen states, revenue = 10 x the alphabetical position (Baden-Württemberg 10 ... Thüringen 160; 1,360 in total).
COPY (
  SELECT state, 10 * row_number() OVER (ORDER BY state)::INTEGER AS revenue FROM (VALUES
    ('Baden-Württemberg'), ('Bayern'), ('Berlin'), ('Brandenburg'), ('Bremen'), ('Hamburg'), ('Hessen'), ('Mecklenburg-Vorpommern'),
    ('Niedersachsen'), ('Nordrhein-Westfalen'), ('Rheinland-Pfalz'), ('Saarland'), ('Sachsen'), ('Sachsen-Anhalt'), ('Schleswig-Holstein'), ('Thüringen')
  ) t(state)
) TO 'states.parquet' (FORMAT parquet);

-- 201 points with an `id` each, on a line y = i mod 7 (the lasso key set past the link's 200-value cap).
COPY (SELECT 'p' || lpad(i::VARCHAR, 3, '0') AS id, i AS x, i % 7 AS y FROM range(201) t(i) ORDER BY i) TO 'points.parquet' (FORMAT parquet);
