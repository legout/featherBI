# Weather

Three stations, 90 days of daily observations: `observations.parquet` (270 rows: `station`, `day`, `temp_c`, `precip_mm`).
Playbook: `skill/featherbi/references/domains/weather.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 269): `station` by i mod 3 (Coast, Valley, Peak); `d = i div 3` (0 … 89), `day = 2025-01-01 + d` days;
`temp_c = [10, 14, 2][station] + d mod 10`; `precip_mm = [4, 2, 8][station]` when d mod 6 = 5, else 0.

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Observations | `270` | 3 stations × 90 days |
| Average °C | `13.17` | mean of d mod 10 is 4.5 (9 full cycles); mean of the bases is 26 / 3; 8.667 + 4.5 = 13.167 |
| Maximum °C | `23` | Valley 14 + 9 |
| Minimum °C | `2` | Peak 2 + 0 |
| Precipitation, sum of station totals mm | `210` | wet days d = 5, 11, … 89 are 15 per station; 15 · (4 + 2 + 8) |

Bar check: precipitation by station is Coast 60, Valley 30, Peak 120 (mean station total 70).

## Temperature band (range filter `temperature`, worked on paper from the rule)

`temp_c` is the station's base plus m = d mod 10, and every m occurs 9 times per station (d = 0 … 89). The range filter is
inclusive at both ends. Per station, the m that fall in the band, and the readings they make:

| Band | Coast (10 + m) | Valley (14 + m) | Peak (2 + m) | Observations |
|---|---|---|---|---|
| 10 – 20 °C | m 0 … 9: 90 | m 0 … 6: 63 | m 8, 9: 18 | 171 |
| ≥ 10 °C (minimum only) | 90 | 90 | 18 | 198 |
| ≤ 20 °C (maximum only) | 90 | 63 | 90 | 243 |

With the band 10 – 20 °C the KPIs show:

- Observations 171.
- Average °C 15: per cycle of ten days the temperatures in the band add up to 145 (Coast, 10 + … + 19), 119 (Valley,
  14 + … + 20) and 21 (Peak, 10 + 11); 9 · (145 + 119 + 21) = 2565, and 2565 / 171 = 15.
- Maximum °C 20 (Valley, m = 6) and Minimum °C 10 (Coast, m = 0; Peak, m = 8).
- Precipitation 102 mm: the wet days d = 5, 11, … 89 have m = 5, 1, 7, 3, 9, three times over. Coast is wet on all 15
  (15 · 4 = 60), Valley on those with m ≤ 6 (m = 5, 1, 3: 9 days · 2 = 18), Peak on those with m ≥ 8 (m = 9: 3 days · 8 = 24).

February 2025 alone (28 days, 3 stations) has 84 observations.

## Brush (scatter "Precipitation against temperature", worked on paper from the rule)

The scatter has `brush: temperature`: a drag from 10 to 20 °C sets the band above (171 observations, chip
`temperature: 10 – 20`), and the scatter itself keeps every point.

With a second range `precipitation: {col: precip_mm}` and `brush: [temperature, precipitation]`, a rectangle from
10 to 20 °C and from 1 to 5 mm keeps the wet readings of 2 mm (Valley) and 4 mm (Coast) in the band; Peak's 8 mm and
every dry reading are outside:

| Selection | Coast (4 mm) | Valley (2 mm) | Peak (8 mm) | Observations | Precipitation mm |
|---|---|---|---|---|---|
| 10 – 20 °C and 1 – 5 mm | all 15 wet days | wet days with m ≤ 6: 9 | none | 24 | 15 · 4 + 9 · 2 = 78 |
| 1 – 5 mm alone | 15 | 15 | none | 30 | 15 · 4 + 15 · 2 = 90 |

## A second config in this folder

`dashboard-timetable.yaml` is the same data with another look: the `timetable-board` design and `layout: tabs`, one tab per section. Build it with `featherbi build dashboard-timetable.yaml`. It shows that a config, not the data, decides the page.

## Coverage variant: `dashboard-timetable-minimal.yaml`

`design: timetable-board` with `theme: minimal`, two tabs. **Temperature** has an `area` of the average of the three stations per day; **Rainfall** has a `calendar` of the precipitation of all stations per day (90 days, a wet day every sixth day) and the station bar. A calendar needs one row per day, so the daily sum over the three stations is used.

    uv run --locked --project ../.. featherbi build dashboard-timetable-minimal.yaml

- Mean °C: `13.2 °C` (13.17 as above, one decimal)
- Rainfall: `210 mm` (as above)

With all stations selected, each wet day (d mod 6 = 5) shows 4 + 2 + 8 = 14 mm in the calendar; 15 such days. Filtering a station updates the totals.

## Gallery snapshot: `dashboard-timetable-gallery.yaml`

    duckdb < make-gallery.sql
    uv run --locked --project ../.. featherbi build dashboard-timetable-gallery.yaml

The gallery uses `data/beijing_air_daily.csv.gz`, derived from Chen, S. (2017),
*Beijing Multi-Site Air Quality*, UCI Machine Learning Repository,
[doi:10.24432/C5RK5G](https://doi.org/10.24432/C5RK5G), CC BY 4.0.
Twelve hourly station files were aggregated to 17,532 daily station rows from
2013-03-01 through 2017-02-28. PM2.5, PM10, temperature and wind are averages;
precipitation is a sum. Missing observations are not converted to zero and
source-hour coverage is retained. The rounded gallery mean is `79.87 µg/m³`.
Snapshot SHA-256:
`defab178f8f4f13fc446d0c6edf451568516e10845cffb7ed786e790066f8188`.
