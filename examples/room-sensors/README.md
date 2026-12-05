# Room sensors

Four room sensors, one week at one reading per minute: `readings.parquet` (40,320 rows: `sensor`, `ts`, `temp_c`).
Synthetic data; the comfort band (20–26 °C) and the minimum excursion length (5 min) are assumptions of this example.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 40319): `sensor` = S1 … S4 by `i mod 4`; `minute` = `i div 4`; `ts` = 2025-03-03 00:00 + `minute` minutes.
`temp_c` = a base of 22.5 plus a sensor offset, a thermostat cycle (triangle wave, 45 min), a daily wave (warmest 16:30) and
noise from `hash(i)`, with three incidents: a window left open overnight on day 3 (S1 falls), a heater stuck on day 6 (S2 and
S4 rise) and direct sun on day 7 (S3 only). Everything is in `make.sql`.

## Figures (from the rule above, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Week at a glance | Average 22.8 °C, lowest 15.2 °C, highest 28.2 °C | over all 40,320 readings |
| Average by sensor | S1 22.1, S2 22.6, S3 22.9, S4 23.4 °C | per sensor, 10,080 readings each |
| Comfort band & excursions | the lowest reading belongs to S1, on day 3 | the overnight window |

It has three tabs (week, comfort band, daily rhythm) and shows what a dashboard looks like when the analysis, not the
chart type, carries it: the excursion logic is SQL over the snapshot.
