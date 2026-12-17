-- Frozen UCI Dow Jones snapshot for the public gallery example.
-- Run next to this file: duckdb < make-gallery.sql
COPY (
  SELECT day::DATE AS day, ticker, open::DOUBLE AS open,
         high::DOUBLE AS high, low::DOUBLE AS low, close::DOUBLE AS close,
         volume::BIGINT AS volume,
         weekly_return_pct::DOUBLE AS weekly_return_pct
  FROM read_csv('data/dow_jones.csv.gz', header = true)
  ORDER BY day, ticker
) TO 'gallery_prices.parquet' (FORMAT parquet);
