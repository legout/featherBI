# OEE and downtime

Three machines, 20 days, one 480-minute shift each: `shifts.parquet` (60 rows) and `downtime.parquet`
(one stop per shift). Playbook: `skill/featherbi/references/domains/oee-downtime.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 59): `machine = M(i mod 3 + 1)`, `day = i div 3`. The stop starts at 09:00 and lasts
30 · (i mod 3 + 1) minutes (M1 30, M2 60, M3 90); its reason is `Jam` for day mod 4 ∈ {0, 1}, `Changeover`
for 2, `Tool break` for 3. `run_min = 480 − stop`; the ideal rate is 2 parts/min; `produced = run_min · 19 / 10`
(855, 798, 741); `scrap = produced div 50` (17, 15, 14).

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Downtime minutes | `3,600` | 20 days × (30 + 60 + 90) |
| Availability % | `87.5` | run 60 · 480 − 3 600 = 25 200 of planned 28 800 |
| Performance % | `95` | produced 20 · (855 + 798 + 741) = 47 880 of 2 · 25 200 = 50 400 |
| Quality % | `98.08` | scrap 20 · (17 + 15 + 14) = 920, so good 46 960 of 47 880 |
| OEE % | `81.53` | good 46 960 of the ideal output of the planned time 2 · 28 800 = 57 600 (= 0.875 · 0.95 · 0.9808) |

Pareto check: `Jam` has 10 days × 180 = 1 800 of the 3 600 downtime minutes (50 %).

## Two sections, two filter scopes

**Shift performance** reads `shifts`: the four factors, OEE by machine and the gauge. **Stops and causes** reads
`downtime`: minutes, the number of stops, the Pareto by reason, the minutes per day and machine, the timeline and
the stop log. The machine and date filters apply to both. A shift has no stop reason, so the `reason` filter
narrows only the stops; a text tile says so on the page, and so does a note under *OEE %* (the note needs a build from `main`).

## A journey: which machine, which cause, which week

Worked from the rule. Per shift, M1 runs 450 min and makes 855 parts with 17 scrap, M2 420 min, 798 and 15, M3
390 min, 741 and 14; the ideal output of a 480-minute shift is 960 parts.

1. *OEE % by machine* shows M1 87.29 (838 / 960), M2 81.56 (783 / 960) and M3 75.73 (727 / 960).
2. Click the **M3** bar, or choose M3 in the `machine` filter. Availability 81.25 (390 / 480), Performance 95
   (741 / 780), Quality 98.11 (727 / 741), OEE 75.73 and the gauge 89.1 (75.73 / 85). Downtime minutes 1,800
   (20 × 90) in 20 stops; the Pareto shows Jam 900, Changeover 450 and Tool break 450.
3. Click the **Jam** bar of the Pareto, or choose Jam in the `reason` filter. Downtime minutes 900 in 10 stops.
   OEE stays 75.73 and the gauge 89.1: the reason does not filter shifts.
4. On *Downtime minutes per day by machine*, with **Select range** on, drag from 3 to 9 March; without a drag,
   set From 2025-03-03 and To 2025-03-09 in the filter panel. Days 0, 1, 4 and 5 of that week are Jam days, so
   Downtime minutes is 360 in 4 stops, and the stop log lists M3 on 3, 4, 7 and 8 March with 90 minutes each.

This config builds with the published 0.10.1 package, selections included. The table tools of the stop log, the
**Zoom** button and **Edit selection** are on `main` and not in a release yet.

## Gauge: OEE against an illustrative target

The `gauge` shows OEE as a percentage of **85 %, an illustrative target chosen for this example, not data**: 81.53 / 85 = `95.9`. Without a real target a gauge would invent one; the tile title says so. It follows the machine and date filters; reason applies only to downtime, not to shifts, and the page says so beside the figures.
