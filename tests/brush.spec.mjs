// Spec 0008 §2, §4 and acceptance 1–4 (brush selection): pages built with the real CLI and opened over file://, brushed with
// real mouse drags. Expected figures are worked on paper in fixtures/hand/README.md ("Brush") and examples/weather/README.md
// ("Temperature band", "Brush"): February is 790.00 over 4 orders, 10–20 °C has 171 observations.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { countHashWrites, hashWrites, pageHash } from "./hash-writes.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));


let tmp;
const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid", "report", "explorer"];
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brush-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.copyFileSync(`${root}fixtures/hand/brush.yaml`, path.join(tmp, "hand.yaml"));
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/weather/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  const weather = fs.readFileSync(`${root}examples/weather/dashboard.yaml`, "utf8");
  fs.writeFileSync(path.join(tmp, "weather.yaml"), weather);
  // Acceptance 3: the same scatter with a second range and a two-target brush.
  const both = weather.replace("  temperature: {col: temp_c}\n", "  temperature: {col: temp_c}\n  precipitation: {col: precip_mm}\n").replace("brush: temperature\n", "brush: [temperature, precipitation]\n");
  if (!both.includes("precipitation: {col: precip_mm}") || !both.includes("brush: [temperature, precipitation]")) throw new Error("the weather example no longer has the range or the brush this test rewrites");
  fs.writeFileSync(path.join(tmp, "weather-2d.yaml"), both);
  // Spec 0013 task 4: the selection example's rectangles (its observations are the weather ones).
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/selection/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  fs.copyFileSync(`${root}examples/selection/dashboard.yaml`, path.join(tmp, "selection.yaml"));
  // The map alone restricted to revenue >= 20: Baden-Württemberg (10) stays in the state dimension but has no row on the map.
  // A real state option spelled "undefined" (5) is also unplotted: a region without a bound row must not select it.
  execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT * FROM read_parquet('states.parquet') UNION ALL SELECT 'undefined', 5) TO 'states-undefined.parquet'"], { cwd: tmp });
  const subset = fs.readFileSync(`${root}examples/selection/dashboard.yaml`, "utf8").replace('FROM states WHERE {{filters:states}} ORDER BY 1"', 'FROM states WHERE {{filters:states}} AND revenue >= 20 ORDER BY 1"').replace("read_parquet('states.parquet')", "read_parquet('states-undefined.parquet')");
  if (!subset.includes("AND revenue >= 20")) throw new Error("the selection example's map query changed");
  fs.writeFileSync(path.join(tmp, "selection-subset.yaml"), subset);
  // Lasso keys beyond the plotted numbers: two BIGINTs a double cannot tell apart on a free scatter whose `series` is one object, and DATE keys beside a NULL x.
  execFileSync("duckdb", ["-no-agent", "-c", `COPY (SELECT * FROM (VALUES (1, 1, 9007199254740992::BIGINT), (2, 2, 9007199254740993::BIGINT)) t(x, y, id)) TO 'big.parquet';
COPY (SELECT * FROM (VALUES (0::DOUBLE, 1::DOUBLE, DATE '2025-01-04'), (1, 1, DATE '2025-01-01'), (2, 2, DATE '2025-01-02'), (NULL, 3, DATE '2025-01-03')) t(x, y, day)) TO 'days.parquet'`], { cwd: tmp });
  fs.writeFileSync(path.join(tmp, "lasso-keys.yaml"), `title: Keys
name: keys
sources:
  big: {read: "read_parquet('big.parquet')"}
  days: {read: "read_parquet('days.parquet')"}
dims:
  id: {col: id}
  day: {col: day}
tiles:
  - { type: kpi, title: Big, sql: "SELECT COUNT(*) AS value FROM big WHERE {{filters:big}}" }
  - type: echarts
    title: Big ids
    select: {key: id}
    sql: "SELECT x, y, id FROM big WHERE {{filters:big}} ORDER BY 1"
    option: {yAxis: {max: 4}, series: {type: scatter}}
    bind: {x: x, y: y}
  - type: echarts
    preset: scatter
    title: Days
    lasso: day
    option: {xAxis: {min: -1}, yAxis: {max: 4}}
    sql: "SELECT x, y, day FROM days WHERE {{filters:days}} ORDER BY 1"
`);
  // Lasso after a local zoom (the preset's current data index), and a free scatter whose author column is named `__key`.
  execFileSync("duckdb", ["-no-agent", "-c", `COPY (SELECT * FROM (VALUES (1, 1, 'A'), (2, 2, 'B'), (3, 3, 'C'), (4, 4, 'D'), (5, 5, 'E')) t(x, y, id)) TO 'five.parquet'`], { cwd: tmp });
  fs.writeFileSync(path.join(tmp, "lasso-zoom.yaml"), `title: Zoom
name: zoomkeys
sources:
  five: {read: "read_parquet('five.parquet')"}
ranges:
  amount: {col: x}
dims:
  id: {col: id}
tiles:
  - { type: kpi, title: Five, sql: "SELECT COUNT(*) AS value FROM five WHERE {{filters:five}}" }
  - type: echarts
    preset: scatter
    title: Preset
    lasso: id
    sql: "SELECT x, y, id FROM five WHERE {{filters:five}} ORDER BY 1"
  - type: echarts
    title: Axis kept
    select: {x: amount, key: id}
    sql: "SELECT x AS __key, y, id FROM five WHERE {{filters:five}} AND x <= 3 ORDER BY 1"
    option: {series: {type: scatter}}
    bind: {x: __key, y: y}
`);
  // Rectangle on the other physical roles: a bar with both targets, a transposed free chart, a numeric dimension on y.
  const sel = fs.readFileSync(`${root}examples/selection/dashboard.yaml`, "utf8");
  fs.writeFileSync(path.join(tmp, "roles.yaml"), sel.replace("dims:\n", "dims:\n  rain: {col: precip_mm}\n").split("tiles:\n")[0] + `tiles:
  - { type: kpi, title: Readings, sql: "SELECT COUNT(*) AS value FROM observations WHERE {{filters:observations}}" }
  - type: echarts
    preset: bar
    title: Max rain bar
    select: {x: station, y: precipitation}
    sql: "SELECT station AS x, MAX(precip_mm) AS y FROM observations WHERE {{filters:observations}} GROUP BY 1 ORDER BY 1"
  - type: echarts
    preset: line
    title: Max rain line
    select: {x: station, y: precipitation}
    sql: "SELECT station AS x, MAX(precip_mm) AS y FROM observations WHERE {{filters:observations}} GROUP BY 1 ORDER BY 1"
  - type: echarts
    title: Transposed
    select: {x: precipitation, y: station}
    sql: "SELECT DISTINCT station, precip_mm AS precip FROM observations WHERE {{filters:observations}} ORDER BY 1, 2"
    option: {yAxis: {type: category}, series: [{type: scatter}]}
    bind: {x: precip, y: station}
  - type: echarts
    title: Rain dimension on y
    select: {x: station, y: rain}
    sql: "SELECT DISTINCT station, precip_mm AS precip FROM observations WHERE {{filters:observations}} ORDER BY 1, 2"
    option: {series: [{type: scatter}]}
    bind: {x: station, y: precip}
`);
  // Two counters a double cannot tell apart; the line's SQL returns the upper one only.
  fs.writeFileSync(path.join(tmp, "counters.yaml"), `title: Counters
name: counters
sources:
  t:
    read: "(VALUES (9007199254740992::BIGINT, 7), (9007199254740993::BIGINT, 11)) v(counter, reading)"
ranges:
  counter: {col: counter}
tiles:
  - { type: kpi, title: Reading, sql: "SELECT SUM(reading) AS value FROM t WHERE {{filters:t}}" }
  - { type: echarts, preset: line, title: Upper counter, brush: counter, sql: "SELECT counter AS x, reading AS y FROM t WHERE {{filters:t}} AND counter > 9007199254740992" }
`);
  fs.writeFileSync(path.join(tmp, "long-counter.yaml"), fs.readFileSync(path.join(tmp, "counters.yaml"), "utf8").replaceAll("counter", "temperature_measurement_id"));
  fs.writeFileSync(path.join(tmp, "float-brush.yaml"), `title: Float brush
name: float-brush
sources:
  t: { read: "(SELECT 1000000000000000128::DOUBLE AS tick)" }
ranges:
  tick: {col: tick}
tiles:
  - { type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}" }
  - { type: echarts, preset: line, title: Tick, brush: tick, sql: "SELECT tick AS x, 10 AS y FROM t WHERE {{filters:t}}" }
`);
  fs.writeFileSync(path.join(tmp, "editable-days.yaml"), `title: Editable days
name: editable-days
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: echarts, preset: line, title: Daily sales, brush: date, sql: "SELECT day AS x, amount AS y FROM sales WHERE {{filters:sales}} ORDER BY 1"}
`);
  fs.writeFileSync(path.join(tmp, "editable-days-tabs.yaml"), `title: Editable tabs
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
date: {col: day, default: all}
layout: tabs
sections:
  - title: Overview
    tiles:
      - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
      - {type: echarts, preset: line, title: Daily sales, brush: date, sql: "SELECT day AS x, amount AS y FROM sales WHERE {{filters:sales}} ORDER BY 1"}
  - title: Detail
    tiles:
      - {type: kpi, title: Detail sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
`);
  fs.writeFileSync(path.join(tmp, "editable-days-desc.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("ORDER BY 1\"", "ORDER BY 1 DESC\""));
  fs.writeFileSync(path.join(tmp, "editable-days-30.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)"));
  fs.writeFileSync(path.join(tmp, "editable-days-body-tip.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("preset: line, title: Daily sales, brush: date, sql:", "title: Daily sales, select: {x: date}, option: {tooltip: {className: custom-tip, appendToBody: true}, xAxis: {type: category}, series: {type: line}}, bind: {x: x, y: y}, sql:"));
  fs.writeFileSync(path.join(tmp, "editable-days-free.yaml"), fs.readFileSync(path.join(tmp, "editable-days-body-tip.yaml"), "utf8").replace("appendToBody: true", "appendToBody: false"));
  for (const [name, option] of [["rich", "tooltip: {trigger: axis, renderMode: richText, alwaysShowContent: true}"], ["legend", "legend: {top: '45%', left: center}"], ["inside", "dataZoom: [{type: inside, start: 10, end: 80}]"]]) fs.writeFileSync(path.join(tmp, `editable-days-${name}.yaml`), fs.readFileSync(path.join(tmp, "editable-days-body-tip.yaml"), "utf8").replace("tooltip: {className: custom-tip, appendToBody: true}", option).replace("series: {type: line}", "series: {type: line, name: Revenue}"));
  for (const design of DESIGNS) fs.writeFileSync(path.join(tmp, `editable-days-${design}.yaml`), `design: ${design}\n${fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8")}`);
  fs.writeFileSync(path.join(tmp, "editable-days-mixed.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 6)").replace("ORDER BY 1\"", "ORDER BY CASE amount WHEN 3 THEN 4 WHEN 4 THEN 3 ELSE amount END\""));
  fs.writeFileSync(path.join(tmp, "mixed-numbers.yaml"), `title: Mixed numbers
sources:
  numbers: {read: "(SELECT i AS tick, i AS amount FROM generate_series(1, 6) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM numbers WHERE {{filters:numbers}}"}
  - {type: echarts, preset: line, title: Numbers, brush: tick, sql: "SELECT tick AS x, amount AS y FROM numbers WHERE {{filters:numbers}} ORDER BY CASE amount WHEN 3 THEN 4 WHEN 4 THEN 3 ELSE amount END"}
`);
  for (const [name, values] of [["mixed", "(1,70,1),(2,60,2),(4,50,3),(NULL,40,4),(3,30,5),(5,20,6),(6,10,7)"], ["ascending", "(1,50,1),(2,40,2),(NULL,30,3),(3,20,4),(4,10,5)"]]) fs.writeFileSync(path.join(tmp, `null-numbers-${name}.yaml`), `title: Numeric categories with a missing value
sources:
  numbers: {read: "(VALUES ${values}) t(tick, amount, ord)"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM numbers WHERE {{filters:numbers}}"}
  - {type: echarts, preset: line, title: Numbers, brush: tick, sql: "SELECT tick AS x, amount AS y FROM numbers WHERE {{filters:numbers}} ORDER BY ord"}
`);
  fs.writeFileSync(path.join(tmp, "null-dates.yaml"), `title: Dates with a missing value
sources:
  dates: {read: "(VALUES (DATE '2025-01-01',50,1),(DATE '2025-01-02',40,2),(NULL,30,3),(DATE '2025-01-03',20,4),(DATE '2025-01-04',10,5)) t(day, amount, ord)"}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM dates WHERE {{filters:dates}}"}
  - {type: echarts, preset: line, title: Dates, brush: date, sql: "SELECT day AS x, amount AS y FROM dates WHERE {{filters:dates}} ORDER BY ord"}
`);
  fs.writeFileSync(path.join(tmp, "editable-scatter.yaml"), `title: Editable scatter
name: editable-scatter
sources:
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - {type: echarts, preset: scatter, title: Points, brush: [x, y], sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY 1"}
`);
  fs.writeFileSync(path.join(tmp, "editable-scatter-report.yaml"), `design: report\n${fs.readFileSync(path.join(tmp, "editable-scatter.yaml"), "utf8")}`);
  fs.writeFileSync(path.join(tmp, "small-rectangle.yaml"), `title: Small rectangle
sources:
  points: {read: "(SELECT i AS x, i AS y FROM generate_series(0, 100) t(i))"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM points WHERE {{filters:points}}"}
  - type: echarts
    preset: scatter
    title: Points
    brush: [x, y]
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    option: {xAxis: {min: 0, max: 100}, yAxis: {min: 0, max: 100}}
`);
  fs.writeFileSync(path.join(tmp, "descending-numbers.yaml"), `title: Descending numbers
sources:
  numbers: {read: "(SELECT i AS tick, i AS amount FROM generate_series(1, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM numbers WHERE {{filters:numbers}}"}
  - {type: echarts, preset: line, title: Numbers, brush: tick, sql: "SELECT tick AS x, amount AS y FROM numbers WHERE {{filters:numbers}} ORDER BY tick DESC"}
`);
  for (const limit of [50, 100, 1000]) fs.writeFileSync(path.join(tmp, `ticks-${limit}.yaml`), `title: Precise ticks
sources:
  ticks: {read: "(SELECT 1000000000000000::BIGINT + i AS tick, i AS value FROM generate_series(0, ${limit}) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: echarts
    preset: scatter
    title: Ticks
    brush: tick
    sql: "SELECT tick AS x, value AS y FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    option: {xAxis: {min: 1000000000000000, max: ${1000000000000000 + limit}}}
`);
  for (const [name, expression, min, max] of [["small", "i * 1e-16", "0", "1e-15"], ["large", "1000000000000 + i * 0.001", "1000000000000", "1000000000000.01"], ["tiny", "i * 1e-102", "0", "1e-101"]]) fs.writeFileSync(path.join(tmp, `step-${name}.yaml`), `title: Step ticks
sources:
  ticks: {read: "(SELECT ${expression} AS tick, i AS value FROM generate_series(0, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - {type: echarts, preset: scatter, title: Ticks, brush: tick, sql: "SELECT tick AS x, value AS y FROM ticks WHERE {{filters:ticks}} ORDER BY tick", option: {xAxis: {min: ${min}, max: ${max}}}}
`);
  fs.writeFileSync(path.join(tmp, "decimal-ticks.yaml"), `title: Decimal ticks
sources:
  ticks: {read: "(SELECT i / 10.0 AS tick, i AS value FROM generate_series(0, 10) t(i) UNION ALL SELECT 1.2345678901234567, 12)"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - {type: echarts, preset: scatter, title: Ticks, brush: tick, sql: "SELECT tick AS x, value AS y FROM ticks WHERE {{filters:ticks}} ORDER BY tick", option: {xAxis: {min: 0, max: 1}}}
`);
  fs.writeFileSync(path.join(tmp, "integer-ticks.yaml"), fs.readFileSync(path.join(tmp, "decimal-ticks.yaml"), "utf8").replace("i / 10.0 AS tick", "i AS tick").replace(" UNION ALL SELECT 1.2345678901234567, 12", "").replace("max: 1}", "max: 10}"));
  fs.writeFileSync(path.join(tmp, "editable-bars.yaml"), `title: Editable bars
name: editable-bars
sources:
  points: {read: "(VALUES (1, 1, 'A', 1), (2, 2, 'B', 10), (3, 3, 'C', 100), (4, 4, 'D', 1000)) t(x, y, name, id)"}
dims:
  name: {col: name}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - {type: echarts, preset: bar, title: Bars, select: name, sql: "SELECT name AS x, y FROM points WHERE {{filters:points}} ORDER BY 1"}
`);
  for (const design of DESIGNS) fs.writeFileSync(path.join(tmp, `editable-bars-${design}.yaml`), `design: ${design}\n${fs.readFileSync(path.join(tmp, "editable-bars.yaml"), "utf8")}`);
  fs.writeFileSync(path.join(tmp, "overlap-edit.yaml"), `title: Overlapping refreshes
sources:
  sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('D', 'DE', 4)) t(name, region, amount)"}
dims:
  name: {col: name}
  region: {col: region}
params:
  delta: {type: number, default: 0, min: 0, max: 1, step: 1}
tiles:
  - {type: echarts, preset: bar, title: ECharts bars, select: name, sql: "SELECT name AS x, amount AS y FROM sales WHERE {{filters:sales}} /* form_echarts */ ORDER BY name"}
  - type: vega
    title: Vega bars
    select: {x: name}
    sql: "SELECT name, amount FROM sales WHERE {{filters:sales}} /* form_vega */ ORDER BY name"
    spec:
      mark: bar
      encoding:
        x: {field: name, type: nominal}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Slow total, sql: "SELECT SUM(amount) + {{param:delta}} AS value FROM sales WHERE {{filters:sales}} /* form_slow */"}
`);
  fs.writeFileSync(path.join(tmp, "editable-animated.yaml"), `title: Animated selection
sources:
  sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('A', 'DE', 9), ('C', 'DE', 1)) t(name, region, amount)"}
dims:
  name: {col: name}
  region: {col: region}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: echarts, preset: bar, title: Bars, select: name, sql: "SELECT name AS x, amount AS y FROM sales WHERE {{filters:sales}} ORDER BY name", option: {animationDurationUpdate: 1800}}
`);
  fs.writeFileSync(path.join(tmp, "editable-bars-vega.yaml"), `title: Editable Vega bars
sources:
  points: {read: "(VALUES ('A', 1), ('B', 10), ('C', 100), ('D', 1000)) t(name, id)"}
dims:
  name: {col: name}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Bars
    select: {x: name}
    sql: "SELECT name, id FROM points WHERE {{filters:points}} ORDER BY name"
    spec:
      mark: bar
      encoding:
        x: {field: name, type: nominal}
        y: {field: id, type: quantitative}
`);
  for (const engine of ["echarts", "vega"]) {
    const source = engine === "echarts" ? "editable-bars" : "editable-bars-vega";
    fs.writeFileSync(path.join(tmp, `long-category-${engine}.yaml`), fs.readFileSync(path.join(tmp, `${source}.yaml`), "utf8").replace("'C'", "'Central European Distribution Centre'"));
  }
  fs.writeFileSync(path.join(tmp, "editable-regions.yaml"), `title: Editable regions
sources:
  sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('D', 'DE', 4)) t(name, region, amount)"}
dims:
  name: {col: name}
  region: {col: region}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: echarts, preset: bar, title: Bars, select: name, sql: "SELECT name AS x, amount AS y FROM sales WHERE {{filters:sales}} ORDER BY name"}
`);
  fs.writeFileSync(path.join(tmp, "sample-regions.csv"), "name,region,amount\nA,NL,1\nB,NL,2\nC,NL,3\nD,DE,4\n");
  fs.writeFileSync(path.join(tmp, "replacement-regions.csv"), "name,region,amount\nA,NL,1\nB,NL,2\nC,NL,3\nE,DE,4\n");
  for (const engine of ["echarts", "vega"]) fs.writeFileSync(path.join(tmp, `replace-regions-${engine}.yaml`), `title: Replace regions
sources:
  sales:
    open: {sample: sample-regions.csv, label: Sales}
    read: (SELECT * FROM read_csv({{file}}))
dims:
  name: {col: name}
  region: {col: region}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
${engine === "echarts" ? `  - {type: echarts, preset: bar, title: Bars, select: name, sql: "SELECT name AS x, amount AS y FROM sales WHERE {{filters:sales}} ORDER BY name"}` : `  - type: vega
    title: Bars
    select: {x: name}
    sql: "SELECT name, amount FROM sales WHERE {{filters:sales}} ORDER BY name"
    spec:
      mark: bar
      encoding:
        x: {field: name, type: nominal}
        y: {field: amount, type: quantitative}`}
`);
  for (const engine of ["echarts", "vega"]) fs.writeFileSync(path.join(tmp, `pending-row-${engine}.yaml`), fs.readFileSync(path.join(tmp, `replace-regions-${engine}.yaml`), "utf8") + `  - {type: table, title: Rows, click: region, sql: "SELECT name, region, '[1, 2]' AS doc FROM sales ORDER BY name"}\n`);
  // Calendar brush: orders on Feb 10 and 25 only, so Feb 11-13 are empty cells.
  fs.writeFileSync(path.join(tmp, "cal.yaml"), `title: Calendar brush
name: cal
sources:
  o:
    read: "(VALUES (DATE '2025-02-10', 5), (DATE '2025-02-25', 7)) v(order_date, amount)"
date: {col: order_date, default: all}
tiles:
  - { type: kpi, title: Orders, sql: "SELECT COUNT(*) AS value FROM o WHERE {{filters:o}}" }
  - { type: echarts, preset: calendar, title: Orders by day, select: {x: date}, sql: "SELECT order_date AS x, SUM(amount) AS y FROM o WHERE {{filters:o}} GROUP BY 1 ORDER BY 1" }
`);
  // The hand data in German: a line with one series per region and a scatter over days.
  // Review of #459: the same days in German on both engines, for the form's refusal at 320 px and doubled text.
  fs.writeFileSync(path.join(tmp, "editable-days-de.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("name: editable-days\n", "name: editable-days-de\nlocale: de-DE\n") + `  - type: vega
    title: Vega days
    select: {x: date}
    sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
`);
  fs.writeFileSync(path.join(tmp, "hand-de.yaml"), `title: Hand brush, German
name: hand-de
locale: de-DE
sources:
  sales:
    read: "read_parquet('sales.parquet')"
ranges:
  amount: {col: revenue}
date: {col: order_date, default: all}
tiles:
  - { type: kpi, title: Orders, sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}" }
  - { type: echarts, preset: line, title: Revenue by day and region, brush: date, sql: "SELECT order_date AS x, region AS series, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1, 2 ORDER BY 1, 2" }
  - { type: echarts, preset: scatter, title: Orders by day and amount, brush: [date, amount], sql: "SELECT order_date AS x, revenue AS y FROM sales WHERE {{filters:sales}} ORDER BY 1, 2" }
`);
  // Spec 0022 §4 example 5: three named series and a preset-generated continuous colour scale beside an author's own scale.
  fs.writeFileSync(path.join(tmp, "inspection.yaml"), `title: Inspection
name: inspection
sources:
  t: {read: "(VALUES (1,'A',1),(2,'A',2),(3,'A',3),(1,'B',4),(2,'B',5),(3,'B',6),(1,'C',7),(2,'C',8),(3,'C',9)) v(x, series, v)"}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t"}
  - {type: echarts, preset: line, title: Series, sql: "SELECT x, series, v AS y FROM t ORDER BY series, x"}
  - {type: echarts, preset: heatmap, title: Colour, sql: "SELECT x, series AS y, v AS value FROM t ORDER BY series, x"}
  - type: echarts
    title: Authored colour
    sql: "SELECT x, v AS y FROM t ORDER BY series, x"
    bind: {x: x, y: y}
    option: {visualMap: {min: 1, max: 9, dimension: 1, calculable: true, inRange: {color: ['#ff0000', '#0000ff']}}, series: [{type: scatter}]}
`);
  fs.writeFileSync(path.join(tmp, "bound-inspection.yaml"), `title: Bound inspection
sources:
  t: {read: "(VALUES (1,'A',1),(2,'A',2),(3,'A',3),(1,'B',4),(2,'B',5),(3,'B',6),(1,'C',7),(2,'C',8),(3,'C',9)) v(x, series, v)"}
dims:
  series: {col: series}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - type: echarts
    title: Bound legend
    select: {color: series}
    sql: "SELECT x, series, v AS y FROM t WHERE {{filters:t}} ORDER BY series, x"
    bind: {x: x, y: y, color: series}
    option: {legend: {formatter: 'Team {name}', icon: circle}, series: [{type: line}]}
  - type: echarts
    title: Split legend
    select: {color: series}
    sql: "SELECT x, series, v AS y FROM t WHERE {{filters:t}} ORDER BY series, x"
    bind: {x: x, y: y, color: series}
    option: {legend: [{left: 20, data: [A, B], formatter: 'Team {name}', icon: circle}, {right: 20, data: [C], formatter: 'Team {name}', icon: circle}], series: [{type: line}]}
`);
  fs.writeFileSync(path.join(tmp, "legend-modes.yaml"), `title: Legend modes
sources:
  t: {read: "(VALUES (1,'A',1),(2,'A',2),(3,'A',3),(1,'B',4),(2,'B',5),(3,'B',6),(1,'C',7),(2,'C',8),(3,'C',9)) v(x, series, v)"}
tiles:
  - {type: echarts, preset: line, title: Single mode, sql: "SELECT x, series, v AS y FROM t ORDER BY series, x", option: {legend: {selectedMode: single, selected: {A: true, B: false, C: false}}}}
  - {type: echarts, preset: line, title: Disabled mode, sql: "SELECT x, series, v AS y FROM t ORDER BY series, x", option: {legend: {selectedMode: false}}}
`);
  const inspection = fs.readFileSync(path.join(tmp, "inspection.yaml"), "utf8");
  fs.writeFileSync(path.join(tmp, "inspection.yaml"), inspection.replace("tiles:\n", "dims:\n  tier: {col: series}\ntiles:\n").replace("  - {type: echarts, preset: heatmap, title: Colour,", "  - {type: echarts, preset: heatmap, title: Nonzoomable, select: {x: tier}, zoom: false, sql: \"SELECT series AS x, x AS y, v AS value FROM t ORDER BY series, x\"}\n  - {type: echarts, preset: heatmap, title: Colour,"));
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config, offline = false) {
  const out = path.join(tmp, `${config}${offline ? "-offline" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, ...(offline ? ["--offline"] : []), "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
async function open(page, config, hash = "", offline = false) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: "reduce" }); // no draw-in animation: a point is where the chart reports it
  await page.goto(built(config, offline) + hash);
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
// The focus indicator as the page paints it (WCAG 2.4.7, 1.4.11): the pixels on and around a focused control's edge, against the
// same pixels once focus has moved to `elsewhere`. Its inside is left out: a date field's own segment highlight is no indicator.
// -> the contrast between the two states that a ring one pixel wide around the control reaches, 1 where fewer pixels changed
async function focusRingContrast(page, control, elsewhere) {
  await expect(control).toBeFocused();
  const box = await control.boundingBox();
  const clip = { x: Math.floor(box.x) - 6, y: Math.floor(box.y) - 6, width: Math.ceil(box.width) + 12, height: Math.ceil(box.height) + 12 };
  const shot = async () => (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  const focused = await shot();
  await elsewhere.focus();
  const unfocused = await shot();
  return page.evaluate(async ([focused, unfocused, inside, ring]) => {
    const pixels = async png => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: "image/png" }));
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const [a, b] = [await pixels(focused), await pixels(unfocused)];
    const luminance = (data, i) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, c) => sum + weight * (v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))(data[i + c] / 255), 0);
    const ratios = [];
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      if (x >= inside.x && x < inside.x + inside.width && y >= inside.y && y < inside.y + inside.height) continue;
      const [one, other] = [luminance(a.data, (y * a.width + x) * 4), luminance(b.data, (y * a.width + x) * 4)];
      ratios.push((Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05));
    }
    return Math.round((ratios.sort((p, q) => q - p)[ring - 1] ?? 1) * 100) / 100;
  }, [focused, unfocused, { x: box.x - clip.x + 3, y: box.y - clip.y + 3, width: box.width - 6, height: box.height - 6 }, Math.ceil(2 * (box.width + box.height))]);
}
// Compare the painted upper field edge with the immediately adjacent surface while the field is unfocused.
async function fieldBoundaryContrast(page, control) {
  const box = await control.boundingBox();
  const clip = { x: Math.floor(box.x) - 4, y: Math.floor(box.y) - 4, width: Math.ceil(box.width) + 8, height: 12 };
  const png = (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  return page.evaluate(async ({ png, top, left, width }) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: "image/png" }));
    const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const lum = (x, y) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, c) => sum + weight * (v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)(pixels[(y * image.width + x) * 4 + c] / 255), 0);
    const ratios = [];
    for (let x = Math.ceil(left + width * 0.2); x < left + width * 0.8; x++) {
      const surface = lum(x, top - 2);
      ratios.push(Math.max(...Array.from({ length: 5 }, (_, y) => { const edge = lum(x, top + y); return (Math.max(surface, edge) + 0.05) / (Math.min(surface, edge) + 0.05); })));
    }
    return ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)];
  }, { png, top: Math.round(box.y - clip.y), left: box.x - clip.x, width: box.width });
}
const shows = (page, title, text) => expect(tile(page, title).getByText(text, { exact: true }), title).toBeVisible();
const chips = page => page.getByLabel("Active filters").locator(":scope > *");
const hash = page => decodeURIComponent(new URL(page.url()).hash);
const select = (page, title) => tile(page, title).getByRole("button", { name: "Select range" });
const clear = (page, title) => tile(page, title).getByRole("button", { name: "Clear selection" });

