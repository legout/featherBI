# Open data: a recurring export the viewer opens themselves

Spec 0015. A dashboard over files that come again every week or month: the build reads a **sample**, and the viewer opens the
next files in the built page with **Open data**. Nothing is uploaded; the page reads the files in the browser with the source's
own `read`, and every tile, filter and the header line follow. Two variants of one small domain (gas use of furnaces O1–O3):

| Config | Source | Sample (read by the build) | Files the viewer opens |
|---|---|---|---|
| `dashboard.yaml` | weekly CSV reports | `week_2026_29.csv`, `week_2026_30.csv` | `week_2026_31.csv`, `week_2026_32.csv` |
| `dashboard-excel.yaml` | monthly Excel export (`.xlsx`) | `2026_07_Ofendaten.xlsx` | `2026_08_Ofendaten.xlsx` |

    duckdb < make.sql                   # writes the six CSV/xlsx files next to this README
    featherbi build dashboard.yaml      # or dashboard-excel.yaml; from a checkout: uv run --locked --project ../.. featherbi build …

`make.sql` is deterministic. Open `dist/open-data.html` (or `open-data-excel.html`), click **Open data** in the header, pick the files
named below and compare. Both configs use `combine: "SELECT DISTINCT * FROM {{rows}}"`, so a row that two files repeat counts once.
Opening replaces the source's data; it does not add to the sample.

## Figures (added up by hand from the rows `make.sql` writes)

Weekly CSV (`dashboard.yaml`):

| Step | Rows | Gas gesamt | Period |
|---|---:|---:|---|
| Page as built (weeks 29, 30) | 6 | **630** = (100+150+50) + (110+160+60) | 2026-07-13 – 2026-07-22 |
| Open `week_2026_31.csv` + `week_2026_32.csv` (select both) | 6 | **750** = 120+170+70 + 130+180+80 | 2026-07-27 – 2026-08-05 |

Week 32 repeats week 31's last row (2026-07-29, O3, nacht, 70). Raw, the two files hold 7 rows and 820; `combine` drops the repeat,
hence 6 rows and 750. The header says `Opened 2 files`.

Excel (`dashboard-excel.yaml`):

| Step | Rows | Gas gesamt | Period |
|---|---:|---:|---|
| Page as built (`2026_07_Ofendaten.xlsx`) | 6 | **900** = 100+200+110+190+120+180 | 2026-07-01 – 2026-07-03 |
| Open `2026_08_Ofendaten.xlsx` | 6 | **890** = 105+195+115+185+125+165 | 2026-08-03 – 2026-08-05 |

The August workbook writes its last row twice (2026-08-05, O2, spät, 165): 7 rows and 1,055 as written, 6 rows and 890 after
`combine`. The header says `Opened 2026_08_Ofendaten.xlsx`. After opening, the ofen filter still lists O1 and O2, and the date range
is the new period.

## Try also

- Open a file with a missing or renamed column: the page keeps its data and shows one alert naming the file and the column.
- Set `start: empty` on the source and rebuild: the tiles say *Open data to see this tile.* until a file is opened.
- Reload the page: it returns to the sample. Opened data is not saved.
