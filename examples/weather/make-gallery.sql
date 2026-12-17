-- Frozen UCI Beijing air-quality snapshot for the public gallery example.
-- Run next to this file: duckdb < make-gallery.sql
COPY (
  SELECT day::DATE AS day, station, pm25::DOUBLE AS pm25,
         pm10::DOUBLE AS pm10, temp_c::DOUBLE AS temp_c,
         precip_mm::DOUBLE AS precip_mm, wind_mps::DOUBLE AS wind_mps,
         rainy_hours::BIGINT AS rainy_hours,
         valid_hours::BIGINT AS valid_hours
  FROM read_csv('data/beijing_air_daily.csv.gz', header = true)
  ORDER BY day, station
) TO 'gallery_air.parquet' (FORMAT parquet);