// The chart's pixel for a data point, in the viewport and inside its canvas, once the tile has been drawn.
async function chartPoint(page, title, point) {
  const chart = tile(page, title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await chart.scrollIntoViewIfNeeded(); // the mouse moves in viewport coordinates
  return chart.getByRole("img").evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
    return { x: box.x + x, y: box.y + y, inside: [x, y] };
  }, point);
}
// A real mouse drag between two data points, `pad` pixels wider at both ends; without `release` the button stays down.
async function drag(page, title, from, to, { pad = 0, padY = 0, release = true } = {}) {
  const a = await chartPoint(page, title, from);
  const b = await chartPoint(page, title, to);
  await page.mouse.move(a.x - pad, a.y - padY);
  await page.mouse.down();
  await page.mouse.move(b.x + pad, b.y + padY, { steps: 8 });
  if (release) await page.mouse.up();
}
// Whether the chart has painted anything at a data point: a symbol, a line or the marked span.
async function paintedAt(page, title, point) {
  const { inside } = await chartPoint(page, title, point);
  return tile(page, title).getByRole("img").evaluate(
    (node, [x, y]) =>
      [...node.querySelectorAll("canvas")].some(canvas => {
        const scale = canvas.width / canvas.getBoundingClientRect().width;
        return canvas.getContext("2d").getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3] > 0;
      }),
    inside,
  );
}
const marked = (page, title, point) => expect.poll(() => paintedAt(page, title, point), `${title} at ${point}`);

// Acceptance 1. Daily revenue has one point per calendar day; 137 is a height no gridline or point of the probed days has.
test("date brush: a drag across February sets the date range, marks the span and leaves the brushed line whole", async ({ page }) => {
  const errors = await open(page, "hand");
  const line = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-05");
  await expect(select(page, line)).toHaveAttribute("aria-pressed", "true");
  await expect(clear(page, line)).toBeDisabled();
  await marked(page, line, ["2025-02-20", 137]).toBe(false);

  // Nothing is applied before the button is released.
  await drag(page, line, ["2025-02-01", 137], ["2025-02-28", 137], { pad: 3, release: false });
  expect(hash(page)).toBe("");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-05");
  await page.mouse.up();

  await shows(page, "Revenue", "$790.00");
  await shows(page, "Orders", "4");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  // The brushed line is not filtered by its own target: 300 on 2025-01-05 and 230.50 on 2025-03-25 are still drawn.
  await marked(page, line, ["2025-01-05", 300]).toBe(true);
  await marked(page, line, ["2025-03-25", 230.5]).toBe(true);
  await marked(page, line, ["2025-02-20", 137]).toBe(true);
  await marked(page, line, ["2025-01-20", 137]).toBe(false);
  await marked(page, line, ["2025-03-10", 137]).toBe(false);
  // The other brushing charts follow the date range as every tile does: the scatter keeps its own targets only.
  await shows(page, "Orders", "4");

  await expect(clear(page, line)).toBeEnabled();
  await clear(page, line).click();
  await shows(page, "Revenue", "$2,260.50");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-05");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-03-25");
  expect(hash(page)).toBe("");
  await marked(page, line, ["2025-02-20", 137]).toBe(false);
  await expect(clear(page, line)).toBeDisabled();
  expect(errors).toEqual([]);
});

test("date brush: the marked span follows the date inputs, a link and Reset; a second drag replaces the first", async ({ page }) => {
  const errors = await open(page, "hand", "#date=2025-02-01..2025-02-28");
  const line = "Daily revenue";
  await shows(page, "Revenue", "$790.00");
  await marked(page, line, ["2025-02-20", 137]).toBe(true);
  await marked(page, line, ["2025-03-10", 137]).toBe(false);
  // The To input moves the span's end into March: 790.00 + 140 + 240 + 160 = 1,330.00 up to 2025-03-15.
  await page.getByLabel("To", { exact: true }).fill("2025-03-15");
  await shows(page, "Revenue", "$1,330.00");
  await marked(page, line, ["2025-03-10", 137]).toBe(true);
  await marked(page, line, ["2025-03-20", 137]).toBe(false);
  // Latest state wins: January is dragged right after March, without waiting for March's figures. January is 700.00.
  await drag(page, line, ["2025-03-01", 137], ["2025-03-31", 137], { pad: 3 });
  await drag(page, line, ["2025-01-01", 137], ["2025-01-31", 137], { pad: 3 });
  await shows(page, "Revenue", "$700.00");
  expect(hash(page)).toBe("#date=2025-01-01..2025-01-31");
  await marked(page, line, ["2025-01-20", 137]).toBe(true);
  await marked(page, line, ["2025-03-10", 137]).toBe(false);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Revenue", "$2,260.50");
  await marked(page, line, ["2025-01-20", 137]).toBe(false);
  await expect(clear(page, line)).toBeDisabled();
  expect(errors).toEqual([]);
});

// §2: "a brush that ends with zero width is ignored", and one gesture is one pointer's.
test("drag gestures: out and back to the start changes nothing; only the pointer that started a drag ends it", async ({ page }) => {
  const errors = await open(page, "hand", "#date=2025-02-01..2025-02-28");
  const line = "Daily revenue";
  await shows(page, "Revenue", "$790.00");
  // From an empty place in March to January and back to the same pixel: no selection, and no click that clears February.
  const start = await chartPoint(page, line, ["2025-03-10", 137]);
  const far = await chartPoint(page, line, ["2025-01-10", 137]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(far.x, far.y, { steps: 8 });
  await page.mouse.move(start.x, start.y, { steps: 8 });
  await page.mouse.up();
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  await shows(page, "Revenue", "$790.00");
  await marked(page, line, ["2025-02-20", 137]).toBe(true);

  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Revenue", "$2,260.50");
  // The button is down on 2025-02-01 when a second pointer (another finger) moves and lifts over 2025-01-05: nothing is applied.
  const first = await chartPoint(page, line, ["2025-02-01", 137]);
  const last = await chartPoint(page, line, ["2025-02-28", 137]);
  const other = await chartPoint(page, line, ["2025-01-05", 137]);
  await page.mouse.move(first.x - 3, first.y);
  await page.mouse.down();
  await page.evaluate(([clientX, clientY]) => {
    for (const type of ["pointermove", "pointerup"]) dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: false, clientX, clientY, bubbles: true }));
  }, [other.x, other.y]);
  expect(hash(page)).toBe("");
  // The drag goes on and ends with the pointer that started it.
  await page.mouse.move(last.x + 3, last.y, { steps: 8 });
  await page.mouse.up();
  await shows(page, "Revenue", "$790.00");
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  expect(errors).toEqual([]);
});

test("vertical out-and-back mouse drag preserves February; a plain click clears it", async ({ page }) => {
  await open(page, "hand", "#date=2025-02-01..2025-02-28");
  await shows(page, "Revenue", "$790.00");
  const p = await chartPoint(page, "Daily revenue", ["2025-03-10", 137]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y + 40, { steps: 8 });
  await page.mouse.move(p.x, p.y, { steps: 8 });
  await page.mouse.up();
  await shows(page, "Revenue", "$790.00");
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  await page.mouse.click(p.x, p.y);
  await shows(page, "Revenue", "$2,260.50");
  expect(hash(page)).toBe("");
});

test.describe("touch brush", () => {
  test.use({ hasTouch: true });
test("one-finger out-and-back touch preserves February", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "CDP touch emulation is Chromium-only");
  await open(page, "hand", "#date=2025-02-01..2025-02-28");
  await shows(page, "Revenue", "$790.00");
  const p = await chartPoint(page, "Daily revenue", ["2025-03-10", 137]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: p.x - 40, y: p.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: p.x, y: p.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // Allow the browser's delayed compatibility click to be delivered.
  await page.waitForTimeout(600);
  await shows(page, "Revenue", "$790.00");
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
});
});

