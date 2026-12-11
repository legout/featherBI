# Open-data fixture

A recurring export a viewer re-opens in a built page (spec 0015, ADR 0010): two raw workbooks of one
layout and four weekly CSVs, each ≤ 20 rows. The totals below were added up by hand from the rows, never
copied from a query result; they are the oracle for `tests/open.test.mjs` and for the page tests.
`make.sql` regenerates the files.

## The workbooks (2026_07_Ofendaten.xlsx, 2026_08_Ofendaten.xlsx)

One layout, as a real export writes it: sheet `Daten` with a title block (rows 1–2), a header row
(row 3: `datum, ofen, schicht, gas_m3`), a units row (row 4: `m³` under the measure), then the data.
Most dates are Excel serial numbers as text (days since 1899-12-30; 2026-07-01 is 46204), a few are
`dd.mm.yyyy` text, and each workbook repeats one of its own rows. The dashboard's `read`
(`read_xlsx({{file}}, sheet='Daten', range='A3:D99', header=true, all_varchar=true)`) drops the units
row and parses both date forms.

2026_07 (Juli): 13 data rows as written, 12 without the duplicated row (2026-07-03, O1, früh, 120.0).

| datum | ofen | schicht | gas_m3 | date written as |
|---|---|---|---:|---|
| 2026-07-01 | O1 | früh | 100.0 | serial 46204 |
| 2026-07-01 | O2 | spät | 200.0 | serial 46204 |
| 2026-07-01 | O3 | nacht | 50.0 | `01.07.2026` |
| 2026-07-02 | O1 | früh | 110.0 | serial 46205 |
| 2026-07-02 | O2 | spät | 190.0 | serial 46205 |
| 2026-07-02 | O3 | nacht | 60.0 | serial 46205 |
| 2026-07-02 | O1 | spät | 40.0 | `02.07.2026` |
| 2026-07-03 | O1 | früh | 120.0 | serial 46206 |
| 2026-07-03 | O2 | spät | 180.0 | serial 46206 |
| 2026-07-03 | O3 | nacht | 70.0 | serial 46206 |
| 2026-07-03 | O2 | nacht | 30.0 | serial 46206 |
| 2026-07-03 | O3 | früh | 80.0 | serial 46206 |
| 2026-07-03 | O1 | früh | 120.0 | serial 46206, duplicate |

2026_08 (August): the same layout and row count; 2026-08-04 is serial 46238.
Rows: (O1 früh 105.0, O2 spät 195.0, O3 nacht 55.0 as `04.08.2026`, O1 früh 115.0, O2 spät 185.0,
O3 nacht 65.0, O1 spät 45.0 as `05.08.2026`, O1 früh 125.0, O2 spät 175.0, O3 nacht 75.0,
O2 nacht 35.0, O3 früh 85.0) and the duplicate (2026-08-06, O1, früh, 125.0).

## The weekly CSVs (week_2026_29.csv … week_2026_32.csv)

A header row (`datum,ofen,schicht,gas_m3`) and ISO dates; week 32 repeats week 31's last row
(2026-07-29, O3, nacht, 70.0), a late export.

| file | rows | sum of gas_m3 |
|---|---:|---:|
| week_2026_29.csv | 3 | 300.0 (100 + 150 + 50) |
| week_2026_30.csv | 3 | 330.0 (110 + 160 + 60) |
| week_2026_31.csv | 3 | 360.0 (120 + 170 + 70) |
| week_2026_32.csv | 4 | 460.0 (130 + 180 + 80 + the repeated 70) |

## Totals

Hand arithmetic, per file and combined, with and without dedup. `dashboard.yaml` stacks each sample
with `UNION ALL BY NAME` and dedups with `combine: SELECT DISTINCT * FROM {{rows}}`, so the **build's
snapshot is the deduped line of each group**; the raw lines are what a `{{rows}}` without `combine`
would give, and the per-file lines are what opening one file shows.

- 2026_07 as written: 13 rows, 1350.0 (100+200+50+110+190+60+40+120+180+70+30+80+120)
- 2026_07 deduped: 12 rows, 1230.0 (1350.0 − the duplicated 120.0)
- 2026_08 as written: 13 rows, 1385.0 (105+195+55+115+185+65+45+125+175+75+35+85+125)
- 2026_08 deduped: 12 rows, 1260.0 (1385.0 − the duplicated 125.0)
- combined workbooks, no dedup: 26 rows, 2735.0 (1350.0 + 1385.0)
- combined workbooks, deduped: 24 rows, 2490.0 (1230.0 + 1260.0; no row appears in both months)
- combined CSVs, no dedup: 13 rows, 1450.0 (300.0 + 330.0 + 360.0 + 460.0)
- combined CSVs, deduped: 12 rows, 1380.0 (1450.0 − the 70.0 repeated across weeks 31 and 32)

The dashboard reads the workbooks as the source `ofen` and the CSVs as `wochen`; `ziele` is an
ordinary source whose SQL must never reach the page.
