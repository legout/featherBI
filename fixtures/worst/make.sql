-- Regenerates the worst-case filter domain. Run inside fixtures/worst: duckdb < make.sql
COPY (
  SELECT * FROM (VALUES
    ('Benachrichtigungseinstellungen'),
    ('王秀英'),
    ('نور الهدى'),
    ('🦊 Fox'),
    ('J')
  ) AS t(label)
) TO 'worst.parquet' (FORMAT parquet);
