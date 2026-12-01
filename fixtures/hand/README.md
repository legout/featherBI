# Hand fixture

Twelve sales rows and two targets, small enough to add up by hand. The values below are the
oracle for the journey tests: they were worked out on paper from the rows, never copied from
a query result. `make.sql` regenerates `sales.parquet` and `targets.xlsx`.

## sales (12 rows)

| order_date | region | channel | revenue |
|---|---|---|---:|
| 2025-01-05 | EU | Online | 100.00 |
| 2025-01-05 | US | Online | 200.00 |
| 2025-01-15 | EU | Retail | 150.00 |
| 2025-01-25 | US | Retail | 250.00 |
| 2025-02-05 | EU | Online | 120.00 |
| 2025-02-05 | US | Online | 220.00 |
| 2025-02-15 | EU | Retail | 180.00 |
| 2025-02-25 | US | Retail | 270.00 |
| 2025-03-05 | EU | Online | 140.00 |
| 2025-03-05 | US | Online | 240.00 |
| 2025-03-15 | EU | Retail | 160.00 |
| 2025-03-25 | US | Retail | 230.50 |

`revenue` is `DECIMAL(10,2)`.

## targets (`targets.xlsx`)

| region | target |
|---|---:|
| EU | 800 |
| US | 1500 |

## Hand-computed values

Revenue by region and month:

| | 2025-01 | 2025-02 | 2025-03 | Total |
|---|---:|---:|---:|---:|
| EU | 100 + 150 = 250.00 | 120 + 180 = 300.00 | 140 + 160 = 300.00 | 850.00 |
| US | 200 + 250 = 450.00 | 220 + 270 = 490.00 | 240 + 230.50 = 470.50 | 1,410.50 |
| Total | 700.00 | 790.00 | 770.50 | **2,260.50** |

Revenue by channel:

| | EU | US | Total |
|---|---:|---:|---:|
| Online | 100 + 120 + 140 = 360.00 | 200 + 220 + 240 = 660.00 | 1,020.00 |
| Retail | 150 + 180 + 160 = 490.00 | 250 + 270 + 230.50 = 750.50 | 1,240.50 |

| Value | Expected | Shown as (`format: currency`) |
|---|---:|---|
| Revenue, no filter (hand total) | 2,260.50 | `$2,260.50` |
| Revenue, region = EU | 850.00 | `$850.00` |
| Revenue, channel = Online | 1,020.00 | `$1,020.00` |
| EU × 2025-02 pivot cell | 300.00 | `$300.00` |
| Rows, no filter | 12 | |
| Rows, region = EU | 6 | |

## Pareto, histogram, candlestick, timeline (`presets.yaml`)

**Pareto**, revenue by region and channel (the channel table above), largest first; the
cumulative share is the running sum over the hand total 2,260.50:

| Bar | Revenue | Running sum | Cumulative share |
|---|---:|---:|---:|
| US Retail | 750.50 | 750.50 | 750.50 / 2,260.50 = 33.2 % |
| US Online | 660.00 | 1,410.50 | 1,410.50 / 2,260.50 = 62.4 % |
| EU Retail | 490.00 | 1,900.50 | 1,900.50 / 2,260.50 = 84.1 % |
| EU Online | 360.00 | 2,260.50 | 100 % |

**Histogram**, order values in bins of 50 (`lo` included, `hi` excluded); each `hi` is the
next `lo`:

| lo | hi | Orders | count |
|---:|---:|---|---:|
| 100 | 150 | 100, 120, 140 | 3 |
| 150 | 200 | 150, 180, 160 | 3 |
| 200 | 250 | 200, 220, 240, 230.50 | 4 |
| 250 | 300 | 250, 270 | 2 |

The same bins by channel (`series`); the two channels share only the 200..250 bin:

| lo | hi | Online | Retail |
|---:|---:|---|---|
| 100 | 150 | 100, 120, 140 = 3 | |
| 150 | 200 | | 150, 180, 160 = 3 |
| 200 | 250 | 200, 220, 240 = 3 | 230.50 = 1 |
| 250 | 300 | | 250, 270 = 2 |