// §4: the toolbar's buttons by keyboard. Select range is the drag tool; switched off, a drag selects nothing.
test("toolbar: Select range and Clear selection are named buttons that work from the keyboard", async ({ page }) => {
  const errors = await open(page, "hand");
  const line = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  await select(page, line).focus();
  await page.keyboard.press("Enter");
  await expect(select(page, line)).toHaveAttribute("aria-pressed", "false");
  await drag(page, line, ["2025-02-01", 137], ["2025-02-28", 137], { pad: 3 });
  await marked(page, line, ["2025-02-20", 137]).toBe(false);
  expect(hash(page)).toBe("");
  await select(page, line).focus();
  await page.keyboard.press("Space");
  await expect(select(page, line)).toHaveAttribute("aria-pressed", "true");
  await drag(page, line, ["2025-02-01", 137], ["2025-02-28", 137], { pad: 3 });
  await shows(page, "Revenue", "$790.00");
  await expect(clear(page, line)).toBeEnabled();
  await select(page, line).focus();
  await page.keyboard.press("Tab");
  await expect(tile(page, line).getByRole("button", { name: "Zoom box" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(tile(page, line).getByRole("button", { name: "Reset zoom" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(clear(page, line)).toBeFocused();
  await page.keyboard.press("Enter");
  await shows(page, "Revenue", "$2,260.50");
  expect(hash(page)).toBe("");
  // The keyboard is not left on a button that has just been switched off.
  await expect(select(page, line)).toBeFocused();
  // A chart without `brush` has no brush buttons.
  await expect(tile(page, "Revenue").getByRole("button", { name: /^(Select range|Zoom box|Reset zoom|Clear selection)$/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Acceptance 4. Nine sales days; the drag covers 2025-01-15, 2025-01-25 and 2025-02-05: 150 + 250 + 340 = 740.00.
test("category brush: a drag across three days selects exactly those three as the dimension's set", async ({ page }) => {
  const errors = await open(page, "hand");
  const area = "Revenue by sales day";
  await shows(page, "Revenue", "$2,260.50");
  // Legacy `brush: day` never picks a point: a click leaves the KPI and the hash alone, also past the 500 ms zoom click deferral.
  const point = await chartPoint(page, area, ["2025-01-25", 250]);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(800);
  await shows(page, "Revenue", "$2,260.50");
  expect(hash(page)).toBe("");
  await drag(page, area, ["2025-01-15", 400], ["2025-02-05", 400], { pad: 5 });
  await expect(chips(page)).toHaveText(["day: 2025-01-15×", "day: 2025-01-25×", "day: 2025-02-05×"]);
  await shows(page, "Revenue", "$740.00");
  await shows(page, "Orders", "4");
  expect(hash(page)).toBe("#day=2025-01-15&day=2025-01-25&day=2025-02-05");
  // The brushed chart keeps the days outside the set (230.50 on 2025-03-25) and marks the three. 350 is a height without
  // a gridline, above the line on the probed days (250, 150 and 160).
  await marked(page, area, ["2025-03-25", 230.5]).toBe(true);
  await marked(page, area, ["2025-01-25", 350]).toBe(true);
  await marked(page, area, ["2025-03-15", 350]).toBe(false);
  // A chip removes one day: 250 + 340 = 590.00 over 3 orders.
  await page.getByRole("button", { name: "Remove day: 2025-01-15" }).click();
  await shows(page, "Revenue", "$590.00");
  await shows(page, "Orders", "3");
  await marked(page, area, ["2025-01-25", 350]).toBe(true);
  await marked(page, area, ["2025-01-15", 350]).toBe(false);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Revenue", "$2,260.50");
  await expect(chips(page)).toHaveCount(0);
  await marked(page, area, ["2025-01-25", 350]).toBe(false);
  await expect(clear(page, area)).toBeDisabled();
  expect(errors).toEqual([]);
});

// A scatter with `brush: [date, amount]`: 2025-01-10 to 2025-02-10 and 110 to 230 leave 150 + 120 + 220 = 490.00.
test("two-target brush with a date x: a rectangle sets the date range and the range filter", async ({ page }) => {
  const errors = await open(page, "hand");
  const scatter = "Orders by day and amount";
  const noon = day => Date.parse(`${day}T12:00:00Z`);
  await shows(page, "Revenue", "$2,260.50");
  await drag(page, scatter, [noon("2025-01-10"), 110], [noon("2025-02-10"), 230]);
  await shows(page, "Revenue", "$490.00");
  await shows(page, "Orders", "3");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-10");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-10");
  // A date range other than the default has its chip, after the range's (spec 0008 §5).
  await expect(chips(page)).toHaveText(["amount: 110 – 230×", "date: 2025-01-10 – 2025-02-10×"]);
  expect(hash(page)).toBe("#amount=110..230&date=2025-01-10..2025-02-10");
  // The scatter keeps the orders outside the rectangle: 230.50 on 2025-03-25.
  await marked(page, scatter, [Date.parse("2025-03-25"), 230.5]).toBe(true);
  await marked(page, "Daily revenue", ["2025-01-20", 137]).toBe(true);
  // The date chip's × restores the default dates and leaves the amount: 200 + 150 + 120 + 220 + 180 + 140 + 160 = 1,170.00
  // over 7 orders lie in 110 to 230 (100 is below; 250, 270, 240 and 230.50 are above).
  await page.getByRole("button", { name: "Remove date: 2025-01-10 – 2025-02-10" }).click();
  await shows(page, "Revenue", "$1,170.00");
  await shows(page, "Orders", "7");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-05");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-03-25");
  await expect(chips(page)).toHaveText(["amount: 110 – 230×"]);
  expect(hash(page)).toBe("#amount=110..230");
  await marked(page, "Daily revenue", ["2025-01-20", 137]).toBe(false);
  // Clear selection clears both targets.
  await clear(page, scatter).click();
  await shows(page, "Revenue", "$2,260.50");
  await expect(chips(page)).toHaveCount(0);
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});

// Acceptance 2. The scatter has one point per (temperature, precipitation) pair; 4.6 mm is a height without points or gridlines.
test("range brush on scatter: a drag from 10 to 20 °C sets the band, its chip and a link that reopens with it", async ({ page }) => {
  const errors = await open(page, "weather");
  const scatter = "Precipitation against temperature";
  await shows(page, "Observations", "270");
  await marked(page, scatter, [18.4, 4.6]).toBe(false);
  await marked(page, scatter, [21.6, 4.6]).toBe(false);

  // A press and release in one place is no selection.
  const spot = await chartPoint(page, scatter, [18.4, 4.6]);
  await page.mouse.click(spot.x, spot.y);
  // During the drag nothing is applied.
  await drag(page, scatter, [10, 4.6], [20, 4.6], { release: false });
  expect(hash(page)).toBe("");
  await page.mouse.up();

  await shows(page, "Observations", "171");
  await shows(page, "Average °C", "15");
  await shows(page, "Precipitation, sum of station totals mm", "102");
  await expect(chips(page)).toHaveText(["temperature: 10 – 20×"]);
  expect(hash(page)).toBe("#temperature=10..20");
  await expect(page.getByRole("spinbutton", { name: "temperature minimum" })).toHaveValue("10");
  await expect(page.getByRole("spinbutton", { name: "temperature maximum" })).toHaveValue("20");
  // The scatter is not filtered by its own range: Peak's 8 mm at 3 °C and Valley's 2 mm at 23 °C are still drawn.
  await marked(page, scatter, [3, 8]).toBe(true);
  await marked(page, scatter, [23, 2]).toBe(true);
  await marked(page, scatter, [18.4, 4.6]).toBe(true);
  await marked(page, scatter, [21.6, 4.6]).toBe(false);

  // The link reopens with the same band, marked.
  await page.goto("about:blank");
  await page.goto(`${built("weather")}#temperature=10..20`);
  await shows(page, "Observations", "171");
  await marked(page, scatter, [18.4, 4.6]).toBe(true);
  await marked(page, scatter, [21.6, 4.6]).toBe(false);

  // An open maximum is marked to the right edge of the plot, and not below the minimum (≥ 10 °C has 198 observations).
  await page.goto("about:blank");
  await page.goto(`${built("weather")}#temperature=10..`);
  await shows(page, "Observations", "198");
  await marked(page, scatter, [21.6, 4.6]).toBe(true);
  await marked(page, scatter, [6.4, 4.6]).toBe(false);
  await page.goto("about:blank");
  await page.goto(`${built("weather")}#temperature=10..20`);
  await shows(page, "Observations", "171");

  // The maximum input moves the span's end: 10 – 15 no longer covers 18.4.
  await page.getByRole("spinbutton", { name: "temperature maximum" }).fill("15");
  await page.getByRole("spinbutton", { name: "temperature maximum" }).blur();
  await expect(chips(page)).toHaveText(["temperature: 10 – 15×"]);
  await marked(page, scatter, [12.4, 4.6]).toBe(true);
  await marked(page, scatter, [18.4, 4.6]).toBe(false);

  // A plain click on an empty place of the plot clears the selection.
  const empty = await chartPoint(page, scatter, [21.6, 4.6]);
  await page.mouse.click(empty.x, empty.y);
  await shows(page, "Observations", "270");
  await expect(chips(page)).toHaveCount(0);
  expect(hash(page)).toBe("");
  await marked(page, scatter, [12.4, 4.6]).toBe(false);

  // The chip's × clears a brushed band as well.
  await drag(page, scatter, [10, 4.6], [20, 4.6]);
  await shows(page, "Observations", "171");
  await page.getByRole("button", { name: "Remove temperature: 10 – 20" }).click();
  await shows(page, "Observations", "270");
  await marked(page, scatter, [18.4, 4.6]).toBe(false);
  await expect(clear(page, scatter)).toBeDisabled();
  expect(errors).toEqual([]);
});

// Acceptance 3. 10–20 °C and 1–5 mm hold Coast's 15 wet days (4 mm) and 9 of Valley's (2 mm): 24 observations, 78 mm.
test("2-D brush: a rectangle sets both ranges and each chip × clears one", async ({ page }) => {
  const errors = await open(page, "weather-2d");
  const scatter = "Precipitation against temperature";
  await shows(page, "Observations", "270");
  await drag(page, scatter, [10, 5], [20, 1]);
  await shows(page, "Observations", "24");
  await shows(page, "Precipitation, sum of station totals mm", "78");
  await expect(chips(page)).toHaveText(["temperature: 10 – 20×", "precipitation: 1 – 5×"]);
  expect(hash(page)).toBe("#temperature=10..20&precipitation=1..5");
  // Inside the rectangle and outside it, at heights and temperatures without a point.
  await marked(page, scatter, [18.4, 3]).toBe(true);
  await marked(page, scatter, [18.4, 6.6]).toBe(false);
  // Without the temperature band, 1–5 mm is every wet day of Coast and Valley: 30 observations, 90 mm.
  await page.getByRole("button", { name: "Remove temperature: 10 – 20" }).click();
  await shows(page, "Observations", "30");
  await shows(page, "Precipitation, sum of station totals mm", "90");
  await expect(chips(page)).toHaveText(["precipitation: 1 – 5×"]);
  // The remaining range is marked across the whole temperature axis.
  await marked(page, scatter, [21.6, 3]).toBe(true);
  await marked(page, scatter, [21.6, 6.6]).toBe(false);
  await page.getByRole("button", { name: "Remove precipitation: 1 – 5" }).click();
  await shows(page, "Observations", "270");
  await marked(page, scatter, [21.6, 3]).toBe(false);
  expect(errors).toEqual([]);
});

// Spec 0008 revision 3: 9007199254740992 (reading 7) and 9007199254740993 (reading 11) are the same double. The line has
// the upper counter only, as its one category (position 0); 7.3 is a height without a point.
test("category brush on a BIGINT range: the brushed counter keeps every digit and selects its own row", async ({ page }) => {
  const [low, high] = ["9007199254740992", "9007199254740993"];
  const line = "Upper counter";
  const errors = await open(page, "counters", `#counter=${low}..${low}`);
  await shows(page, "Reading", "7");
  // The lower counter is selected: the upper one, the line's only category, is not marked.
  await marked(page, line, [0, 7.3]).toBe(false);
  await drag(page, line, [0, 7.3], [0, 7.3], { pad: 40 });
  await shows(page, "Reading", "11");
  expect(hash(page)).toBe(`#counter=${high}..${high}`);
  await expect(chips(page)).toHaveText([`counter: ${high} – ${high}×`]);
  await marked(page, line, [0, 7.3]).toBe(true);
  expect(errors).toEqual([]);
});

// Spec 0008 r3: 10^18 + 2^7 is stored exactly by the DOUBLE; each gesture starts from a cleared page, so no earlier range masks it.
test("an exactly stored DOUBLE: link, brush and maximum input keep the exact value and its row", async ({ page }) => {
  const value = "1000000000000000128";
  const reset = async () => {
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Filters reset.");
    await expect(chips(page)).toHaveCount(0);
    expect(hash(page)).toBe("");
    await marked(page, "Tick", [0, 7.3]).toBe(false);
  };
  const errors = await open(page, "float-brush", `#tick=${value}..${value}`);
  // A link marks the value.
  await shows(page, "Rows", "1");
  await marked(page, "Tick", [0, 7.3]).toBe(true);
  await reset();
  // A brush selects it.
  await drag(page, "Tick", [0, 7.3], [0, 7.3], { pad: 40 });
  await expect.poll(() => hash(page)).toBe(`#tick=${value}..${value}`);
  await expect(page.getByRole("status")).toHaveText(`Filters applied: tick ${value} – ${value}.`);
  await shows(page, "Rows", "1");
  await marked(page, "Tick", [0, 7.3]).toBe(true);
  await reset();
  // The maximum input bound is the stored double exactly, and entering it keeps the row.
  const max = page.getByRole("spinbutton", { name: "tick maximum" });
  await expect(max).toHaveAttribute("max", value);
  await max.fill(value);
  await max.blur();
  await expect.poll(() => hash(page)).toBe(`#tick=..${value}`);
  await expect(page.getByRole("status")).toHaveText(`Filters applied: tick ≤ ${value}.`);
  await shows(page, "Rows", "1");
  await marked(page, "Tick", [0, 7.3]).toBe(true);
  expect(errors).toEqual([]);
});

// The chart library itself, for what a canvas does not expose: a legend click, the labels an axis shows.
const inChart = (page, title, act) =>
  tile(page, title).getByRole("img").evaluate(async (node, act) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const chart = (await import(charts.url)).getInstanceByDom(node);
    if (act === "x labels") return chart.getModel().getComponent("xAxis").axis.getViewLabels().map(label => label.formattedLabel);
    chart.dispatchAction({ type: "legendToggleSelect", name: act });
  }, act);

const legendPoint = (page, title, name, label = name) => tile(page, title).getByRole("img").evaluate(async (node, label) => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const text = chart.getZr().storage.getDisplayList().find(e => e.style?.text === label);
  if (!text) return null;
  const rect = text.getBoundingRect().clone();
  rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
  const box = node.getBoundingClientRect();
  return { x: box.x + rect.x + rect.width / 2, y: box.y + rect.y + rect.height / 2 };
}, label);
const legendMarkerPoint = (page, title, name) => tile(page, title).getByRole("img").evaluate(async (node, name) => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const data = chart.getModel().getComponent("legend").getData();
  const index = data.findIndex(item => item.get("name") === name);
  const text = chart.getZr().storage.getDisplayList().find(e => e.style?.text === name || e.style?.text === `Team ${name}`);
  let group = text;
  while (group && group.__legendDataIndex !== index) group = group.parent;
  if (!group) return null;
  const rect = group.getBoundingRect().clone();
  rect.applyTransform(group.transform ?? [1, 0, 0, 1, 0, 0]);
  const box = node.getBoundingClientRect();
  return { x: box.x + rect.x + Math.min(12, rect.width / 2), y: box.y + rect.y + rect.height / 2 };
}, name);

test.describe("legend and colour inspection", () => {
  test.use({ hasTouch: true });
  test("isolation restores A+C, colour highlighting keeps rows, and Reset clears only inspection", async ({ page, browserName }) => {
    const network = [];
    page.on("request", request => /^https?:/.test(request.url()) && network.push(request.url()));
    await countHashWrites(page);
    const errors = await open(page, "inspection", "", true);
    await shows(page, "Rows", "9");
    const image = title => tile(page, title).getByRole("img");
    const shown = () => image("Series").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().legend[0].selected;
    });
    await expect(image("Series")).toBeVisible();
    const b = await legendPoint(page, "Series", "B");
    await page.mouse.click(b.x, b.y); // ordinary single-click toggle: A+C visible, B hidden
    await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    await tile(page, "Series").getByRole("button", { name: "Zoom", exact: true }).click();
    await tile(page, "Series").getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Zoom in" }).click();
    await page.keyboard.press("Escape");
    const zoomed = await pageHash(page);
    expect(zoomed).toContain("zoom=");
    expect(await hashWrites(page)).toBe(1);
    const c = await legendPoint(page, "Series", "C");
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    expect(await pageHash(page)).toBe(zoomed); // no filter, link or zoom-history input
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    expect(await pageHash(page)).toBe(zoomed);
    expect(await hashWrites(page)).toBe(1);
    await tile(page, "Series").getByRole("button", { name: "Zoom", exact: true }).click();
    await expect(tile(page, "Series").getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Undo zoom" })).toBeEnabled();
    await page.keyboard.press("Escape");
    if (browserName === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [b] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await page.waitForTimeout(600); // no delayed compatibility click may follow the cancelled touch
      await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    }
    const seriesInspect = tile(page, "Series").getByRole("button", { name: "Inspect", exact: true });
    await seriesInspect.focus();
    // Queue an early reader focus ahead of Inspect's deferred initial focus.
    await seriesInspect.evaluate(button => button.addEventListener("click", () => {
      requestAnimationFrame(() => [...button.popoverTargetElement.querySelectorAll("button")].find(item => item.textContent === "Isolate C")?.focus());
    }, { capture: true, once: true }));
    await page.keyboard.press("Enter");
    const isolate = tile(page, "Series").getByRole("button", { name: "Isolate C", exact: true });
    await expect(isolate).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    await page.keyboard.press("Escape");

    const authored = () => image("Authored colour").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().visualMap[0];
    });
    let untouched = await authored();
    await expect(tile(page, "Authored colour").getByRole("button", { name: "Inspect", exact: true })).toHaveCount(0);
    await tile(page, "Colour").getByRole("button", { name: "Inspect", exact: true }).click();
    const panel = tile(page, "Colour").getByRole("group", { name: "Inspect", exact: true });
    const contrast = () => Promise.all(["Highlight minimum", "Highlight maximum"].map(name => panel.getByRole("spinbutton", { name }).evaluate(input => {
      const pixel = (color, under) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return under ? [r, g, b].map((v, i) => v * a / 255 + under[i] * (1 - a / 255)) : [r, g, b];
      };
      const background = pixel(getComputedStyle(input.closest("[popover]")).backgroundColor);
      const border = pixel(getComputedStyle(input).borderTopColor, background);
      const luminance = rgb => {
        const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      return (Math.max(luminance(background), luminance(border)) + 0.05) / (Math.min(luminance(background), luminance(border)) + 0.05);
    })));
    expect(await contrast()).toEqual([expect.any(Number), expect.any(Number)]);
    expect((await contrast()).every(value => value >= 3)).toBe(true);
    await panel.getByRole("spinbutton", { name: "Highlight minimum" }).fill("6");
    await panel.getByRole("spinbutton", { name: "Highlight maximum" }).fill("3");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    const alert = panel.getByRole("alert");
    await expect(alert).toHaveText("The minimum is above the maximum. Lower the minimum, or raise the maximum.");
    const alertContrast = await alert.evaluate(node => {
      const pixel = color => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const luminance = rgb => {
        const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const text = luminance(pixel(getComputedStyle(node).color));
      const background = luminance(pixel(getComputedStyle(node.closest("[popover]")).backgroundColor));
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    });
    expect(alertContrast).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    await tile(page, "Colour").getByRole("button", { name: "Inspect", exact: true }).click();
    await expect(panel).toBeVisible();
    untouched = await authored(); // theme-derived text colour is expected to follow the settled dark theme
    expect(await contrast()).toHaveLength(2);
    expect((await contrast()).every(value => value >= 3)).toBe(true);
    await panel.getByRole("spinbutton", { name: "Highlight minimum" }).fill("3");
    await panel.getByRole("spinbutton", { name: "Highlight maximum" }).fill("7");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    const paint = () => image("Colour").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const chart = (await import(charts.url)).getInstanceByDom(node);
      const data = chart.getModel().getSeriesByIndex(0).getData();
      return { range: chart.getOption().visualMap[0].range, count: data.count(), opacity: Array.from({ length: data.count() }, (_, i) => data.getItemVisual(i, "style")?.opacity ?? 1) };
    });
    // SQL order is A1,A2,A3,B1,B2,B3,C1,C2,C3: values 1 through 9.
    await expect.poll(paint).toEqual({ range: [3, 7], count: 9, opacity: [0.15, 0.15, 1, 1, 1, 1, 1, 0.15, 0.15] });
    await shows(page, "Rows", "9");
    expect(await pageHash(page)).toBe(zoomed);
    expect(await authored()).toEqual(untouched);
    await panel.getByRole("spinbutton", { name: "Highlight minimum" }).fill("2");
    await panel.getByRole("spinbutton", { name: "Highlight maximum" }).fill("7");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    await expect.poll(paint).toEqual({ range: [2, 7], count: 9, opacity: [0.15, 1, 1, 1, 1, 1, 1, 0.15, 0.15] });
    const minimum = panel.getByRole("spinbutton", { name: "Highlight minimum" });
    const maximum = panel.getByRole("spinbutton", { name: "Highlight maximum" });
    await minimum.fill("6");
    await maximum.fill("3");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    expect(await minimum.evaluate(input => input.validationMessage)).not.toBe("");
    await expect(panel.getByRole("alert")).toHaveText("The minimum is above the maximum. Lower the minimum, or raise the maximum.");
    await maximum.fill("8");
    expect(await minimum.evaluate(input => input.validationMessage)).toBe("");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    await expect.poll(paint).toEqual({ range: [6, 8], count: 9, opacity: [0.15, 0.15, 0.15, 0.15, 0.15, 1, 1, 1, 0.15] });
    await maximum.fill("3");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    expect(await minimum.evaluate(input => input.validationMessage)).not.toBe("");
    await panel.getByRole("button", { name: "Reset", exact: true }).click();
    expect(await minimum.evaluate(input => input.validationMessage)).toBe("");
    await expect(panel.getByRole("alert")).toHaveText("");
    await expect.poll(paint).toEqual({ range: [1, 9], count: 9, opacity: Array(9).fill(1) });
    await panel.getByRole("spinbutton", { name: "Highlight minimum" }).fill("3");
    await panel.getByRole("spinbutton", { name: "Highlight maximum" }).fill("7");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    await expect.poll(paint).toEqual({ range: [3, 7], count: 9, opacity: [0.15, 0.15, 1, 1, 1, 1, 1, 0.15, 0.15] });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    await expect.poll(paint).toEqual({ range: [1, 9], count: 9, opacity: Array(9).fill(1) });
    await shows(page, "Rows", "9");
    expect(await pageHash(page)).toBe("");
    expect(await authored()).toEqual(untouched);
    const again = await legendPoint(page, "Series", "B");
    await page.mouse.click(again.x, again.y);
    await expect.poll(shown).toEqual({ A: true, B: true, C: true }); // ordinary toggles still work after inspection
    expect(errors).toEqual([]);
    expect(network).toEqual([]);
  });
  test("a bound legend double-click isolates without filtering and a single click still filters", async ({ page }) => {
    const errors = await open(page, "bound-inspection", "", true);
    await shows(page, "Rows", "9");
    const shown = (title = "Bound legend") => tile(page, title).getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const legends = (await import(charts.url)).getInstanceByDom(node).getOption().legend;
      const selected = Object.assign({}, ...legends.map(part => part.selected));
      return Object.fromEntries(["A", "B", "C"].map(name => [name, selected[name] !== false]));
    });
    const b = await legendPoint(page, "Bound legend", "B", "Team B");
    const cForToggle = await legendPoint(page, "Bound legend", "C", "Team C");
    await page.mouse.click(b.x, b.y);
    await page.waitForTimeout(150); // a separate plain pick is still pending when the modified pick arrives
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.click(cForToggle.x, cForToggle.y);
    await page.keyboard.up("ControlOrMeta");
    await shows(page, "Rows", "6");
    expect(await pageHash(page)).toBe("#series=B&series=C");
    await page.waitForTimeout(600); // the earlier plain pick must not overwrite the newer modified pick
    await shows(page, "Rows", "6");
    expect(await pageHash(page)).toBe("#series=B&series=C");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await shows(page, "Rows", "9");
    const aForAdd = await legendPoint(page, "Bound legend", "A", "Team A");
    await page.mouse.click(aForAdd.x, aForAdd.y);
    await shows(page, "Rows", "3");
    await page.keyboard.down("Shift");
    await page.mouse.click(aForAdd.x, aForAdd.y);
    await page.keyboard.up("Shift");
    await page.waitForTimeout(600);
    await shows(page, "Rows", "3"); // Shift adds; it never toggles an existing value off
    expect(await pageHash(page)).toBe("#series=A");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await shows(page, "Rows", "9");
    await tile(page, "Bound legend").getByRole("button", { name: "Zoom", exact: true }).click();
    await tile(page, "Bound legend").getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Zoom in" }).click();
    await page.keyboard.press("Escape");
    const zoomed = await pageHash(page);
    const c = await legendPoint(page, "Bound legend", "C", "Team C");
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    await page.waitForTimeout(600); // longer than the deferred ordinary legend click
    await shows(page, "Rows", "9");
    expect(await pageHash(page)).toBe(zoomed);
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ A: true, B: true, C: true });
    await expect.poll(() => legendMarkerPoint(page, "Bound legend", "C")).not.toBeNull();
    const marker = await legendMarkerPoint(page, "Bound legend", "C");
    await page.mouse.dblclick(marker.x, marker.y);
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    expect(await pageHash(page)).toBe(zoomed);
    await page.mouse.dblclick(marker.x, marker.y);
    await expect.poll(shown).toEqual({ A: true, B: true, C: true });
    await tile(page, "Split legend").getByRole("button", { name: "Zoom", exact: true }).click();
    await tile(page, "Split legend").getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Zoom in" }).click();
    await page.keyboard.press("Escape");
    const splitZoomed = await pageHash(page);
    const splitC = await legendPoint(page, "Split legend", "C", "Team C");
    await page.mouse.dblclick(splitC.x, splitC.y);
    await expect.poll(() => shown("Split legend")).toEqual({ A: false, B: false, C: true });
    await page.waitForTimeout(600);
    await shows(page, "Rows", "9");
    expect(await pageHash(page)).toBe(splitZoomed);
    for (const modifier of ["ControlOrMeta", "Shift"]) {
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      await shows(page, "Rows", "9");
      const b = await legendPoint(page, "Bound legend", "B", "Team B");
      await page.mouse.click(b.x, b.y);
      await shows(page, "Rows", "3");
      const c = await legendPoint(page, "Bound legend", "C", "Team C");
      await page.keyboard.down("ControlOrMeta");
      await page.mouse.click(c.x, c.y);
      await page.keyboard.up("ControlOrMeta");
      await shows(page, "Rows", "6");
      await tile(page, "Bound legend").getByRole("button", { name: "Zoom", exact: true }).click();
      await tile(page, "Bound legend").getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Zoom in" }).click();
      await page.keyboard.press("Escape");
      const zoom = new URLSearchParams((await pageHash(page)).slice(1)).get("zoom");
      const a = await legendPoint(page, "Bound legend", "A", "Team A");
      await page.keyboard.down(modifier);
      await page.mouse.dblclick(a.x, a.y);
      await page.keyboard.up(modifier);
      await page.waitForTimeout(600);
      await expect.poll(shown).toEqual({ A: true, B: true, C: true }); // only a plain double-click isolates
      const params = new URLSearchParams((await pageHash(page)).slice(1));
      expect(params.getAll("series")).toEqual(modifier === "Shift" ? ["A", "B", "C"] : ["B", "C"]);
      expect(params.get("zoom")).toBe(zoom);
      await shows(page, "Rows", modifier === "Shift" ? "9" : "6");
    }
    expect(errors).toEqual([]);
  });
  test("a bound double-click cancels only its own pair and preserves an earlier single click", async ({ page }) => {
    const errors = await open(page, "bound-inspection", "", true);
    const shown = () => tile(page, "Bound legend").getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const legends = (await import(charts.url)).getInstanceByDom(node).getOption().legend;
      const selected = Object.assign({}, ...legends.map(part => part.selected));
      return Object.fromEntries(["A", "B", "C"].map(name => [name, selected[name] !== false]));
    });
    const marker = await legendMarkerPoint(page, "Bound legend", "A");
    await page.mouse.click(marker.x, marker.y);
    await page.waitForTimeout(200);
    const same = await legendPoint(page, "Bound legend", "A", "Team A");
    await page.mouse.dblclick(same.x, same.y);
    await expect.poll(shown).toEqual({ A: true, B: false, C: false });
    await page.waitForTimeout(900);
    await shows(page, "Rows", "3");
    expect(await pageHash(page)).toBe("#series=A");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await shows(page, "Rows", "9");
    const a = await legendPoint(page, "Bound legend", "A", "Team A");
    await page.mouse.click(a.x, a.y);
    await page.waitForTimeout(150);
    const c = await legendPoint(page, "Bound legend", "C", "Team C");
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    await page.waitForTimeout(900);
    await shows(page, "Rows", "3");
    expect(await pageHash(page)).toBe("#series=A");
    expect(errors).toEqual([]);
  });
  test("native single-mode double-click restores the pre-click snapshot and disabled mode stays inert", async ({ page }) => {
    const errors = await open(page, "legend-modes", "", true);
    const shown = title => tile(page, title).getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const selected = (await import(charts.url)).getInstanceByDom(node).getOption().legend[0].selected ?? {};
      return Object.fromEntries(["A", "B", "C"].map(name => [name, selected[name] !== false]));
    });
    await expect.poll(() => shown("Single mode")).toEqual({ A: true, B: false, C: false });
    for (const [name, expected] of [["C", { A: false, B: false, C: true }], ["A", { A: true, B: false, C: false }], ["C", { A: false, B: false, C: true }], ["C", { A: true, B: false, C: false }]]) {
      await expect.poll(() => legendPoint(page, "Single mode", name)).not.toBeNull();
      const point = await legendPoint(page, "Single mode", name);
      await page.mouse.dblclick(point.x, point.y);
      await expect.poll(() => shown("Single mode")).toEqual(expected);
    }
    const disabled = tile(page, "Disabled mode");
    await expect(disabled.getByRole("button", { name: "Inspect", exact: true })).toBeDisabled();
    await expect.poll(() => shown("Disabled mode")).toEqual({ A: true, B: true, C: true });
    const c = await legendPoint(page, "Disabled mode", "C");
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(() => shown("Disabled mode")).toEqual({ A: true, B: true, C: true });
    expect(errors).toEqual([]);
  });
  test("a nonzoomable selectable plot double-click has no null zoom-link error", async ({ page }) => {
    const errors = await open(page, "inspection", "", true);
    const image = tile(page, "Nonzoomable").getByRole("img");
    await expect(image).toBeVisible();
    const box = await image.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    expect(errors).toEqual([]);
  });
});

