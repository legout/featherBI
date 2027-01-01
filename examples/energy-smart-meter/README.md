# Energy / smart meter

Four meters, quarter-hour readings for a week: 2 688 rows in `readings.parquet` (`read_at`, `meter`, `kwh`
per interval). Playbook: `skill/featherbi/references/domains/energy-smart-meter.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 2 687): `meter = M(i mod 4 + 1)`, `slot = i div 4` (0 … 671),
`read_at = 2025-03-03 00:00 + 15 · slot minutes`, `hour = (slot mod 96) div 4`,
`kwh = (100 + 50 · (i mod 4) + 10 · hour) / 1000`.

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Intervals | `2,688` | 4 meters × 672 |
| Peak demand kW | `1.92` | highest kwh is M4 at hour 23: (100 + 150 + 230) / 1000 = 0.48 kWh per 15 min, × 4 |
| Meter M1 kWh | `144.48` | one day: 4 · (24 · 100 + 10 · (0 + … + 23)) = 20 640 Wh = 20.64 kWh; × 7 days |
| Consumption kWh | `779.52` | meter m has 144.48 + 33.6 · m (one day adds 4 · 24 · 50 · m = 4.8 · m kWh); sum over m = 0 … 3 is 4 · 144.48 + 33.6 · 6 |

## Gallery snapshot: `dashboard-visible-grid-gallery.yaml`

    duckdb < make-gallery.sql
    uv run --locked --project ../.. featherbi build dashboard-visible-grid-gallery.yaml

The gallery uses `data/household_energy_hourly.csv.gz`, derived from Hebrail, G.
and Berard, A. (2006), *Individual Household Electric Power Consumption*, UCI
Machine Learning Repository,
[doi:10.24432/C58K54](https://doi.org/10.24432/C58K54), CC BY 4.0.
The original 2,075,259 one-minute rows were aggregated to 34,589 hourly rows
from 2006-12-16 17:00 through 2010-11-26 21:00. Snapshot SHA-256:
`f4b2b2cf89b36c492ac186b85dd03fbcafadabe88c0b324f213b89831166193a`.

### What the columns mean

- `kwh`: the mean active power (kW) of the minutes measured in that hour, taken as the energy of the whole hour.
  For the 83 hours with fewer than 60 measured minutes it is an estimate.
- `peak_kw`: the highest one-minute power of the hour. A spike shorter than a minute is not seen.
- `readings`: the minutes measured in the hour (the table calls it `minutes_measured`).
- 421 of the 34,589 hours have no valid measurement, among them 9 whole days (2007-04-29, 2009-06-14, 2010-01-13,
  2010-08-18 to 21, 2010-09-26 and 27). They count as nothing in every total and average, so a period that
  contains them is understated. *Hours with measurements* and *Days with measurements* say how much a figure rests on.
- `hour` is the hour of the source's local clock (19 means 19:00 to 19:59); `day_type` is Weekday (Monday to
  Friday) or Weekend. Public holidays are not marked.
- One household near Paris. Not a city, not a tariff and not a benchmark.

### A journey: the week of the highest peak

The page has four tabs (Consumption, Daily rhythm, Sub-metering, Data & method). Three filters apply to every
tile on every tab: the date range, `hour` and `day_type`. Each has a pointer gesture and an input in the filter
panel, so no step needs a drag.

1. Open the page. Consumption 37,302.15 kWh, Peak demand 11.12 kW (11.122 unrounded), Hours with measurements
   34,168 (34,589 − 421), Days with measurements 1,433 (1,442 calendar days − 9).
2. Pick the week of the peak. On *Daily household consumption (kWh)* or *Daily peak demand*, with **Select range**
   on, drag across the days; the two charts share one zoom window (`zoom: {sync: days}`), so zoom in first for a
   week-wide target. Without a drag, type From 2009-02-16 and To 2009-02-22 in the filter panel. Consumption
   151.97 kWh, Peak demand 11.12 kW, 168 hours, 7 days.
3. Open **Daily rhythm**. Click **Weekend** in the legend of *Working days and weekends*, or choose Weekend in the
   `day_type` filter (focus it, Enter, arrow to Weekend, Enter). The chip reads `day_type: Weekend`.
   On Consumption: 59.24 kWh, 48 hours, 2 days.
4. On *Average hourly consumption*, with **Select range** on, drag from 17 to 20; or type 17 and 20 into the
   `hour` filter. Consumption 18.77 kWh, 8 hours, 2 days, Peak demand still 11.12 kW.
5. *Highest-demand hours* now lists those 8 hours, highest peak first. Its first row is `2009-02-22 17:00`, Sun,
   `peak_kw` 11.12, `kwh` 4.83, 60 minutes measured: the Sunday early-evening hour that holds the peak of all
   47 months. The Saturday rows of the same hours stay below 1.3 kW.
6. **Reset** in the filter panel returns to step 1.

Without any filter, *Average hourly consumption* is highest at hour 20 (1.899 kWh) and lowest at hour 4 (0.444);
at hour 7 a weekday averages 1.715 and a weekend day 0.961. Weekends hold 11,915.80 kWh in 9,654 measured hours.

The figures above were not read from the page. A separate script over the frozen CSV gives them, for example
step 4:

    python3 -c "
    import csv, gzip, datetime
    rows = [r for r in csv.DictReader(gzip.open('data/household_energy_hourly.csv.gz', 'rt'))
            if r['kwh'] and '2009-02-16' <= r['day'] <= '2009-02-22'
            and datetime.date.fromisoformat(r['day']).isoweekday() > 5 and 17 <= int(r['hour']) <= 20]
    print(round(sum(float(r['kwh']) for r in rows), 2), len(rows), max(float(r['peak_kw']) for r in rows))"

It prints `18.77 8 11.122`.

This config builds with the published 0.10.1 package, and every step above works there. **Edit selection** (a form
for the dragged range), the **Zoom** button and the table's search, filter pills and row viewer are on `main` and
not in a release yet.
