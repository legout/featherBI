-- Frozen UCI Online Retail snapshot for the public gallery example.
-- Run next to this file: duckdb < make-gallery.sql
COPY (
  SELECT month::DATE AS month, country, product,
         gross_revenue::DECIMAL(16, 4) AS gross_revenue,
         return_value::DECIMAL(16, 4) AS return_value,
         revenue::DECIMAL(16, 4) AS revenue,
         units::BIGINT AS units,
         returned_units::BIGINT AS returned_units,
         line_items::BIGINT AS line_items
  FROM read_csv('data/retail_monthly.csv.gz', header = true)
  ORDER BY month, country, product
) TO 'gallery_retail.parquet' (FORMAT parquet);
