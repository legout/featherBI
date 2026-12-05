-- Generates readings.parquet next to this file. Run here: duckdb < make.sql
-- Deterministic: every value is a pure function of the row number i (no clock, no
-- random(), no network).
-- 4 sensors x 10 080 minutes (7 days from Monday 2025-03-03): i = 0 ... 40 319.
--   sensor = 'S' || (i mod 4 + 1); minute = i div 4; ts = 2025-03-03 00:00 + minute minutes
-- Synthetic demo scenario, room temperature in °C (all made up):
--   base 22.5, sensor offsets S1 -0.4 (by the window) .. S4 +0.9 (sunlit wall)
--   thermostat cycle: triangle wave, period 45 min, amplitude 0.5 .. 1.0, phase per sensor
--   daily wave: warmest 16:30, coolest 04:30, amplitude 0.6 .. 1.5
--   three incidents (ramp up, hold, exponential recovery), amps per sensor S1 .. S4:
--     day 3 23:40, 150 min  window left open overnight: S1 falls
--     day 6 09:05,  90 min  heater stuck on:           S2 and S4 rise
--     day 7 13:00,  25 min  S3 stands in direct sun:   S3 only
--   noise +-0.15, from hash(i)
COPY (
  WITH p AS (
    SELECT 22.5 AS base, [-0.4, 0.1, 0.4, 0.9] AS off, [1.0, 0.7, 0.6, 0.5] AS cyc,
           [1.2, 0.8, 0.6, 1.5] AS day
  ),
  r AS (SELECT i, i // 4 AS m, i % 4 + 1 AS s FROM range(40320) t(i)),
  w AS (
    SELECT r.i, r.m, r.s,
           p.off[r.s]
           + p.cyc[r.s] * (2 * ABS(2 * ((r.m / 45.0 + r.s * 0.17)
                                        - FLOOR(r.m / 45.0 + r.s * 0.17 + 0.5))) - 1)
           + p.day[r.s] * COS(2 * PI() * (r.m % 1440 - 990) / 1440.0) AS wave
    FROM r, p
  ),
  incidents(t0, dur, up, down, amp) AS (
    VALUES
      (4300, 150, 60, 15, [-5.0, -2.0, -1.5, -1.0]),
      (7745, 90, 20, 15, [2.0, 5.0, 2.0, 4.0]),
      (9420, 25, 5, 8, [0.0, 0.0, 3.8, 0.0])
  ),
  e AS (
    SELECT w.i,
           SUM(incidents.amp[w.s] * CASE
             WHEN w.m - incidents.t0 < incidents.dur
               THEN LEAST((w.m - incidents.t0) / incidents.up::DOUBLE, 1.0)
             ELSE EXP(-(w.m - incidents.t0 - incidents.dur)::DOUBLE / incidents.down)
           END) AS effect
    FROM w JOIN incidents
      ON w.m >= incidents.t0
     AND w.m < incidents.t0 + incidents.dur + 5 * incidents.down
    GROUP BY w.i
  )
  SELECT TIMESTAMP '2025-03-03 00:00' + to_minutes(w.m) AS ts,
         'S' || w.s AS sensor,
         ROUND(p.base + w.wave + COALESCE(e.effect, 0)
               + (CAST(hash(w.i) % 31 AS BIGINT) - 15) / 100.0, 1)::DECIMAL(5,1) AS temp_c
  FROM w JOIN p ON true LEFT JOIN e ON e.i = w.i
  ORDER BY w.i
) TO 'readings.parquet' (FORMAT parquet);