// EU and US each have a line. 285 is a height above both (at most 270) and between the gridlines.
test("the marked span stays when the first series is hidden in the legend", async ({ page }) => {
  const errors = await open(page, "hand-de", "#date=2025-02-01..2025-02-28");
  const line = "Revenue by day and region";
  await shows(page, "Orders", "4");
  await marked(page, line, ["2025-02-15", 285]).toBe(true);
  await marked(page, line, ["2025-03-15", 285]).toBe(false);
  await marked(page, line, ["2025-03-15", 160]).toBe(true); // EU's 160.00, outside the span
  await inChart(page, line, "EU");
  await marked(page, line, ["2025-03-15", 160]).toBe(false); // EU is no longer drawn
  await marked(page, line, ["2025-02-15", 285]).toBe(true);
  await marked(page, line, ["2025-03-15", 285]).toBe(false);
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  // The span still follows the filter: to 2025-03-20 it covers 2025-03-15 (4 + 3 orders).
  await page.getByLabel("Bis", { exact: true }).fill("2025-03-20"); // a de-DE page: "To" is "Bis" (spec 0018 §5)
  await shows(page, "Orders", "7");
  await marked(page, line, ["2025-03-15", 285]).toBe(true);
  expect(errors).toEqual([]);
});

test("a scatter over days labels its x axis with dates in the config's locale", async ({ page }) => {
  const errors = await open(page, "hand-de");
  const scatter = "Orders by day and amount";
  await shows(page, "Orders", "12");
  await chartPoint(page, scatter, [Date.parse("2025-02-05"), 120]); // drawn
  const labels = await inChart(page, scatter, "x labels");
  expect(labels.length).toBeGreaterThan(1);
  for (const label of labels) expect(label).toMatch(/^\d\d\.\d\d\.2025$/); // de-DE: 05.02.2025
  expect(errors).toEqual([]);
});

test("calendar brush: a drag over empty day cells spans those days, a populated-day drag keeps its span", async ({ page }) => {
  const errors = await open(page, "cal");
  const title = "Orders by day";
  const cell = day => tile(page, title).getByRole("img").evaluate(async (node, day) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ calendarIndex: 0 }, day);
    const box = node.getBoundingClientRect();
    return { x: box.x + x, y: box.y + y };
  }, day);
  const dragDays = async (from, to) => {
    await expect(tile(page, title)).not.toHaveAttribute("aria-busy", "true");
    await tile(page, title).scrollIntoViewIfNeeded();
    const a = await cell(from), b = await cell(to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await shows(page, "Orders", "2");
  await dragDays("2025-02-11", "2025-02-13"); // Tue to Thu, no order on any of them
  await expect.poll(() => hash(page)).toBe("#date=2025-02-11..2025-02-13");
  await shows(page, "Orders", "0");
  await clear(page, title).click();
  await expect.poll(() => hash(page)).toBe("");
  await dragDays("2025-02-10", "2025-02-25"); // populated ends, several weeks
  await shows(page, "Orders", "2");
  expect(hash(page)).toBe(""); // the span equals the default range, so no hash
  expect(errors).toEqual([]);
});

// Spec 0013 acceptance 3 and 4 (rectangle part): examples/selection, derived in its README. A set x a range is the mixed case.
test("rectangle: two ranges, two sets and a set x a range apply both targets on release", async ({ page }) => {
  const errors = await open(page, "selection");
  const scatter = "Precipitation against temperature";
  await shows(page, "Readings", "270");
  await expect(tile(page, scatter).getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "true");
  await drag(page, scatter, [10, 8], [15, 2], { release: false });
  expect(hash(page)).toBe(""); // nothing before release
  await page.mouse.up();
  await shows(page, "Readings", "15");
  await expect(chips(page)).toHaveText(["temperature: 10 – 15×", "precipitation: 2 – 8×"]);
  expect(hash(page)).toBe("#temperature=10..15&precipitation=2..8");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Readings", "270");

  await drag(page, "Readings by station and weekday", ["Coast", "Mon"], ["Valley", "Wed"], { pad: 3, padY: -3 });
  await shows(page, "Readings", "76");
  await expect(chips(page)).toHaveText(["station: Coast×", "station: Valley×", "weekday: Mon×", "weekday: Tue×", "weekday: Wed×"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();

  const mixed = "Precipitation by station";
  await drag(page, mixed, ["Coast", 8], ["Peak", 3], { pad: 3 });
  await shows(page, "Readings", "30");
  await expect(chips(page)).toHaveText(["station: Coast×", "station: Peak×", "precipitation: 3 – 8×"]);
  await clear(page, mixed).click(); // the toolbar's clear takes both targets
  await shows(page, "Readings", "270");
  await expect(chips(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Review 2026-12 fixes: the painted heatmap marks its cells; a bar with both targets, a transposed chart and a dimension on y read their own axes.
test("overlapping full and parameter refreshes revoke both chart editors", async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage, held = [];
    window.formHold = "";
    Worker.prototype.postMessage = function (...args) {
      const message = args[0];
      const sql = Array.isArray(message?.data) ? message.data.filter(part => typeof part === "string").join(" ") : "";
      if ((window.formHold === "slow" && sql.includes("form_slow")) ||
          (window.formHold === "charts" && /form_(echarts|vega)/.test(sql))) {
        held.push([this, args, window.formHold]);
        return;
      }
      return post.apply(this, args);
    };
    window.formHeld = kind => held.filter(item => item[2] === kind).length;
    window.formRelease = kind => {
      for (let i = 0; i < held.length;) {
        if (held[i][2] !== kind) { i++; continue; }
        const [worker, args] = held.splice(i, 1)[0];
        post.apply(worker, args);
      }
    };
  });
  await open(page, "overlap-edit", "#name=B");
  const echarts = tile(page, "ECharts bars"), vega = tile(page, "Vega bars");
  const edit = chart => chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(tile(page, "Slow total").getByText("2", { exact: true })).toBeVisible();
  await expect(edit(echarts)).toBeEnabled({ timeout: 5000 });
  await expect(edit(vega)).toBeEnabled({ timeout: 5000 });
  const slider = page.getByRole("slider", { name: /delta/i });
  await slider.fill("1");
  await expect(tile(page, "Slow total").getByText("3", { exact: true })).toBeVisible();
  await expect(edit(echarts)).toBeEnabled();
  await expect(edit(vega)).toBeEnabled();
  await slider.fill("0");
  await expect(tile(page, "Slow total").getByText("2", { exact: true })).toBeVisible();
  try {
    await page.evaluate(() => { window.formHold = "slow"; location.hash = "#name=B&region=NL"; });
    await expect.poll(() => page.evaluate(() => window.formHeld("slow")), { timeout: 5000 }).toBeGreaterThan(0);
    await expect(vega.locator("g.role-axis-label text").getByText("D", { exact: true })).toHaveCount(0);
    await expect(edit(echarts)).toBeEnabled();
    await expect(edit(vega)).toBeEnabled();
    await edit(echarts).click();
    await edit(vega).click();
    await page.evaluate(() => { window.formHold = "charts"; });
    await slider.fill("1");
    for (const chart of [echarts, vega]) {
      await expect(chart.getByRole("group", { name: "Edit selection", exact: true })).toBeHidden();
      await expect.soft(edit(chart)).toBeDisabled({ timeout: 5000 });
    }
    await page.evaluate(() => window.formRelease("slow"));
    await expect.poll(() => page.evaluate(() => window.formHeld("charts")), { timeout: 5000 }).toBeGreaterThan(0);
    for (const chart of [echarts, vega]) {
      await expect(chart.getByRole("group", { name: "Edit selection", exact: true })).toBeHidden();
      await expect(edit(chart)).toBeDisabled();
    }
  } finally {
    await page.evaluate(() => { window.formHold = ""; window.formRelease("slow"); window.formRelease("charts"); });
  }
});

for (const engine of ["echarts", "vega"]) for (const selected of [false, true]) test(`${engine} selection editor waits for initial load ${selected ? "with" : "without"} selection`, async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage, held = [];
    Worker.prototype.postMessage = function (...args) { held.push([this, args]); };
    window.pendingFormQueries = () => held.length;
    window.releaseFormQueries = () => {
      Worker.prototype.postMessage = post;
      for (const [worker, args] of held.splice(0)) post.apply(worker, args);
    };
  });
  await page.goto(built(engine === "echarts" ? "editable-bars" : "editable-bars-vega") + (selected ? "#name=B" : ""));
  const chart = tile(page, "Bars"), edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(chart).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.pendingFormQueries()), { timeout: 5000 }).toBeGreaterThan(0);
  await expect(edit).toBeDisabled({ timeout: 5000 });
  await page.evaluate(() => window.releaseFormQueries());
  await expect(tile(page, "Total").getByText(selected ? "10" : "1,111", { exact: true })).toBeVisible();
  if (selected) await expect(edit).toBeEnabled();
  else await expect(edit).toBeDisabled();
});

