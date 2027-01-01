# Open data: a recurring export the viewer opens themselves

Spec 0015. A dashboard over files that come again every week or month: the build reads a **sample**, and the viewer opens the
next files in the built page with **Open data**. Nothing is uploaded; the page reads the files in the browser with the source's
own `read`, and every tile, filter and the header line follow. Two variants of one small domain (gas use of furnaces O1–O3):

| Config | Source | Sample (read by the build) | Files the viewer opens |
|---|---|---|---|
| `dashboard.yaml` | weekly CSV reports | `week_2026_29.csv`, `week_2026_30.csv` | `week_2026_31.csv`, `week_2026_32.csv` |
| `dashboard-excel.yaml` | monthly Excel export (`.xlsx`) | `2026_07_Ofendaten.xlsx` | `2026_08_Ofendaten.xlsx` |

    duckdb < make.sql                   # writes the seven CSV/xlsx files next to this README
    featherbi build dashboard.yaml      # or dashboard-excel.yaml; from a checkout: uv run --locked --project ../.. featherbi build …

`make.sql` is deterministic and writes every value out; the files are synthetic and hold no real plant data. Both
configs use `combine: "SELECT DISTINCT * FROM {{rows}}"`, so a row that two files repeat counts once. Opening
**replaces** the source's data; it does not add to the sample or to what was opened before.

The page is a small operational report in German, as the export is: *Gas gesamt* (total gas, m³), *Meldungen*
(reports, one row each), *Gas je Meldung* (gas per report), *Gas je Ofen* (by furnace; a click on a bar selects
the furnace), *Gas je Tag* (by day) and the rows themselves. A text tile on the page tells the viewer how to open
the next report and what happens to the data.

## A journey: the weekly report (`dashboard.yaml`)

Open `dist/open-data.html`. **Open data** in the header is a normal button (Tab reaches it, Enter opens the
browser's file dialog). Every figure below is added up by hand from the rows `make.sql` writes.

| Step | Meldungen | Gas gesamt | Gas je Meldung | Gas je Ofen | Period |
|---|---:|---:|---:|---|---|
| 1. Page as built (weeks 29, 30) | 6 | **630** = (100+150+50) + (110+160+60) | 105.00 = 630 / 6 | O1 210, O2 310, O3 110 | 2026-07-13 – 2026-07-22 |
| 2. Open `week_2026_31.csv` + `week_2026_32.csv` (select both) | 6 | **750** = (120+170+70) + (130+180+80) | 125.00 = 750 / 6 | O1 250, O2 350, O3 150 | 2026-07-27 – 2026-08-05 |
| 3. Open `week_2026_33_ohne_gas.csv` | 6 | **750**, unchanged | 125.00 | unchanged | unchanged |
| 4. Open `week_2026_31.csv` alone | 3 | **360** = 120+170+70 | 120.00 | O1 120, O2 170, O3 70 | 2026-07-27 – 2026-07-29 |
| 5. Reload the page | 6 | **630** | 105.00 | O1 210, O2 310, O3 110 | 2026-07-13 – 2026-07-22 |

- Step 2 is a replacement: 750 is the sum of weeks 31 and 32 alone. Appended to the sample it would be 1,380.
  Week 32 repeats week 31's last row (2026-07-29, O3, nacht, 70). Raw, the two files hold 7 rows and 820;
  `combine` drops the repeat, hence 6 rows and 750. The header says `Opened 2 files`, and the date range is the new
  period.
- Step 3 is a file that breaks the source's contract: it has no `gas_m3` column. The page keeps the data of step 2
  and shows one alert that begins with the file name and names the column (`week_2026_33_ohne_gas.csv: …
  "gas_m3" …`; the rest is DuckDB's wording). Nothing is half-loaded.
- Step 4 replaces again: three rows, not nine.
- Step 5: opened data is not saved. A reload returns to the sample the build read.
- At any step the filters follow the data that is open. After step 2, choosing O2 in the `ofen` filter (or clicking
  its bar) gives Gas gesamt 350 (170+180) in 2 Meldungen.

No file leaves the browser: the page reads it with the source's own `read` in DuckDB-WASM and makes no upload
request. Built with `--offline`, the page makes no request at all.

## The monthly workbook (`dashboard-excel.yaml`)

| Step | Meldungen | Gas gesamt | Gas je Meldung | Gas je Ofen | Period |
|---|---:|---:|---:|---|---|
| 1. Page as built (`2026_07_Ofendaten.xlsx`) | 6 | **900** = 100+200+110+190+120+180 | 150.00 = 900 / 6 | O1 330, O2 570 | 2026-07-01 – 2026-07-03 |
| 2. Open `2026_08_Ofendaten.xlsx` | 6 | **890** = 105+195+115+185+125+165 | 148.33 = 890 / 6 | O1 345, O2 545 | 2026-08-03 – 2026-08-05 |
| 3. Open `week_2026_33_ohne_gas.csv` | 6 | **890**, unchanged | 148.33 | unchanged | unchanged |
| 4. Reload the page | 6 | **900** | 150.00 | O1 330, O2 570 | 2026-07-01 – 2026-07-03 |

The August workbook writes its last row twice (2026-08-05, O2, spät, 165): 7 rows and 1,055 as written, 6 rows and
890 after `combine`. The header says `Opened 2026_08_Ofendaten.xlsx`. After opening, the ofen filter still lists O1
and O2, and the date range is the new period. In step 3 the file dialog offers only `.xlsx`; a CSV chosen anyway is
refused with `week_2026_33_ohne_gas.csv: is not a .xlsx file` and the August figures stay.

## Versions

Both configs build with the published 0.10.1 package, and every step above works there. The table's search, filter
pills and row viewer are on `main` and not in a release yet.

## Try also

- Set `start: empty` on the source and rebuild: the tiles say *Open data to see this tile.* until a file is opened.
- Open two files of which one breaks the contract: nothing is replaced, and the alert names the broken file.
