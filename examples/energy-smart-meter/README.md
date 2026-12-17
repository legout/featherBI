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
from 2006-12-16 through 2010-11-26. Mean active power becomes estimated hourly
kWh; peak demand remains the highest observed minute in that hour. The
independently calculated checks are `37,302.15 kWh` and `11.122 kW` peak.
Snapshot SHA-256:
`f4b2b2cf89b36c492ac186b85dd03fbcafadabe88c0b324f213b89831166193a`.