test("selection editor stays disabled throughout a visible chart repaint", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(built("editable-animated") + "#name=B&region=DE");
  const chart = tile(page, "Bars"), edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(edit).toBeDisabled({ timeout: 5000 });
  const canvas = chart.locator("canvas").first();
  await expect(canvas).toBeVisible();
  const moving = async () => {
    const first = await canvas.screenshot();
    await page.waitForTimeout(150);
    return !(await canvas.screenshot()).equals(first);
  };
  await expect.poll(moving, { timeout: 5000 }).toBe(false); // finish the initial DE paint
  await page.evaluate(() => { location.hash = "#name=B&region=NL"; });
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await expect(edit).toBeDisabled();
  const early = await canvas.screenshot();
  await page.waitForTimeout(500); // the authored update animation lasts 1800 ms
  const later = await canvas.screenshot();
  expect(later.equals(early)).toBe(false); // confirm this fixture really is painting
  expect(await moving()).toBe(true); // still painting beyond 500 ms
  await expect(edit).toBeDisabled({ timeout: 1 });
  await expect(edit).toBeEnabled({ timeout: 5000 });
  expect(await moving()).toBe(false);
});

for (const engine of ["echarts", "vega"]) test(`${engine} keyboard Apply keeps focus while CSV export is pending`, async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage, held = [];
    window.holdFormTestQueries = false;
    Worker.prototype.postMessage = function (...args) {
      if (window.holdFormTestQueries) return void held.push([this, args]);
      return post.apply(this, args);
    };
    window.pendingFormTestQueries = () => held.length;
    window.releaseFormTestQueries = () => {
      window.holdFormTestQueries = false;
      for (const [worker, args] of held.splice(0)) post.apply(worker, args);
    };
  });
  await open(page, engine === "echarts" ? "editable-bars" : "editable-bars-vega", "#name=B");
  const chart = tile(page, "Bars"), edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
  await expect(edit).toBeEnabled({ timeout: 5000 });
  await page.evaluate(() => { window.holdFormTestQueries = true; });
  try {
    await chart.getByRole("combobox", { name: "Download Bars" }).selectOption("csv");
    await expect.poll(() => page.evaluate(() => window.pendingFormTestQueries()), { timeout: 5000 }).toBeGreaterThan(0);
    await edit.focus();
    await page.keyboard.press("Enter");
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("name maximum", { exact: true }).selectOption({ label: "C" });
    await form.getByRole("button", { name: "Apply", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body && !document.activeElement.matches(":disabled")), { timeout: 5000 }).toBe(true);
    await expect(page.locator(":focus")).toBeVisible();
    await page.evaluate(() => window.releaseFormTestQueries());
    await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body && !document.activeElement.matches(":disabled")), { timeout: 5000 }).toBe(true);
    await expect(page.locator(":focus")).toBeVisible();
  } finally {
    await page.evaluate(() => window.releaseFormTestQueries());
  }
});

