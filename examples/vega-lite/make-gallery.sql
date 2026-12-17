-- Frozen UCI Online Retail snapshot for the public gallery example.
-- Run next to this file: duckdb < make-gallery.sql
COPY (
  SELECT month::DATE AS month, country, product, revenue::DOUBLE AS revenue,
         units::BIGINT AS units,
         returned_units::BIGINT AS returned_units
  FROM read_csv('data/retail_monthly.csv.gz', header = true)
) TO 'gallery_retail.parquet' (FORMAT parquet);
