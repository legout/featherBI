-- Regenerates the open-data fixture (spec 0015 acceptance 1 and 2). Run inside fixtures/open: duckdb < make.sql
-- The totals in README.md are the oracle for tests/open.test.mjs; they were added up by hand, never by a query.
INSTALL excel; LOAD excel;

-- One raw workbook of the real export's layout: a title block (rows 1–2), a header row (row 3), a units row (row 4),
-- then the data. The dashboard reads it with range='A3:D99', header=true, all_varchar=true and drops the units row.
-- Dates are Excel serial numbers as text (a date is days since 1899-12-30), a few as dd.mm.yyyy; one row of each
-- export is duplicated. All cells are text because the read uses all_varchar=true either way.
CREATE OR REPLACE TABLE sheet(datum VARCHAR, ofen VARCHAR, schicht VARCHAR, gas_m3 VARCHAR);
INSERT INTO sheet VALUES
  ('Ofendaten Anlage 3', NULL, NULL, NULL),
  ('Export Juli 2026',   NULL, NULL, NULL),
  ('datum',   'ofen', 'schicht', 'gas_m3'),
  (NULL,      NULL,   NULL,      'm³'),
  ((DATE '2026-07-01' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '100.0'),
  ((DATE '2026-07-01' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '200.0'),
  ('01.07.2026', 'O3', 'nacht', '50.0'),
  ((DATE '2026-07-02' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '110.0'),
  ((DATE '2026-07-02' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '190.0'),
  ((DATE '2026-07-02' - DATE '1899-12-30')::VARCHAR, 'O3', 'nacht', '60.0'),
  ('02.07.2026', 'O1', 'spät',  '40.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '120.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '180.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O3', 'nacht', '70.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O2', 'nacht', '30.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O3', 'früh',  '80.0'),
  ((DATE '2026-07-03' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '120.0');
COPY (SELECT * FROM sheet) TO '2026_07_Ofendaten.xlsx' (FORMAT xlsx, SHEET 'Daten');

CREATE OR REPLACE TABLE sheet(datum VARCHAR, ofen VARCHAR, schicht VARCHAR, gas_m3 VARCHAR);
INSERT INTO sheet VALUES
  ('Ofendaten Anlage 3', NULL, NULL, NULL),
  ('Export August 2026', NULL, NULL, NULL),
  ('datum',   'ofen', 'schicht', 'gas_m3'),
  (NULL,      NULL,   NULL,      'm³'),
  ((DATE '2026-08-04' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '105.0'),
  ((DATE '2026-08-04' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '195.0'),
  ('04.08.2026', 'O3', 'nacht', '55.0'),
  ((DATE '2026-08-05' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '115.0'),
  ((DATE '2026-08-05' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '185.0'),
  ((DATE '2026-08-05' - DATE '1899-12-30')::VARCHAR, 'O3', 'nacht', '65.0'),
  ('05.08.2026', 'O1', 'spät',  '45.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '125.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O2', 'spät',  '175.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O3', 'nacht', '75.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O2', 'nacht', '35.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O3', 'früh',  '85.0'),
  ((DATE '2026-08-06' - DATE '1899-12-30')::VARCHAR, 'O1', 'früh',  '125.0');
COPY (SELECT * FROM sheet) TO '2026_08_Ofendaten.xlsx' (FORMAT xlsx, SHEET 'Daten');

-- Four weekly CSV reports (calendar weeks 29–32); week 32 repeats week 31's last row, a late export.
CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES
  (DATE '2026-07-13', 'O1', 'früh',  100.0),
  (DATE '2026-07-13', 'O2', 'spät',  150.0),
  (DATE '2026-07-14', 'O3', 'nacht', 50.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_29.csv' (FORMAT csv, HEADER true);

CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES
  (DATE '2026-07-20', 'O1', 'früh',  110.0),
  (DATE '2026-07-21', 'O2', 'spät',  160.0),
  (DATE '2026-07-22', 'O3', 'nacht', 60.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_30.csv' (FORMAT csv, HEADER true);

CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES
  (DATE '2026-07-27', 'O1', 'früh',  120.0),
  (DATE '2026-07-28', 'O2', 'spät',  170.0),
  (DATE '2026-07-29', 'O3', 'nacht', 70.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_31.csv' (FORMAT csv, HEADER true);

CREATE OR REPLACE TABLE week(d DATE, ofen VARCHAR, schicht VARCHAR, gas_m3 DOUBLE);
INSERT INTO week VALUES
  (DATE '2026-08-03', 'O1', 'früh',  130.0),
  (DATE '2026-08-04', 'O2', 'spät',  180.0),
  (DATE '2026-08-05', 'O3', 'nacht', 80.0),
  (DATE '2026-07-29', 'O3', 'nacht', 70.0);
COPY (SELECT d AS datum, ofen, schicht, gas_m3 FROM week) TO 'week_2026_32.csv' (FORMAT csv, HEADER true);