test("selection form applies days 5–8 once while preserving the source chart", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-05..2025-01-07", true);
  const chart = tile(page, "Daily sales"), total = tile(page, "Sales");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(total.getByText("18", { exact: true })).toBeVisible();
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeEnabled({ timeout: 5000 });
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await form.getByLabel("date maximum", { exact: true }).fill("2025-01-08");
  await expect(total.getByText("18", { exact: true })).toBeVisible();
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(total.getByText("26", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-08");
  await expect.poll(() => hashWrites(page)).toBe(1);
  await marked(page, "Daily sales", ["2025-01-01", 1]).toBe(true);
  await marked(page, "Daily sales", ["2025-01-10", 10]).toBe(true);
});

test("selection form rejects reversed and empty bounds without changing filters", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = tile(page, "Daily sales");
  const sales = tile(page, "Sales");
  await expect(line.getByRole("img")).toBeVisible();
  await expect(sales.getByText("12", { exact: true })).toBeVisible();
  const initial = decodeURIComponent(await pageHash(page));
  const edit = line.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  await edit.click();
  const form = line.getByRole("group", { name: "Edit selection", exact: true });
  const min = form.getByLabel("date minimum", { exact: true });
  const max = form.getByLabel("date maximum", { exact: true });
  for (const [low, high] of [["2025-01-06", "2025-01-05"], ["", "2025-01-05"]]) {
    await min.fill(low);
    await max.fill(high);
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    const invalid = form.locator('[aria-invalid="true"]');
    await expect(invalid.first()).toBeVisible({ timeout: 5000 });
    const ids = await invalid.first().evaluate(node => node.getAttribute("aria-errormessage") || node.getAttribute("aria-describedby"));
    expect(ids).toBeTruthy();
    const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
    await expect(message).toBeVisible();
    await expect(message).toContainText(/\S/);
    await expect.soft(sales.getByText("12", { exact: true })).toBeVisible();
    expect.soft(decodeURIComponent(await pageHash(page))).toBe(initial);
    expect.soft(await hashWrites(page)).toBe(0);
  }
  await page.emulateMedia({ media: "print" });
  await expect(form).toBeHidden();
  await expect(line.getByRole("img")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  for (const dark of [false, true]) {
    await page.getByRole("checkbox", { name: "Dark theme" }).setChecked(dark);
    await expect(edit).toBeEnabled();
    await edit.click();
    await min.fill("");
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(min).toHaveAttribute("aria-invalid", "true");
    await expect(min).toBeFocused();
    const field = min.locator("..");
    const focused = await field.screenshot();
    await max.focus();
    const unfocused = await field.screenshot();
    expect(focused.equals(unfocused), `${dark ? "dark" : "light"} refused field focus`).toBe(false);
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
  }
  await edit.click();
  await min.fill("2025-01-05");
  await max.fill("2025-01-08");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(sales.getByText("26", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  // The refused date field's focus ring as painted, in every built-in design and both themes.
  for (const design of DESIGNS) {
    await open(page, `editable-days-${design}`, "#date=2025-01-03..2025-01-05");
    for (const dark of [false, true]) {
      await page.getByRole("checkbox", { name: "Dark theme" }).setChecked(dark);
      await expect(edit).toBeEnabled();
      await edit.click();
      await min.fill("");
      await max.focus();
      expect.soft(await fieldBoundaryContrast(page, min), `${design} ${dark ? "dark" : "light"} date field before Apply`).toBeGreaterThanOrEqual(3);
      await form.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(min).toHaveAttribute("aria-invalid", "true");
      const ids = await min.getAttribute("aria-errormessage") || await min.getAttribute("aria-describedby");
      expect(ids).toBeTruthy();
      const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
      const ratio = await focusRingContrast(page, min, max);
      expect.soft(await fieldBoundaryContrast(page, min), `${design} ${dark ? "dark" : "light"} refused date field`).toBeGreaterThanOrEqual(3);
      await expect.soft(message).toBeVisible();
      test.info().annotations.push({ type: "focus contrast", description: `${design} ${dark ? "dark" : "light"} date input ${ratio}` });
      expect.soft(ratio, `${design} ${dark ? "dark" : "light"} refused date field focus contrast`).toBeGreaterThanOrEqual(3);
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  }
});

test("German narrow editor keeps validation and keyboard actions visible", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "hand-de", "#date=2025-02-01..2025-02-28");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const chart = tile(page, "Revenue by day and region");
  const edit = chart.getByRole("button", { name: "Auswahl bearbeiten", exact: true });
  await expect(edit).toBeEnabled();
  await edit.scrollIntoViewIfNeeded();
  await edit.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 398));
  await edit.click();
  const form = chart.getByRole("group", { name: "Auswahl bearbeiten", exact: true });
  await form.getByLabel("date Minimum", { exact: true }).fill("2025-03-01");
  await form.getByRole("button", { name: "Anwenden", exact: true }).click();
  await expect(form.locator('[aria-invalid="true"]').first()).toBeFocused();
  for (const name of ["Anwenden", "Abbrechen"]) {
    const button = form.getByRole("button", { name, exact: true });
    for (let i = 0; i < 10 && !(await button.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    const visible = await button.evaluate(node => {
      const r = node.getBoundingClientRect(), panel = node.closest('form').getBoundingClientRect();
      return r.top >= Math.max(0, panel.top) && r.bottom <= Math.min(innerHeight, panel.bottom) && r.left >= 0 && r.right <= innerWidth;
    });
    expect(visible, name).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await open(page, "hand-de", "#date=2025-02-01..2025-02-28&amount=0..1000");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const rectangle = tile(page, "Orders by day and amount");
  await expect(tile(page, "Orders").getByText("4", { exact: true })).toBeVisible();
  await rectangle.getByRole("button", { name: "Auswahl bearbeiten", exact: true }).click();
  const rectangleForm = rectangle.getByRole("group", { name: "Auswahl bearbeiten", exact: true });
  for (const control of [
    ...["date", "amount"].flatMap(axis => ["Minimum", "Maximum"].map(bound => rectangleForm.getByLabel(`${axis} ${bound}`, { exact: true }))),
    rectangleForm.getByRole("button", { name: "Anwenden", exact: true }),
    rectangleForm.getByRole("button", { name: "Abbrechen", exact: true }),
  ]) {
    await control.focus();
    await expect(control).toBeFocused();
    const box = await control.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  // The review's own case: days 5–7, the minimum raised to 9 from the keyboard, the button 398 px down. The refusal makes
  // the form taller than the room under its button.
  await open(page, "editable-days-de", "#date=2025-01-05..2025-01-07", true);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  for (const title of ["Daily sales", "Vega days"]) {
    const chart = tile(page, title);
    const edit = chart.getByRole("button", { name: "Auswahl bearbeiten", exact: true });
    await expect(edit).toBeEnabled();
    await edit.scrollIntoViewIfNeeded();
    await edit.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 398));
    expect(Math.abs((await edit.boundingBox()).y - 398), title).toBeLessThan(2);
    await edit.press("Enter");
    const form = chart.getByRole("group", { name: "Auswahl bearbeiten", exact: true });
    const minimum = form.getByLabel("date Minimum", { exact: true });
    await expect(minimum).toBeFocused();
    await minimum.fill("2025-01-09");
    await page.keyboard.press("Enter");
    await expect(minimum).toHaveAttribute("aria-invalid", "true");
    await expect(minimum).toBeFocused();
    const problem = form.getByRole("alert").filter({ hasText: "Minimum" });
    await expect(problem).toBeVisible();
    const inWindow = node => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
    await expect.poll(() => problem.evaluate(inWindow), `${title} problem`).toBe(true);
    for (const name of ["Anwenden", "Abbrechen"]) {
      const button = form.getByRole("button", { name, exact: true });
      for (let i = 0; i < 10 && !(await button.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab"); // a date field has several stops
      await expect(button).toBeFocused();
      await expect.poll(() => button.evaluate(inWindow), `${title} ${name}`).toBe(true);
    }
    await page.keyboard.press("Enter"); // Cancel
    await expect(form).toBeHidden();
    await expect(edit).toBeFocused();
    expect(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("long selection target labels fit the narrow form", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "long-counter", "#temperature_measurement_id=9007199254740993..9007199254740993");
  const chart = tile(page, "Upper temperature_measurement_id");
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeEnabled();
  for (const size of ["100%", "200%"]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    const labels = form.locator("label");
    await expect(labels).toHaveCount(2);
    const boxes = await labels.evaluateAll(nodes => nodes.map(node => {
      const range = document.createRange(); range.selectNodeContents(node);
      const text = range.getBoundingClientRect(), box = node.getBoundingClientRect();
      return { text: { left: text.left, right: text.right, top: text.top, bottom: text.bottom }, box: { left: box.left, right: box.right } };
    }));
    for (const { text, box } of boxes) {
      expect.soft(text.left, size).toBeGreaterThanOrEqual(box.left - 1);
      expect.soft(text.right, size).toBeLessThanOrEqual(box.right + 1);
    }
    expect.soft(await form.evaluate(node => node.scrollWidth <= node.clientWidth), size).toBe(true);
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

for (const fixture of [
  { file: "counters", chart: "Upper counter", kpi: "Reading", filter: "counter", exact: "9007199254740993", lower: "9007199254740992", after: "18" },
  { file: "float-brush", chart: "Tick", kpi: "Rows", filter: "tick", exact: "1000000000000000128", lower: "1000000000000000000", after: "1" },
]) test(`selection form preserves exact ${fixture.filter} bounds`, async ({ page }) => {
  await countHashWrites(page);
  await open(page, fixture.file, `#${fixture.filter}=${fixture.exact}..${fixture.exact}`);
  const chart = tile(page, fixture.chart), edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await expect(form.getByLabel(`${fixture.filter} minimum`, { exact: true })).toHaveValue(fixture.exact);
  await expect(form.getByLabel(`${fixture.filter} maximum`, { exact: true })).toHaveValue(fixture.exact);
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  expect(await hashWrites(page)).toBe(0);
  expect(decodeURIComponent(await pageHash(page))).toBe(`#${fixture.filter}=${fixture.exact}..${fixture.exact}`);
  await edit.click();
  await form.getByLabel(`${fixture.filter} minimum`, { exact: true }).fill(fixture.lower);
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(tile(page, fixture.kpi).getByText(fixture.after, { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(`#${fixture.filter}=${fixture.lower}..${fixture.exact}`);
  await expect.poll(() => hashWrites(page)).toBe(1);
});

test("selection form closes on cancel or Escape and restores focus", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = tile(page, "Daily sales");
  await expect(line.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const initial = decodeURIComponent(await pageHash(page));
  const edit = line.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  const form = line.getByRole("group", { name: "Edit selection", exact: true });
  for (const close of ["Cancel", "Escape"]) {
    await edit.click();
    await form.getByLabel("date minimum", { exact: true }).fill("2025-01-04");
    if (close === "Escape") await page.keyboard.press("Escape");
    else await form.getByRole("button", { name: close, exact: true }).click();
    await expect.soft(form).toBeHidden();
    await expect.soft(edit).toBeFocused();
    await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    expect.soft(decodeURIComponent(await pageHash(page))).toBe(initial);
    expect.soft(await hashWrites(page)).toBe(0);
  }
  await edit.click();
  await form.getByLabel("date minimum", { exact: true }).fill("2025-01-04");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(tile(page, "Sales").getByText("9", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

test("selection form can be applied using only the keyboard", async ({ page }) => {
  await page.context().setOffline(true);
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  const line = tile(page, "Daily sales");
  await expect(line.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const edit = line.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  const reach = async target => {
    for (let i = 0; i < 80 && !(await target.evaluate(node => document.activeElement === node)); i++) await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
  };
  await reach(edit);
  await page.keyboard.press("Enter");
  const form = line.getByRole("group", { name: "Edit selection", exact: true });
  const min = form.getByLabel("date minimum", { exact: true });
  const max = form.getByLabel("date maximum", { exact: true });
  await reach(min);
  // Native date inputs select one segment, not the entire date; start at the first segment.
  if ((await min.getAttribute("type")) === "date") {
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
  }
  await page.keyboard.press("Control+A");
  await page.keyboard.type((await min.getAttribute("type")) === "date" ? "01052025" : "2025-01-05");
  await expect(min).toHaveValue("2025-01-05");
  await reach(max);
  if ((await max.getAttribute("type")) === "date") {
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
  }
  await page.keyboard.press("Control+A");
  await page.keyboard.type((await max.getAttribute("type")) === "date" ? "01082025" : "2025-01-08");
  await expect(max).toHaveValue("2025-01-08");
  await reach(form.getByRole("button", { name: "Apply", exact: true }));
  await page.keyboard.press("Enter");
  await expect.soft(tile(page, "Sales").getByText("26", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-08");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("selection form applies both rectangle axes in one change", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-scatter", "#x=1..2&y=1..2");
  const chart = tile(page, "Points");
  const total = tile(page, "Total");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(total.getByText("11", { exact: true })).toBeVisible();
  await total.evaluate(node => {
    window.formTotals = [];
    new MutationObserver(() => window.formTotals.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
  });
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  for (const axis of ["x", "y"]) {
    await form.getByLabel(`${axis} minimum`, { exact: true }).fill("2");
    await form.getByLabel(`${axis} maximum`, { exact: true }).fill("3");
  }
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..3&y=2..3");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  const values = await page.evaluate(() => window.formTotals);
  expect.soft(values.every(value => (value.match(/[\d,]+/g) || []).every(number => ["11", "110"].includes(number)))).toBe(true);

  await open(page, "editable-scatter-report", "#x=1..2&y=1..2");
  await expect(total.getByText("11", { exact: true })).toBeVisible();
  await expect(edit).toBeEnabled();
  await edit.click();
  await form.getByLabel("x minimum", { exact: true }).fill("1.5");
  await form.getByLabel("x maximum", { exact: true }).fill("0");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  const invalid = form.locator('[aria-invalid="true"]').first();
  await expect(invalid).toBeVisible();
  const ids = await invalid.getAttribute("aria-errormessage") || await invalid.getAttribute("aria-describedby");
  expect(ids).toBeTruthy();
  const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
  await expect(message).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(form).toBeHidden();
  await expect(message).toBeHidden();
  await expect(chart.getByRole("img")).toBeVisible();
});

for (const engine of ["echarts", "vega"]) test(`${engine} pending row selection is settled before applying the form`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1600 });
  await open(page, `pending-row-${engine}`, "#name=B");
  const chart = tile(page, "Bars"), rows = page.getByRole("group", { name: /^Rows(?: ·|$)/ });
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await expect(rows).not.toHaveAttribute("aria-busy", "true", { timeout: 5000 });
  await expect(rows.locator("tbody tr")).toHaveCount(4, { timeout: 5000 });
  await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await form.getByLabel("name maximum", { exact: true }).selectOption({ label: "D" });
  const cell = rows.locator("tbody tr").first().locator("td").nth(2);
  await expect(cell).toHaveText("[1, 2]");
  const [a, b] = await Promise.all([cell.boundingBox(), form.getByRole("button", { name: "Apply", exact: true }).boundingBox()]);
  expect(a && b).toBeTruthy();
  const start = Date.now();
  await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  expect(Date.now() - start).toBeLessThan(350);
  await expect.poll(async () => decodeURIComponent(await pageHash(page)), { timeout: 5000 }).toContain("region=NL");
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
  const params = new URLSearchParams((await pageHash(page)).slice(1));
  expect(params.getAll("name")).toEqual(["B"]);
  expect(params.getAll("region")).toEqual(["NL"]);
});

for (const engine of ["echarts", "vega"]) test(`${engine} selection form follows a replaced source file`, async ({ page }) => {
  await open(page, `replace-regions-${engine}`, "#name=B");
  const chart = tile(page, "Bars"), edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await expect(edit).toBeEnabled();
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await expect(form.getByLabel("name maximum", { exact: true }).locator("option").filter({ hasText: /^D$/ })).toHaveCount(1);
  await page.locator('input[type=file][aria-label="Open data: Sales"]').setInputFiles(path.join(tmp, "replacement-regions.csv"));
  await expect(page.getByRole("list", { name: "Data status" }).or(page.locator('dl[aria-label="Data status"]'))).toContainText("replacement-regions.csv");
  if (await form.isVisible()) {
    const min = form.getByLabel("name minimum", { exact: true }), max = form.getByLabel("name maximum", { exact: true });
    if (await min.locator("option:not(:disabled)").filter({ hasText: /^D$/ }).count()) {
      await min.selectOption({ label: "D" });
      await max.selectOption({ label: "D" });
      await form.getByRole("button", { name: "Apply", exact: true }).click();
    } else await expect(max.locator("option").filter({ hasText: /^E$/ })).toHaveCount(1);
  }
  expect(decodeURIComponent(await pageHash(page))).toBe("#name=B");
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
});

test("selection form uses ordered category endpoints", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-bars", "#name=B&name=C");
  const chart = tile(page, "Bars");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  const min = form.getByLabel("name minimum", { exact: true });
  const max = form.getByLabel("name maximum", { exact: true });
  const label = control => control.evaluate(node => node.tagName === "SELECT" ? node.selectedOptions[0]?.label : node.value);
  expect(await label(min)).toBe("B");
  expect(await label(max)).toBe("C");
  for (const dark of [false, true]) {
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("checkbox", { name: "Dark theme" }).setChecked(dark);
    await expect(edit).toBeEnabled();
    await edit.click();
    await min.selectOption({ label: "D" });
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(min).toHaveAttribute("aria-invalid", "true");
    await expect(min).toBeFocused();
    const field = min.locator("..");
    const focused = await field.screenshot();
    await max.focus();
    expect(focused.equals(await field.screenshot()), `${dark ? "dark" : "light"} refused select focus`).toBe(false);
  }
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await edit.click();
  if (await max.evaluate(node => node.tagName === "SELECT")) await max.selectOption({ label: "D" });
  else await max.fill("D");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(tile(page, "Total").getByText("1,110", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  // The refused category select's focus ring as painted, in every built-in design and both themes.
  for (const design of DESIGNS) {
    await open(page, `editable-bars-${design}`, "#name=B&name=C");
    for (const dark of [false, true]) {
      await page.getByRole("checkbox", { name: "Dark theme" }).setChecked(dark);
      await expect(edit).toBeEnabled();
      await edit.click();
      await min.selectOption({ label: "D" });
      await max.focus();
      expect.soft(await fieldBoundaryContrast(page, min), `${design} ${dark ? "dark" : "light"} select before Apply`).toBeGreaterThanOrEqual(3);
      await form.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(min).toHaveAttribute("aria-invalid", "true");
      const ids = await min.getAttribute("aria-errormessage") || await min.getAttribute("aria-describedby");
      expect(ids).toBeTruthy();
      const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
      const ratio = await focusRingContrast(page, min, max);
      expect.soft(await fieldBoundaryContrast(page, min), `${design} ${dark ? "dark" : "light"} refused select`).toBeGreaterThanOrEqual(3);
      await expect.soft(message).toBeVisible();
      test.info().annotations.push({ type: "focus contrast", description: `${design} ${dark ? "dark" : "light"} category select ${ratio}` });
      expect.soft(ratio, `${design} ${dark ? "dark" : "light"} refused category select focus contrast`).toBeGreaterThanOrEqual(3);
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  }
});

test("selection editor is unavailable without a contiguous selection", async ({ page }) => {
  await open(page, "editable-bars");
  const chart = tile(page, "Bars");
  const total = tile(page, "Total");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(total.getByText("1,111", { exact: true })).toBeVisible();
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  const unavailable = async () => {
    if (await edit.count()) await expect(edit).toBeDisabled();
    else await expect(edit).toHaveCount(0);
  };
  await unavailable();
  await page.evaluate(() => { location.hash = "name=A&name=C"; });
  await expect(total.getByText("101", { exact: true })).toBeVisible();
  await unavailable();
});

test("rectangle: heatmap paints the selection; bar, transposed and y-dimension charts select by their own axes", async ({ page }) => {
  const errors = await open(page, "selection");
  const heat = "Readings by station and weekday";
  await shows(page, "Readings", "270");
  // The painted grid, as the viewer sees it: a screenshot of the chart (cells dim or outline when marked).
  const painted = async () => (await tile(page, heat).getByRole("img").screenshot({ animations: "disabled" })).toString("base64");
  const before = await painted();
  await drag(page, heat, ["Coast", "Mon"], ["Valley", "Wed"], { pad: 3, padY: -3 });
  await shows(page, "Readings", "76");
  const drawn = await painted();
  expect(drawn).not.toEqual(before); // an unselected cell changed on the painted grid
  const option = () => tile(page, heat).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().series[0].data.length;
  });
  expect(await option()).toBe(21); // every cell stays
  await chips(page).filter({ hasText: "station: Coast" }).getByRole("button").click();
  await shows(page, "Readings", "38");
  await chips(page).filter({ hasText: "station: Valley" }).getByRole("button").click();
  await shows(page, "Readings", "114"); // station cleared: the mark spans every station × Mon–Wed
  const widened = await painted();
  // Not an all-dimmed grid: the cells' own paint, read from the option (9 selected, 12 dimmed), and a pixel check of one of each.
  const cells = () => tile(page, heat).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const data = (await import(charts.url)).getInstanceByDom(node).getOption().series[0].data;
    return [data.filter(d => d.itemStyle?.opacity === undefined).length, data.filter(d => d.itemStyle?.opacity === 0.25).length];
  });
  expect(await cells()).toEqual([9, 12]);
  expect(widened).not.toEqual(drawn); // the mark grew to every station
  expect(widened).not.toEqual(before);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(painted).toEqual(before);

  await page.goto("about:blank");
  const more = await open(page, "roles");
  const bar = "Max rain bar";
  await expect(tile(page, bar).getByRole("button", { name: "Rectangle" })).toBeVisible();
  await drag(page, bar, ["Coast", 8], ["Peak", 3], { pad: 3 });
  await shows(page, "Readings", "30");
  await expect(chips(page)).toHaveText(["station: Coast×", "station: Peak×", "precipitation: 3 – 8×"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();

  const line = "Max rain line";
  await expect(tile(page, line).getByRole("button", { name: "Rectangle" })).toBeVisible();
  await drag(page, line, ["Coast", 8], ["Peak", 3], { pad: 3 });
  await shows(page, "Readings", "30");
  await expect(chips(page)).toHaveText(["station: Coast×", "station: Peak×", "precipitation: 3 – 8×"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();

  const flipped = "Transposed";
  await drag(page, flipped, [3, "Coast"], [8, "Peak"], { padY: -3 });
  await shows(page, "Readings", "30");
  await expect(chips(page)).toHaveText(["station: Coast×", "station: Peak×", "precipitation: 3 – 8×"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();

  const dim = "Rain dimension on y";
  await drag(page, dim, ["Coast", 8], ["Peak", 3], { pad: 3 });
  await shows(page, "Readings", "30");
  expect(await chips(page).count()).toBeGreaterThan(2);
  expect([...errors, ...more]).toEqual([]);
});

// Spec 0013 task 5: `lasso: station` on the weather scatter, and a 201-point key set past the link's cap. Expected figures are in
// examples/selection/README.md: every point below 10 °C is Peak's (90 Readings); 201 ids are more than the 200 the link carries.
// A tile's chart canvas as raw pixels, and how many differ from an earlier read of it.
const canvasPixels = (page, title) => tile(page, title).getByRole("img").evaluate(node => {
  const canvas = node.querySelector("canvas");
  return [...canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data];
});
const changedPixels = async (page, title, before) => {
  const now = await canvasPixels(page, title);
  let n = 0;
  for (let i = 0; i < now.length; i += 4) if (now[i] !== before[i] || now[i + 1] !== before[i + 1] || now[i + 2] !== before[i + 2] || now[i + 3] !== before[i + 3]) n++;
  return n;
};
const lassoAround = async (page, title, corners) => {
  const px = [];
  for (const c of corners) px.push(await chartPoint(page, title, c));
  await page.mouse.move(px[0].x, px[0].y);
  await page.mouse.down();
  for (const p of [...px.slice(1), px[0]]) await page.mouse.move(p.x, p.y, { steps: 6 });
  await page.mouse.up();
};
test("lasso: a polygon around the points below 10 °C selects the key Peak; 201 ids stay applied without a link part", async ({ page }) => {
  const errors = await open(page, "selection");
  const scatter = "Precipitation against temperature";
  await shows(page, "Readings", "270");
  await tile(page, scatter).getByRole("button", { name: "Lasso" }).click();
  // While the button is down the polygon is painted on the chart, and a cancelled drag removes it with no change to the link.
  const before = await canvasPixels(page, scatter);
  const corners = [];
  for (const c of [[9.5, 6], [1, 6], [1, -0.5], [9.5, -0.5]]) corners.push(await chartPoint(page, scatter, c));
  await page.mouse.move(corners[0].x, corners[0].y);
  await page.mouse.down();
  for (const p of [...corners.slice(1), corners[0]]) await page.mouse.move(p.x, p.y, { steps: 6 });
  expect(await changedPixels(page, scatter, before)).toBeGreaterThan(200);
  expect(hash(page)).toBe("");
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, isPrimary: true })));
  await page.mouse.up();
  expect(await changedPixels(page, scatter, before)).toBeLessThan(5);
  expect(hash(page)).toBe("");
  await lassoAround(page, scatter, [[9.5, 6], [1, 6], [1, -0.5], [9.5, -0.5]]);
  await shows(page, "Readings", "90");
  await expect(chips(page)).toHaveText(["station: Peak×"]);
  expect(hash(page)).toBe("#station=Peak");
  // The source keeps its context: its own points of other stations stay (marked, not filtered away): Coast's 10 °C point still paints.
  await marked(page, scatter, [10, 0]).toBe(true);
  await clear(page, scatter).click();
  await shows(page, "Readings", "270");
  await expect(chips(page)).toHaveCount(0);

  const points = "Points by id";
  // With no span target the Lasso is the chart's default tool.
  await expect(tile(page, points).getByRole("button", { name: "Lasso" })).toHaveAttribute("aria-pressed", "true");
  await lassoAround(page, points, [[100, 3], [100, 8], [-5, 8], [-5, -2], [205, -2], [205, 8], [100, 8]]);
  await shows(page, "Points", "201");
  await expect(chips(page)).toHaveCount(201);
  expect(hash(page)).toBe("");
  await expect(page.getByText("Not in the link: id (201 values).")).toBeVisible();
  // Removing one named id takes only that value: 200 stay applied and are in the link again.
  await page.getByRole("button", { name: "Remove id: p000", exact: true }).click();
  await shows(page, "Points", "200");
  await expect(chips(page)).toHaveCount(200);
  await expect(page.getByText("Not in the link")).toBeHidden();
  expect(hash(page).split("&")).toHaveLength(200);
  expect(hash(page)).toContain("id=p001&id=p002");
  expect(hash(page)).not.toContain("p000");
  expect(errors).toEqual([]);
});

// A key is the dimension's own value, not what is plotted: BIGINTs 2^53 and 2^53+1 plot as one number, a DATE as an epoch, and a
// row with no x has no mark to enclose, whatever lies near zero.
test("lasso: the typed key of the enclosed mark, and no mark for a row without x", async ({ page }) => {
  const errors = await open(page, "lasso-keys");
  await shows(page, "Big", "2");
  await lassoAround(page, "Big ids", [[1.9, 2.3], [2.1, 2.3], [2.1, 1.7], [1.9, 1.7]]);
  await shows(page, "Big", "1");
  await expect(chips(page)).toHaveText(["id: 9007199254740993×"]);
  expect(hash(page)).toBe("#id=9007199254740993");
  // The other id is the one dimmed: only 2^53 + 1 keeps its colour at its own point.
  await marked(page, "Big ids", [2, 2]).toBe(true);
  await lassoAround(page, "Days", [[1.9, 2.3], [2.1, 2.3], [2.1, 1.7], [1.9, 1.7]]);
  await expect(chips(page)).toHaveText(["id: 9007199254740993×", "day: 2025-01-02×"]);
  await clear(page, "Days").click();
  await expect(chips(page)).toHaveText(["id: 9007199254740993×"]);
  // Only (0, 3) is enclosed: nothing is plotted there (the row's x is NULL), so nothing is selected.
  await lassoAround(page, "Days", [[-0.1, 3.1], [0.1, 3.1], [0.1, 2.9], [-0.1, 2.9]]);
  await expect(chips(page)).toHaveText(["id: 9007199254740993×"]);
  expect(errors).toEqual([]);
});

// Lasso after a local zoom reads the mark's own row, and a free chart's author column named `__key` keeps its numeric axis.
test("lasso: after a local zoom the enclosed mark's id, and an author column named __key stays a number axis", async ({ page }) => {
  const errors = await open(page, "lasso-zoom");
  const preset = "Preset";
  await tile(page, preset).getByRole("button", { name: "Zoom box" }).click();
  const a = await chartPoint(page, preset, [1.6, 1.5]);
  const b = await chartPoint(page, preset, [5.2, 5.2]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => tile(page, preset).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getModel().getSeriesByIndex(0).getData().count();
  })).toBe(4); // the zoom drops the point at x = 1, so a current index differs from its source row
  await tile(page, preset).getByRole("button", { name: "Lasso" }).click();
  await lassoAround(page, preset, [[2.9, 3.2], [3.1, 3.2], [3.1, 2.8], [2.9, 2.8]]);
  await expect(chips(page)).toHaveText(["id: C×"]);
  const parts = hash(page).slice(1).split("&"); // the lasso's own filter, and the independent standalone zoom window kept beside it
  expect(parts[0]).toBe("id=C");
  expect(parts.slice(1)).toEqual([expect.stringMatching(/^zoom=tile-2:1\.6\.\.5$/)]);
  await clear(page, preset).click();
  const axis = await tile(page, "Axis kept").getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const chart = (await import(charts.url)).getInstanceByDom(node);
    const x = chart.getModel().getComponent("xAxis").axis;
    return [x.type, x.scale.getExtent()];
  });
  expect(axis[0]).toBe("value");
  await tile(page, "Axis kept").getByRole("button", { name: "Lasso" }).click();
  await lassoAround(page, "Axis kept", [[1.9, 2.3], [2.1, 2.3], [2.1, 1.7], [1.9, 1.7]]);
  await expect(chips(page)).toHaveText(["id: B×"]);
  expect(errors).toEqual([]);
});

// Spec 0013 task 6: the free map on examples/selection. Region keys and Revenue are worked from the fixture and the embedded
// geometry (examples/selection/README.md): revenue is 10 x the alphabetical position, so Baden-Württemberg 10, Bayern 20, Berlin 30,
// Sachsen 130, Sachsen-Anhalt 140, Thüringen 160. Centroids [lon, lat] are the polygons' area-weighted means.
test("map: click, Ctrl-click, Lasso and Rectangle select regions of the shared state name", async ({ page }) => {
  const errors = await open(page, "selection");
  const map = "State revenue map";
  await shows(page, "State revenue", "1,360");
  await tile(page, map).getByRole("button", { name: "Lasso" }).click();
  await lassoAround(page, map, [[8.0, 49.8], [12.8, 49.8], [12.8, 48.0], [8.0, 48.0]]); // Baden-Württemberg (9.05, 48.54) and Bayern (11.41, 48.94)
  await shows(page, "State revenue", "30");
  await expect(chips(page)).toHaveText(["state: Baden-Württemberg×", "state: Bayern×"]);
  expect(hash(page)).toBe("#state=Baden-Württemberg&state=Bayern");
  await tile(page, map).getByRole("button", { name: "Lasso" }).click(); // off: a click is a click
  const berlin = await chartPoint(page, map, [13.4, 52.5]);
  // A real press-and-hold: the hover label paints under the stationary pointer before the release, and the click must still land on the region.
  await page.keyboard.down("ControlOrMeta");
  await Promise.all([page.mouse.move(berlin.x, berlin.y), page.mouse.down()]); // pressed before the label exists
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.mouse.up();
  await page.keyboard.up("ControlOrMeta");
  await shows(page, "State revenue", "60");
  await expect(chips(page)).toHaveText(["state: Baden-Württemberg×", "state: Bayern×", "state: Berlin×"]);
  // Every region stays; the selected are outlined and the rest dimmed.
  const paint = () => tile(page, map).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().series[0].data.map(d => [d.name, d.itemStyle?.opacity ?? 1]);
  });
  const dimmed = (await paint()).filter(([, o]) => o < 1).length;
  expect(await paint()).toHaveLength(16);
  expect(dimmed).toBe(13);
  await clear(page, map).click();
  await shows(page, "State revenue", "1,360");
  await expect(chips(page)).toHaveCount(0);
  // A plain click replaces; Rectangle over Sachsen, Sachsen-Anhalt and Thüringen (Brandenburg and Berlin lie north of 52.2): 130 + 140 + 160.
  await page.mouse.click(berlin.x, berlin.y);
  await shows(page, "State revenue", "30");
  await tile(page, map).getByRole("button", { name: "Rectangle" }).click();
  const a = await chartPoint(page, map, [10.5, 52.2]);
  const b = await chartPoint(page, map, [13.8, 50.5]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  expect(hash(page)).toBe("#state=Berlin"); // nothing applies while the button is down
  await page.mouse.up();
  await shows(page, "State revenue", "430");
  await expect(chips(page)).toHaveText(["state: Sachsen×", "state: Sachsen-Anhalt×", "state: Thüringen×"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "State revenue", "1,360");
  // A region in the outlines and the state options but not in this map's rows selects nothing: only Bayern lies in the southern shape.
  const subset = await open(page, "selection-subset");
  await tile(page, map).getByRole("button", { name: "Lasso" }).click();
  await lassoAround(page, map, [[8.0, 49.8], [12.8, 49.8], [12.8, 48.0], [8.0, 48.0]]);
  await shows(page, "State revenue", "20");
  await expect(chips(page)).toHaveText(["state: Bayern×"]);
  expect(hash(page)).toBe("#state=Bayern");
  expect([...errors, ...subset]).toEqual([]);
});

for (const fixture of [
  { config: "editable-days-mixed", title: "Daily sales", total: "Sales", initial: "#date=2025-01-03..2025-01-05", start: "2025-01-04", end: "2025-01-06" },
  { config: "mixed-numbers", title: "Numbers", total: "Total", initial: "#tick=3..5", start: 4, end: 6 },
]) test(`nonmonotonic ${fixture.title} axis: a drag inside the selection starts a new one`, async ({ page }) => {
  await open(page, fixture.config, fixture.initial);
  await expect(tile(page, fixture.total).getByText("12", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(fixture.initial);
  const edit = tile(page, fixture.title).getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect(edit).toBeDisabled({ timeout: 5000 });
  const point = await chartPoint(page, fixture.title, [fixture.start, 5]);
  await page.mouse.move(point.x, point.y);
  const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, point);
  expect.soft(cursor).not.toMatch(/move|resize/);
  await drag(page, fixture.title, [fixture.start, 5], [fixture.end, 5]);
  const fromInside = decodeURIComponent(await pageHash(page));
  await page.evaluate(() => { location.hash = ""; });
  await expect(tile(page, fixture.total).getByText("21", { exact: true })).toBeVisible({ timeout: 5000 });
  await drag(page, fixture.title, [fixture.start, 5], [fixture.end, 5]);
  await expect.poll(async () => decodeURIComponent(await pageHash(page)), { timeout: 5000 }).not.toBe("");
  expect.soft(fromInside).toBe(decodeURIComponent(await pageHash(page)));
});

for (const [order, initial] of [["mixed", "130"], ["ascending", "90"]]) for (const width of [1440, 390]) test(`numeric ${order} categories with a missing value: a drag gives a valid range at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, `null-numbers-${order}`, "#tick=1..2");
  const chart = tile(page, "Numbers"), total = tile(page, "Total");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(total.getByText(initial, { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#tick=1..2");
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect(edit).toBeDisabled({ timeout: 5000 });
  const one = await chartPoint(page, "Numbers", [1, 30]);
  const two = await chartPoint(page, "Numbers", [2, 30]);
  const pitch = two.x - one.x;
  const interior = { x: one.x - pitch / 2, y: one.y };
  await page.mouse.move(interior.x, interior.y);
  expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, interior)).not.toMatch(/move|resize/);
  const from = await chartPoint(page, "Numbers", [3, 30]);
  const to = await chartPoint(page, "Numbers", [order === "mixed" ? 5 : 4, 30]);
  await page.mouse.move(from.x, from.y);
  const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, from);
  expect.soft(cursor).not.toMatch(/move|resize/);
  await page.mouse.down();
  await page.mouse.move(to.x + 3, to.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(order === "mixed" ? "#tick=3..5" : "#tick=3..4");
  await expect.soft(total.getByText(order === "mixed" ? "100" : "30", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("a date category selection with a missing value: a drag gives a valid range", async ({ page }) => {
  await open(page, "null-dates", "#date=2025-01-01..2025-01-02");
  const chart = tile(page, "Dates");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("90", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-01..2025-01-02");
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect(edit).toBeDisabled({ timeout: 5000 });
  const point = await chartPoint(page, "Dates", ["2025-01-02", 30]);
  await page.mouse.move(point.x, point.y);
  expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, point)).not.toMatch(/move|resize/);
  await drag(page, "Dates", ["2025-01-03", 30], ["2025-01-04", 30]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-04");
  await expect.soft(tile(page, "Total").getByText("30", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("editable range: moving a date span previews without filtering and commits once", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  const chart = "Daily sales";
  await expect(tile(page, chart).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await marked(page, chart, ["2025-01-01", 1]).toBe(true);
  await marked(page, chart, ["2025-01-10", 10]).toBe(true);
  await drag(page, chart, ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  expect(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
  expect(await hashWrites(page)).toBe(0);
  await page.mouse.up();
  await expect.soft(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-07");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  await marked(page, chart, ["2025-01-01", 1]).toBe(true);
  await marked(page, chart, ["2025-01-10", 10]).toBe(true);
});

test("a replacement stays a replacement after entering the selected frame", async ({ page }) => {
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-07", 6], ["2025-01-04", 6]);
  expect.soft(await pageHash(page)).toBe("#date=2025-01-04..2025-01-07");
  await expect.soft(tile(page, "Sales").getByText("22", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("descending dates move in chronological order", async ({ page }) => {
  await open(page, "editable-days-desc", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-05", 6]);
  expect.soft(await pageHash(page)).toBe("#date=2025-01-04..2025-01-06");
  await expect.soft(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("descending numeric categories move and resize in value order", async ({ page }) => {
  await open(page, "descending-numbers", "#tick=3..5", true);
  await expect(tile(page, "Numbers").getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Numbers", ["4", 6], ["5", 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#tick=4..6");
  await expect.soft(tile(page, "Total").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.evaluate(() => { location.hash = "#tick=3..5"; });
  await expect(tile(page, "Total").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  await drag(page, "Numbers", ["5", 6], ["6", 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#tick=3..6");
  await expect.soft(tile(page, "Total").getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("editable range: moving across a month preserves whole days", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "hand", "#date=2025-02-20..2025-02-28", true);
  const line = "Daily revenue";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Revenue").getByText("$270.00", { exact: true })).toBeVisible();
  await marked(page, line, ["2025-02-24", 137]).toBe(true);
  await drag(page, line, ["2025-02-24", 137], ["2025-03-03", 137]);
  await expect.soft(tile(page, "Revenue").getByText("$380.00", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-02-27..2025-03-07");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("editable range: ordered category spans move by whole categories", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "hand", "#day=2025-01-15&day=2025-01-25&day=2025-02-05", true);
  const chart = "Revenue by sales day";
  await expect(tile(page, chart).getByRole("img")).toBeVisible();
  await expect(tile(page, "Revenue").getByText("$740.00", { exact: true })).toBeVisible();
  await marked(page, chart, ["2025-01-25", 350]).toBe(true);
  await drag(page, chart, ["2025-01-25", 350], ["2025-02-05", 350]);
  await expect.soft(tile(page, "Revenue").getByText("$770.00", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft(chips(page)).toHaveText(["day: 2025-01-25×", "day: 2025-02-05×", "day: 2025-02-15×"], { timeout: 5000 });
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("moving at the data boundary preserves width", async ({ page }) => {
  await open(page, "editable-days", "#date=2025-01-08..2025-01-09", true);
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
  const eight = await chartPoint(page, "Daily sales", ["2025-01-08", 6]);
  const nine = await chartPoint(page, "Daily sales", ["2025-01-09", 6]);
  const ten = await chartPoint(page, "Daily sales", ["2025-01-10", 6]);
  await page.mouse.move((eight.x + nine.x) / 2, eight.y); await page.mouse.down();
  await page.mouse.move(ten.x, ten.y, { steps: 8 }); await page.mouse.up();
  expect.soft(await pageHash(page)).toBe("#date=2025-01-09..2025-01-10");
  await expect.soft(tile(page, "Sales").getByText("19", { exact: true })).toBeVisible({ timeout: 5000 });
});

for (const fixture of [
  { name: "small", initial: "2e-16..4e-16", from: 3e-16, to: 4e-16, expected: "3e-16..5e-16" },
  { name: "large", initial: "1000000000000.002..1000000000000.004", from: 1000000000000.003, to: 1000000000000.004, expected: "1000000000000.003..1000000000000.005" },
  { name: "tiny", initial: "2e-102..4e-102", from: 3e-102, to: 4e-102, expected: "3e-102..5e-102" },
]) test(`moving ${fixture.name} numeric steps preserves the range`, async ({ page }) => {
  await countHashWrites(page);
  await open(page, `step-${fixture.name}`, `#tick=${fixture.initial}`, true);
  await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(`#tick=${fixture.initial}`);
  await drag(page, "Ticks", [fixture.from, 5], [fixture.to, 5]);
  const result = decodeURIComponent((await pageHash(page))).slice(6);
  if (fixture.name === "tiny") {
    expect.soft([fixture.initial, fixture.expected]).toContain(result);
    if (result === fixture.initial) expect.soft(await hashWrites(page)).toBe(0);
  } else expect.soft(result).toBe(fixture.expected);
  await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("moving a decimal range retains inclusive endpoints", async ({ page }) => {
  await open(page, "decimal-ticks", "#tick=0.4..0.6", true);
  await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
  await drag(page, "Ticks", [0.5, 5], [0.7, 5]);
  expect.soft(await pageHash(page)).toBe("#tick=0.6..0.8");
  await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("escape cancels a resize; a new resize stays locked at its starting edge", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-05..2025-01-07", true);
  const chart = tile(page, "Daily sales");
  await expect(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-07", 6], ["2025-01-09", 6], { release: false });
  await expect(chart.locator("span").getByText("2025-01-09", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect.soft(width.scroll, "no horizontal page overflow immediately after Escape").toBeLessThanOrEqual(width.client);
  await page.mouse.up();
  expect.soft(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
  const hover = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(hover.x, hover.y);
  await expect.soft(chart.getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  await drag(page, "Daily sales", ["2025-01-07", 6], ["2025-01-09", 6]);
  expect.soft(await pageHash(page)).toBe("#date=2025-01-05..2025-01-09");
  await expect.soft(tile(page, "Sales").getByText("35", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("editable rectangle: moving commits both ranges together", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-scatter", "#x=1..2&y=1..2", true);
  const total = tile(page, "Total");
  await expect(tile(page, "Points").getByRole("img")).toBeVisible();
  await expect(total.getByText("11", { exact: true })).toBeVisible();
  await total.evaluate(node => {
    window.totalValues = [];
    new MutationObserver(() => window.totalValues.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
  });
  await drag(page, "Points", [1.5, 1.5], [2.5, 2.5], { release: false });
  await expect(total.getByText("11", { exact: true })).toBeVisible();
  expect(await hashWrites(page)).toBe(0);
  await page.mouse.up();
  await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..3&y=2..3");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  expect.soft(await page.evaluate(() => window.totalValues.every(value => (value.match(/[\d,]+/g) || []).every(number => ["11", "110"].includes(number))))).toBe(true);
});

test.describe("rectangle edit cancellation", () => {
  test.use({ hasTouch: true });
  test("a second finger cancels the tentative move without a selection or click", async ({ page }) => {
    await countHashWrites(page);
    await open(page, "editable-scatter", "#x=1..2&y=1..2", true);
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
    const from = await chartPoint(page, "Points", [1.5, 1.5]);
    const to = await chartPoint(page, "Points", [2.5, 2.5]);
    await tile(page, "Points").getByRole("img").evaluate(node => { window.gestureClicks = 0; node.addEventListener("click", () => window.gestureClicks++); });
    const cdp = await page.context().newCDPSession(page);
    const first = { x: from.x, y: from.y, id: 1 }, moved = { x: to.x, y: to.y, id: 1 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [moved] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moved, { x: to.x + 30, y: to.y, id: 2 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(500);
    expect.soft(await page.evaluate(() => window.gestureClicks)).toBe(0);
    expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=1..2&y=1..2");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
  });
});

for (const cut of [2, 1.002]) test(`a clipped rectangle edge moves without resizing the hidden bound (zoom ${cut})`, async ({ page }) => {
  await page.context().setOffline(true);
  if (cut === 1.002) await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "editable-scatter", `#x=1..3&y=1..3&zoom=tile-2:${cut}..4`, true);
  await expect(tile(page, "Points").getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
  const bottom = await chartPoint(page, "Points", [cut, 2]);
  const top = await chartPoint(page, "Points", [cut, 3]);
  const start = { x: bottom.x + 2, y: (bottom.y + top.y) / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 34, start.y, { steps: 8 });
  await page.mouse.up();
  const params = new URLSearchParams((await pageHash(page)).slice(1));
  const [low, high] = params.get("x").split("..").map(Number);
  expect.soft(low).toBeGreaterThan(1);
  expect.soft(high - low).toBeCloseTo(2, 8);
  expect.soft(params.get("y")).toBe("1..3");
});

for (const { width, size, last } of [{ width: 1440, size: "100%", last: 10 }, { width: 390, size: "100%", last: 30 }, { width: 320, size: "200%", last: 10 }]) test(`a single day at the plot edge moves without growing at ${width}px`, async ({ page }) => {
  const date = day => `2025-01-${String(day).padStart(2, "0")}`;
  await page.setViewportSize({ width, height: 900 });
  await open(page, last === 30 ? "editable-days-30" : "editable-days", `#date=${date(last)}..${date(last)}`, true);
  await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
  await expect(tile(page, "Sales").getByText(String(last), { exact: true })).toBeVisible();
  await drag(page, "Daily sales", [date(last), 6], [date(last - 1), 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#date=${date(last - 1)}..${date(last - 1)}`);
  await expect.soft(tile(page, "Sales").getByText(String(last - 1), { exact: true })).toBeVisible({ timeout: 5000 });
});

test("retained one-finger category move commits once", async ({ page }) => {
  await page.context().setOffline(true);
  await countHashWrites(page);
  await open(page, "editable-bars", "#name=B&name=C", true);
  await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
  const [b, c, d] = await Promise.all(["B", "C", "D"].map(name => chartPoint(page, "Bars", [name, 1])));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: (b.x + c.x) / 2, y: b.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: (c.x + d.x) / 2, y: b.y }] });
  await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
  expect(await hashWrites(page)).toBe(0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(tile(page, "Total").getByText("1,100", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#name=C&name=D");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("retained newer external date filter wins over a held move", async ({ page }) => {
  await page.context().setOffline(true);
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await page.evaluate(() => { location.hash = "#date=2025-01-08..2025-01-09"; });
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
  await page.mouse.up();
  await page.getByRole("heading", { name: "Editable days" }).click();
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-08..2025-01-09");
  expect(await hashWrites(page)).toBe(0);
  await open(page, "editable-regions", "#name=B", true);
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await drag(page, "Bars", ["B", 1], ["D", 1], { release: false });
  await page.evaluate(() => { location.hash = "#name=B&region=NL"; });
  await expect.poll(async () => chartPoint(page, "Bars", ["D", 1]).then(p => Number.isFinite(p.x)), { timeout: 5000 }).toBe(false);
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=B&region=NL");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
});

for (const config of ["editable-days", "editable-days-free"]) test(`retained ${config} tooltip does not cover held endpoints`, async ({ page }) => {
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, config, "#date=2025-01-03..2025-01-05", true);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 9.5], ["2025-01-06", 9.5], { release: false });
  const chart = tile(page, "Daily sales");
  for (const date of ["2025-01-05", "2025-01-07"]) {
    const endpoint = chart.getByText(date, { exact: true });
    await expect(endpoint).toBeVisible({ timeout: 5000 });
    const covered = await endpoint.evaluate(node => {
      const a = node.getBoundingClientRect();
      return [...node.closest('[role="group"]').querySelectorAll('.custom-tip')].some(tip => {
        const b = tip.getBoundingClientRect(), s = getComputedStyle(tip);
        return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    });
    expect.soft(covered).toBe(false);
    expect.soft(await endpoint.evaluate(node => {
      const a = node.getBoundingClientRect();
      return document.elementsFromPoint(a.x + a.width / 2, a.y + a.height / 2).some(element => element.textContent.trim() === "2025-01-06");
    })).toBe(false);
  }
  if (config === "editable-days") await expect(chart.getByText("2025-01-06", { exact: true })).toBeHidden();
  await page.mouse.up();
  if (config === "editable-days-free") {
    const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
    await page.mouse.move(point.x, point.y);
    await expect(chart.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible();
  }
});

for (const engine of ["echarts", "vega"]) test(`${engine} long category preview reflows at 320px and doubled text`, async ({ page }) => {
  await page.context().setOffline(true);
  const long = "Central European Distribution Centre";
  await page.setViewportSize({ width: 320, height: 844 });
  await countHashWrites(page);
  await open(page, `long-category-${engine}`, "#name=B", true);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const chart = tile(page, "Bars");
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await page.waitForTimeout(500); // allow the chart to settle after doubled-text reflow
  await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
  let b, c;
  if (engine === "echarts") {
    b = await chartPoint(page, "Bars", ["B", 1]);
    c = await chartPoint(page, "Bars", [long, 1]);
  } else {
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator('g.mark-rect.role-mark path[aria-label^="name:"]');
    await expect(marks).toHaveCount(4);
    [b, c] = await Promise.all([1, 2].map(async i => { const r = await marks.nth(i).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
    const frame = await chart.locator("g.role-frame path").first().boundingBox();
    b.y = frame.y + frame.height / 2;
  }
  await page.mouse.move(b.x, b.y); await page.mouse.down();
  await page.mouse.move(c.x, b.y, { steps: 8 });
  const endpoint = chart.locator("span").getByText(long, { exact: true }).first();
  await expect(endpoint).toBeVisible({ timeout: 5000 });
  const geometry = await endpoint.evaluate(node => {
    const a = node.getBoundingClientRect(), parent = node.parentElement.getBoundingClientRect();
    return { left: a.left, right: a.right, parentLeft: parent.left, parentRight: parent.right, scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth };
  });
  expect.soft(geometry.scroll).toBeLessThanOrEqual(geometry.client);
  expect.soft(geometry.left).toBeGreaterThanOrEqual(0);
  expect.soft(geometry.right).toBeLessThanOrEqual(geometry.client);
  expect.soft(geometry.left).toBeGreaterThanOrEqual(geometry.parentLeft);
  expect.soft(geometry.right).toBeLessThanOrEqual(geometry.parentRight);
  expect.soft(await hashWrites(page)).toBe(0);
  await page.mouse.up();
});

test("rich-text tooltip keeps the held edit preview and raises no errors", async ({ page }) => {
  await page.context().setOffline(true);
  await countHashWrites(page);
  const errors = await open(page, "editable-days-rich", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const hover = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(hover.x, hover.y);
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect.soft(tile(page, "Daily sales").getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(errors).toEqual([]);
  expect.soft(await hashWrites(page)).toBe(0);
  await page.mouse.up();
  await expect(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
});

test("an in-plot legend drag does not edit the selected range", async ({ page }) => {
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await countHashWrites(page);
  await open(page, "editable-days-legend", "#date=2025-01-03..2025-01-07", true);
  await expect(tile(page, "Sales").getByText("25", { exact: true })).toBeVisible();
  const point = await legendPoint(page, "Daily sales", "Revenue");
  expect(point).not.toBeNull();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 17, point.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-07");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("25", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("authored inside zoom does not pan during an owned selection edit", async ({ page }) => {
  await page.context().setOffline(true);
  await countHashWrites(page);
  await open(page, "editable-days-inside", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const before = await pageHash(page);
  const point = await chartPoint(page, "Daily sales", ["2025-01-04", 6]);
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect.soft(tile(page, "Daily sales").getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(await pageHash(page)).toBe(before);
  expect.soft(await hashWrites(page)).toBe(0);
  expect.soft((await chartPoint(page, "Daily sales", ["2025-01-04", 6])).x).toBeCloseTo(point.x, 3);
  await page.keyboard.press("Escape"); await page.mouse.up();
  expect.soft(await pageHash(page)).toBe(before);
  expect.soft(await hashWrites(page)).toBe(0);
});

test("body-mounted custom tooltip does not cover held preview endpoints", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "editable-days-body-tip", "#date=2025-01-03..2025-01-05", true);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const hover = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(hover.x, hover.y);
  await expect(page.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  await drag(page, "Daily sales", ["2025-01-04", 9.5], ["2025-01-06", 9.5], { release: false });
  for (const date of ["2025-01-05", "2025-01-07"]) {
    const endpoint = tile(page, "Daily sales").getByText(date, { exact: true });
    await expect(endpoint).toBeVisible({ timeout: 5000 });
    const overlap = await endpoint.evaluate((node, date) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let text;
      while ((text = walker.nextNode()) && !text.data.includes(date)) {}
      const range = document.createRange(), start = text.data.indexOf(date);
      range.setStart(text, start); range.setEnd(text, start + date.length);
      const a = range.getBoundingClientRect();
      return [...document.querySelectorAll(".custom-tip")].some(tip => {
        const b = tip.getBoundingClientRect(), style = getComputedStyle(tip);
        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    }, date);
    expect.soft(overlap, date).toBe(false);
  }
  await page.mouse.up();
  const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(point.x, point.y);
  await expect(page.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
});

test.describe("line plot boundary", () => {
  test.use({ hasTouch: true });
  for (const input of ["mouse", "touch"]) test(`${input}: one pixel below the line plot cannot start an edit`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const a = await chartPoint(page, "Daily sales", ["2025-01-04", 6]);
  const b = await chartPoint(page, "Daily sales", ["2025-01-06", 6]);
  const bottom = await tile(page, "Daily sales").getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const rect = echarts.getInstanceByDom(node).getModel().getComponent("grid").coordinateSystem.getRect();
    return node.getBoundingClientRect().top + rect.y + rect.height;
  });
  const y = Math.ceil(bottom) + 1;
  if (input === "mouse") {
    await page.mouse.move(Math.round(a.x), y);
    await page.mouse.down();
    await page.mouse.move(Math.round(b.x), y - 15, { steps: 8 });
    await page.mouse.up();
  } else {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(a.x), y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: Math.round(b.x), y: y - 15 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  });
});

test("narrow edge painted grip resizes only that bound", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "editable-days-30", "#date=2025-01-27..2025-01-30", true);
  await expect(tile(page, "Sales").getByText("114", { exact: true })).toBeVisible();
  const end = await chartPoint(page, "Daily sales", ["2025-01-30", 8]);
  const prev = await chartPoint(page, "Daily sales", ["2025-01-29", 8]);
  const grips = await tile(page, "Daily sales").locator("i").evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(), style = getComputedStyle(node);
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: style.visibility === "visible" && style.display !== "none" };
  }).filter(r => r.visible && r.width > 0 && r.height > r.width));
  const grip = grips.find(r => Math.abs(r.x - end.x) < 10);
  expect(grip, "the right-hand compact grip is painted").toBeTruthy();
  const pressX = grip.x + grip.width / 2 - 1;
  await page.mouse.move(pressX, grip.y);
  await page.mouse.down();
  await page.mouse.move(pressX - 2 * (end.x - prev.x), grip.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-27..2025-01-28");
  await expect.soft(tile(page, "Sales").getByText("55", { exact: true })).toBeVisible({ timeout: 5000 });
});

for (const fixture of [{ width: 320, size: "200%", config: "editable-days", first: 9, last: 10 }, { width: 390, size: "100%", config: "editable-days-30", first: 29, last: 30 }, { width: 1440, size: "100%", config: "editable-days-30", first: 29, last: 30 }]) test(`edge grip resizes to equality at ${fixture.width}px`, async ({ page }) => {
  const date = day => `2025-01-${String(day).padStart(2, "0")}`;
  await page.setViewportSize({ width: fixture.width, height: 900 });
  await open(page, fixture.config, `#date=${date(fixture.first)}..${date(fixture.last)}`, true);
  await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fixture.size);
  await expect(tile(page, "Sales").getByText(String(fixture.first + fixture.last), { exact: true })).toBeVisible();
  const last = await chartPoint(page, "Daily sales", [date(fixture.last), fixture.last]);
  const previous = await chartPoint(page, "Daily sales", [date(fixture.first), fixture.first]);
  const grips = await tile(page, "Daily sales").locator("i").evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(), s = getComputedStyle(node);
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: s.visibility === "visible" && s.display !== "none" };
  }).filter(r => r.visible && r.width > 0 && r.height > r.width));
  const right = grips.filter(grip => Math.abs(grip.x - last.x) < Math.abs(grip.x - previous.x));
  expect(right).toHaveLength(1);
  const grip = right[0], press = { x: grip.x + grip.width / 2 - 1, y: grip.y };
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await page.mouse.move(press.x - (last.x - previous.x), press.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#date=${date(fixture.first)}..${date(fixture.first)}`);
  await expect.soft(tile(page, "Sales").getByText(String(fixture.first), { exact: true })).toBeVisible({ timeout: 5000 });
});

test("narrow edge interior moves the band instead of replacing it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "editable-days-30", "#date=2025-01-27..2025-01-30", true);
  await expect(tile(page, "Sales").getByText("114", { exact: true })).toBeVisible();
  const end = await chartPoint(page, "Daily sales", ["2025-01-30", 8]);
  const prev = await chartPoint(page, "Daily sales", ["2025-01-29", 8]);
  await page.mouse.move(end.x - 5, end.y);
  await page.mouse.down();
  await page.mouse.move(end.x - 5 - 2 * (end.x - prev.x), end.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-25..2025-01-28");
  await expect.soft(tile(page, "Sales").getByText("106", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("small rectangle centre moves both widths rather than resizing a corner", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "small-rectangle", "#x=4..8&y=4..8", true);
  await expect(tile(page, "Rows").getByText("5", { exact: true })).toBeVisible();
  const start = await chartPoint(page, "Points", [6, 6]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 30, start.y - 30, { steps: 8 });
  await page.mouse.up();
  const params = new URLSearchParams((await pageHash(page)).slice(1));
  for (const axis of ["x", "y"]) {
    const [low, high] = params.get(axis).split("..").map(Number);
    expect.soft(low).toBeGreaterThan(4);
    expect.soft(high - low).toBeCloseTo(4, 8);
  }
});

test("hash write counter: an ordinary date drag writes one change", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days");
  await expect(tile(page, "Daily sales").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("55", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-03", 6], ["2025-01-05", 6], { pad: 3 });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test.describe("presses outside the plot", () => {
  test.use({ hasTouch: true });
  for (const input of ["mouse", "touch"]) test(`a ${input} swipe below a scatter plot leaves its selection unchanged`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await countHashWrites(page);
    await open(page, "editable-scatter", "#x=1..4&y=1..3");
    await expect(tile(page, "Points").getByRole("img")).toBeVisible();
    await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
    expect(decodeURIComponent(await pageHash(page))).toBe("#x=1..4&y=1..3");
    const bottom = await chartPoint(page, "Points", [2, 1]);
    const next = await chartPoint(page, "Points", [2, 2]);
    const start = { x: Math.round(bottom.x), y: Math.round(bottom.y + 11) };
    const end = { x: start.x, y: Math.round(start.y - (bottom.y - next.y)) };
    if (input === "mouse") {
      await page.mouse.move(start.x, start.y); await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up();
    } else {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=1..4&y=1..3");
    await expect.soft(tile(page, "Total").getByText("111", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await hashWrites(page)).toBe(0);
  });
});

test("a drag from a line chart axis label leaves its selection unchanged", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-01..2025-01-05");
  await expect(tile(page, "Daily sales").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-01..2025-01-05");
  const a = await chartPoint(page, "Daily sales", ["2025-01-01", 8]);
  const b = await chartPoint(page, "Daily sales", ["2025-01-02", 8]);
  const start = { x: a.x - (b.x - a.x) / 2 - 10, y: a.y };
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(start.x + 2 * (b.x - a.x), start.y, { steps: 8 }); await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-01..2025-01-05");
  await expect.soft(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(await hashWrites(page)).toBe(0);
});

test.describe("editable touch selection", () => {
  test.use({ hasTouch: true });

  test("cancelled touch gestures preserve the selection and the next mark tap works", async ({ page }) => {
    await countHashWrites(page);
    await open(page, "editable-bars", "#name=B&name=C");
    const chart = "Bars";
    await expect(tile(page, chart).getByRole("img")).toBeVisible();
    await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
    await marked(page, chart, ["B", 1]).toBe(true);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    for (const cancel of ["return", "touchCancel", "second finger"]) {
      await page.evaluate(() => { location.hash = "#name=B&name=C"; });
      await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
      await page.evaluate(() => { window.rangeChanges = []; });
      const a = await chartPoint(page, chart, ["B", 1]);
      const c = await chartPoint(page, chart, ["C", 1]);
      const mid = { x: (a.x + c.x) / 2, y: a.y, id: 1 };
      const start = { x: a.x, y: a.y, id: 1 };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [mid] });
      if (cancel === "return") await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [start] });
      if (cancel === "second finger") await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [mid, { x: mid.x + 30, y: mid.y, id: 2 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: cancel === "touchCancel" ? "touchCancel" : "touchEnd", touchPoints: [] });
      await page.getByRole("heading", { name: "Editable bars" }).tap();
      await page.waitForTimeout(600); // the chart defers compatibility clicks for double-click zoom
      await expect.soft(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
      expect.soft(decodeURIComponent(await pageHash(page)), cancel).toBe("#name=B&name=C");
      expect.soft(await hashWrites(page), cancel).toBe(0);
    }
    await page.evaluate(() => { location.hash = "#name=B&name=C"; });
    await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
    const b = await chartPoint(page, chart, ["B", 1]);
    await page.touchscreen.tap(b.x, b.y);
    await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
    expect(decodeURIComponent(await pageHash(page))).toBe("#name=B");
  });

  test("pinching during an edit zooms without changing the selection or logging warnings", async ({ page }) => {
    await open(page, "editable-scatter", "#x=1..3&y=1..3");
    const messages = [];
    page.on("console", message => { if (["warning", "error"].includes(message.type())) messages.push(message.text()); });
    page.on("pageerror", error => messages.push(String(error)));
    await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
    const p1 = await chartPoint(page, "Points", [2, 2]);
    const p2 = await chartPoint(page, "Points", [1, 2]);
    const p3 = await chartPoint(page, "Points", [3, 2]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const one = { x: p1.x, y: p1.y, id: 1 }, moved = { x: (p1.x + p3.x) / 2, y: p1.y, id: 1 };
    const two = { x: p2.x, y: p2.y, id: 2 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [one] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [moved] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moved, two] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...moved, x: moved.x + 35 }, { ...two, x: two.x - 35 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.soft.poll(async () => (await chartPoint(page, "Points", [2, 2])).x, { timeout: 5000 }).not.toBe(p1.x);
    const params = new URLSearchParams((await pageHash(page)).slice(1));
    expect.soft(params.get("x")).toBe("1..3");
    expect.soft(params.get("y")).toBe("1..3");
    expect.soft(messages).toEqual([]);
  });

});

test("editable range: cancelled moves and an out-and-back leave selection intact", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = "Daily sales";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await marked(page, line, ["2025-01-04", 6]).toBe(true);
  const start = await chartPoint(page, line, ["2025-01-04", 6]);
  const end = await chartPoint(page, line, ["2025-01-06", 6]);
  await page.evaluate(() => document.addEventListener("pointerdown", event => { window.brushPointer = event.pointerId; }, true));
  for (const cancel of ["return", "escape", "pointercancel"]) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    if (cancel === "return") await page.mouse.move(start.x, start.y, { steps: 8 });
    if (cancel === "escape") await page.keyboard.press("Escape");
    if (cancel === "pointercancel") await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointercancel", { pointerId: window.brushPointer, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, bubbles: true })), end);
    await page.mouse.up();
    await page.getByRole("heading", { name: "Editable days" }).click();
    await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(decodeURIComponent(await pageHash(page)), cancel).toBe("#date=2025-01-03..2025-01-05");
    expect.soft(await hashWrites(page), cancel).toBe(0);
  }
});

for (const fixture of [{ config: "decimal-ticks", from: 0.2, to: 0.4, expected: "0.2..0.4", initial: "12" }, { config: "integer-ticks", from: 2, to: 4, expected: "2..4", initial: "11" }]) test(`a new ${fixture.config} selection uses the intended endpoints`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, fixture.config);
  await expect(tile(page, "Ticks").getByRole("img")).toBeVisible();
  await expect(tile(page, "Rows").getByText(fixture.initial, { exact: true })).toBeVisible();
  expect(await pageHash(page)).toBe("");
  await drag(page, "Ticks", [fixture.from, 5], [fixture.to, 5]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#tick=${fixture.expected}`);
  await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
});

for (const width of [1440, 390]) test(`a new large-integer selection snaps to whole rows at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, "ticks-100");
  await expect(tile(page, "Ticks").getByRole("img")).toBeVisible();
  await expect(tile(page, "Rows").getByText("101", { exact: true })).toBeVisible();
  expect(await pageHash(page)).toBe("");
  const from = await chartPoint(page, "Ticks", [1000000000000011, 50]);
  const to = await chartPoint(page, "Ticks", [1000000000000022, 50]);
  await page.mouse.move(Math.round(from.x), Math.round(from.y));
  await page.mouse.down();
  await page.mouse.move(Math.round(to.x), Math.round(to.y), { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#tick=1000000000000011..1000000000000022");
  await expect.soft(tile(page, "Rows").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
});

for (const fixture of [
  { config: "ticks-1000", initial: "1000000000000111..1000000000000226", from: 1000000000000168, to: 1000000000000188, y: 500, rows: "116", low: 1000000000000111n, width: 115n },
  { config: "ticks-50", initial: "1000000000000011..1000000000000022", from: 1000000000000016, to: 1000000000000018, y: 25, rows: "12", low: 1000000000000011n, width: 11n },
]) test(`moving ${fixture.config} large integer bounds preserves exact width`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, fixture.config, `#tick=${fixture.initial}`, true);
  await expect(tile(page, "Rows").getByText(fixture.rows, { exact: true })).toBeVisible();
  await drag(page, "Ticks", [fixture.from, fixture.y], [fixture.to, fixture.y]);
  const parts = new URLSearchParams((await pageHash(page)).slice(1)).get("tick").split("..");
  expect(parts.every(part => /^\d+$/.test(part)), "large integer endpoints remain exact integers").toBe(true);
  const bounds = parts.map(BigInt);
  expect.soft(bounds[0]).toBeGreaterThan(fixture.low);
  expect.soft(bounds[1] - bounds[0]).toBe(fixture.width);
  await expect.soft(tile(page, "Rows").getByText(fixture.rows, { exact: true })).toBeVisible({ timeout: 5000 });
});

test("a single selected bar band moves to the next band", async ({ page }) => {
  await open(page, "editable-bars", "#name=B", true);
  await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
  await drag(page, "Bars", ["B", 1], ["C", 1]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=C");
  await expect.soft(tile(page, "Total").getByText("100", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("descending date resize follows value order", async ({ page }) => {
  await open(page, "editable-days-desc", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-05", 6], ["2025-01-06", 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-06");
  await expect.soft(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("resize stops at equality rather than crossing the other bound", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-03", 6], ["2025-01-07", 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-05");
  await expect.soft(tile(page, "Sales").getByText("5", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("corner resize locks both bounds and commits them atomically", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-scatter", "#x=2..3&y=2..3", true);
  await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
  const corner = await chartPoint(page, "Points", [3, 3]);
  const inside = await chartPoint(page, "Points", [2.5, 2.5]);
  const end = await chartPoint(page, "Points", [4, 4]);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(inside.x, inside.y, { steps: 8 });
  await page.mouse.move(end.x, end.y, { steps: 8 });
  expect.soft(await hashWrites(page)).toBe(0);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..3&y=2..3");
  await expect.soft(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..4&y=2..4");
  await expect.soft(tile(page, "Total").getByText("1,110", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

for (const exit of ["escape", "pointercancel", "second contact"]) test(`${exit} cancels a visible edit and restores the authored tooltip`, async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days-body-tip", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await page.evaluate(() => document.addEventListener("pointerdown", event => { window.brushPointer = event.pointerId; }, true));
  const hover = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(hover.x, hover.y);
  await expect(page.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  const end = await chartPoint(page, "Daily sales", ["2025-01-06", 6]);
  let cdp;
  if (exit === "second contact") {
    const start = await chartPoint(page, "Daily sales", ["2025-01-04", 6]);
    cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...end, id: 1 }] });
  } else await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect(tile(page, "Daily sales").getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  if (exit === "escape") await page.keyboard.press("Escape");
  else if (exit === "pointercancel") {
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointercancel", { pointerId: window.brushPointer, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, bubbles: true })), end);
  } else {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...end, id: 1 }, { x: end.x + 30, y: end.y, id: 2 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
  if (exit !== "second contact") await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-05");
  expect.soft(await hashWrites(page)).toBe(0);
  await page.mouse.move(hover.x, hover.y);
  await expect.soft(page.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("switching tabs during an edit cancels it and restores hover", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days-tabs", "#date=2025-01-03..2025-01-05", true);
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect(tile(page, "Daily sales").getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.getByRole("tab", { name: "Detail" }).focus();
  await page.keyboard.press("Enter");
  await page.mouse.up();
  await page.getByRole("tab", { name: "Overview" }).click();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-05");
  expect.soft(await page.evaluate(() => window.rangeChanges.map(hash => Object.fromEntries(new URLSearchParams(hash.slice(1)))))).toEqual([
    { date: "2025-01-03..2025-01-05", tab: "2" },
    { date: "2025-01-03..2025-01-05" },
  ]);
  const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(point.x, point.y);
  await expect.soft(tile(page, "Daily sales").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("a lost mouse release cancels the edit and restores chart hover", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05", true);
  const chart = tile(page, "Daily sales");
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect(chart.getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, button: "none", buttons: 0 });
  await expect.soft(chart.getByText("2025-01-07", { exact: true })).toBeHidden({ timeout: 5000 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + 1, y: point.y, button: "none", buttons: 0 });
  await expect.soft(chart.getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-05");
  expect.soft(await hashWrites(page)).toBe(0);
});

test("selection guards: a drag replaces sparse categories, and a lasso selects", async ({ page }) => {
  await open(page, "hand", "#day=2025-01-15&day=2025-02-05");
  const chart = "Revenue by sales day";
  await expect(tile(page, chart).getByRole("img")).toBeVisible();
  await expect(tile(page, "Revenue").getByText("$490.00", { exact: true })).toBeVisible();
  await marked(page, chart, ["2025-01-15", 350]).toBe(true);
  await drag(page, chart, ["2025-01-15", 350], ["2025-01-25", 350], { pad: 3 });
  await expect(tile(page, "Revenue").getByText("$400.00", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(chips(page)).toHaveText(["day: 2025-01-15×", "day: 2025-01-25×"]);
  await open(page, "lasso-keys");
  await expect(tile(page, "Big ids").getByRole("img")).toBeVisible();
  await expect(tile(page, "Big").getByText("2", { exact: true })).toBeVisible();
  await lassoAround(page, "Big ids", [[1.9, 2.3], [2.1, 2.3], [2.1, 1.7], [1.9, 1.7]]);
  await expect(tile(page, "Big").getByText("1", { exact: true })).toBeVisible();
});

test("editable range: dragging outside the span replaces it", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  await expect(tile(page, "Daily sales").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await marked(page, "Daily sales", ["2025-01-04", 6]).toBe(true);
  await drag(page, "Daily sales", ["2025-01-07", 6], ["2025-01-09", 6]);
  await expect(tile(page, "Sales").getByText("24", { exact: true })).toBeVisible({ timeout: 5000 });
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-07..2025-01-09");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});
