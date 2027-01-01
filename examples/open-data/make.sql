-- Writes the sample files and the "next" files a viewer opens. Run here: duckdb < make.sql
-- Deterministic: every value is written out below (no clock, no random, no network). Totals: README.md.
INSTALL excel; LOAD excel;

-- Weekly CSV reports, calendar weeks 29-32. The build reads weeks 29 and 30 (the sample);
-- weeks 31 and 32 are the files a viewer opens. Week 32 repeats week 31's last row, a late export.
CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES (DATE '2026-07-13', 'O1', 'früh', 100.0), (DATE '2026-07-13', 'O2', 'spät', 150.0), (DATE '2026-07-14', 'O3', 'nacht', 50.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_29.csv' (FORMAT csv, HEADER true);
CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES (DATE '2026-07-20', 'O1', 'früh', 110.0), (DATE '2026-07-21', 'O2', 'spät', 160.0), (DATE '2026-07-22', 'O3', 'nacht', 60.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_30.csv' (FORMAT csv, HEADER true);
CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES (DATE '2026-07-27', 'O1', 'früh', 120.0), (DATE '2026-07-28', 'O2', 'spät', 170.0), (DATE '2026-07-29', 'O3', 'nacht', 70.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_31.csv' (FORMAT csv, HEADER true);
CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES (DATE '2026-08-03', 'O1', 'früh', 130.0), (DATE '2026-08-04', 'O2', 'spät', 180.0), (DATE '2026-08-05', 'O3', 'nacht', 80.0), (DATE '2026-07-29', 'O3', 'nacht', 70.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_32.csv' (FORMAT csv, HEADER true);

-- Monthly Excel exports, sheet Daten, one header row. The build reads July; the viewer opens August.
-- August repeats its last row (a re-saved export).
CREATE OR REPLACE TABLE m(datum DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO m VALUES
  (DATE '2026-07-01', 'O1', 'früh', 100.0), (DATE '2026-07-01', 'O2', 'spät', 200.0),
  (DATE '2026-07-02', 'O1', 'früh', 110.0), (DATE '2026-07-02', 'O2', 'spät', 190.0),
  (DATE '2026-07-03', 'O1', 'früh', 120.0), (DATE '2026-07-03', 'O2', 'spät', 180.0);
COPY m TO '2026_07_Ofendaten.xlsx' (FORMAT xlsx, HEADER true, SHEET 'Daten');
CREATE OR REPLACE TABLE m(datum DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO m VALUES
  (DATE '2026-08-03', 'O1', 'früh', 105.0), (DATE '2026-08-03', 'O2', 'spät', 195.0),
  (DATE '2026-08-04', 'O1', 'früh', 115.0), (DATE '2026-08-04', 'O2', 'spät', 185.0),
  (DATE '2026-08-05', 'O1', 'früh', 125.0), (DATE '2026-08-05', 'O2', 'spät', 165.0),
  (DATE '2026-08-05', 'O2', 'spät', 165.0);
COPY m TO '2026_08_Ofendaten.xlsx' (FORMAT xlsx, HEADER true, SHEET 'Daten');

-- A report that breaks the source contract (no gas_m3 column), to try the page's error: it keeps its data and names file and column.
COPY (SELECT DATE '2026-08-10' AS datum, 'O1' AS ofen, 'früh' AS schicht) TO 'week_2026_33_ohne_gas.csv' (FORMAT csv, HEADER true);