**Raw DATE `x`** (line "Revenue by day and region", bar "Daily revenue"): `x` is `order_date`
itself, so the categories are the nine sales days, labelled `2025-01-05` and so on. EU sold
150.00 on 2025-01-15, that day's one order, so a click on that point sets `day` and leaves
150.00. On 2025-02-05 the bar is 120 + 220 = 340.

**TIMESTAMP `x`** (`timestamps.yaml`, bar "Amount by instant"): four made-up rows, written inline
in the source, two pairs within one second. Each instant is its own category, labelled as the
`instant` select shows it, and a click on a bar leaves that row's amount:

| ts | amount |
|---|---:|
| 2025-01-05 12:00:00.1 | 10 |
| 2025-01-05 12:00:00.9 | 20 |
| 2025-01-05 12:00:01 | 30 |
| 2025-01-05 12:00:01.123456 | 40 |
| Total | 100 |

The same config has `precise`, three rows for the two timestamp types a millisecond number cannot
carry. `ns` is a `TIMESTAMP_NS`: the first two rows are one nanosecond apart and stay two
categories. `zoned` is a `TIMESTAMP WITH TIME ZONE`: the chart shows it in UTC, while the test
builds the page with `TZ=Europe/Berlin`, so the `zoned` select has `2025-01-05 13:00:00.5+01`
and `2025-07-05 14:00:00+02`. A click sets the option of the same instant.

| ns | zoned (UTC) | amount |
|---|---|---:|
| 2025-01-05 12:00:00.123456001 | 2025-01-05 12:00:00.5+00 | 1 |
| 2025-01-05 12:00:00.123456002 | 2025-01-05 12:00:00.5+00 | 2 |
| 2025-07-05 12:00:00 | 2025-07-05 12:00:00+00 | 4 |
| Total | | 7 |

By `zoned`: January 1 + 2 = 3, July 4.

**Candlestick**, three made-up price rows on three of the sales days (`x` is a DATE), written
inline in the tile SQL. A click on 2025-01-15 leaves that day's one order, 150.00:

| x | open | high | low | close | volume | |
|---|---:|---:|---:|---:|---:|---|
| 2025-01-05 | 100 | 115 | 95 | 110 | 1000 | rising (close > open) |
| 2025-01-15 | 110 | 112 | 98 | 102 | 1500 | falling |
| 2025-01-25 | 102 | 120 | 101 | 118 | 800 | rising |

**Timeline**, four made-up machine states on 2025-01-06, written inline in the tile SQL:

| name | start | end | state |
|---|---|---|---|
| M1 | 08:00 | 12:00 | run |
| M1 | 12:00 | 13:00 | down |
| M1 | 14:00 | 16:00 | run |
| M2 | 09:00 | 15:00 | run |

M1 has no bar from 13:00 to 14:00; M2 has none before 09:00 or after 15:00.

## Brush (`brush.yaml`)

Each brushing chart leaves out its own target, so it keeps every point; the KPIs follow the selection.

| Brush | Selection | Revenue | Orders |
|---|---|---:|---:|
| "Daily revenue" (`brush: date`), 2025-02-01 to 2025-02-28 | the February column above | 790.00 | 4 |
| the same, with region = EU | 120 + 180 | 300.00 | 2 |
| "Revenue by sales day" (`brush: day`), the three sales days 2025-01-15, 2025-01-25, 2025-02-05 | 150 + 250 + (120 + 220) | 740.00 | 4 |
| the same after the chip 2025-01-15 is removed | 250 + (120 + 220) | 590.00 | 3 |
| "Orders by day and amount" (`brush: [date, amount]`), 2025-01-10 to 2025-02-10 and 110 to 230 | 150 (01-15), 120 and 220 (02-05); 250 (01-25) is above 230, 100 and 200 (01-05) are before the 10th | 490.00 | 3 |
| the same after the date chip is removed: 110 to 230 over the whole period | 200 + 150 + 120 + 220 + 180 + 140 + 160; 100 is below, 250, 270, 240 and 230.50 are above | 1,170.00 | 7 |

The default date range (`default: all`) is the first to the last sales day, 2025-01-05 to 2025-03-25.
