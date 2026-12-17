-- Frozen UCI household-power snapshot for the public gallery example.
-- Run next to this file: duckdb < make-gallery.sql
COPY (
  SELECT (day::DATE::TIMESTAMP +
          hour::INTEGER * INTERVAL '1 hour') AS read_at,
         kwh::DOUBLE AS kwh, peak_kw::DOUBLE AS peak_kw,
         sub1_kwh::DOUBLE AS sub1_kwh, sub2_kwh::DOUBLE AS sub2_kwh,
         sub3_kwh::DOUBLE AS sub3_kwh, readings::BIGINT AS readings
  FROM read_csv('data/household_energy_hourly.csv.gz', header = true)
  ORDER BY read_at
) TO 'gallery_energy.parquet' (FORMAT parquet);
