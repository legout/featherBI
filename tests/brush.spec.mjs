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
  fs.writeFileSync(path.join(tmp, "editable-days-free.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("preset: line, title: Daily sales, brush: date, sql:", "title: Daily sales, select: {x: date}, option: {tooltip: {className: custom-tip}, xAxis: {type: category}, series: {type: line}}, bind: {x: x, y: y}, sql:"));
  fs.writeFileSync(path.join(tmp, "editable-days-desc.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("ORDER BY 1\"", "ORDER BY 1 DESC\""));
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
  fs.writeFileSync(path.join(tmp, "editable-days-30.yaml"), fs.readFileSync(path.join(tmp, "editable-days.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)"));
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
  for (const design of ["classic-bi", "market-desk", "timetable-board", "visible-grid", "report", "explorer"]) fs.writeFileSync(path.join(tmp, `editable-scatter-${design}.yaml`), `design: ${design}\n${fs.readFileSync(path.join(tmp, "editable-scatter.yaml"), "utf8")}`);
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
  fs.writeFileSync(path.join(tmp, "editable-bars-null.yaml"), fs.readFileSync(path.join(tmp, "editable-bars.yaml"), "utf8").replace("(4, 4, 'D', 1000)", "(4, 4, 'D', 1000), (5, 5, NULL, 7)"));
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
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
async function open(page, config, hash = "") {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: "reduce" }); // no draw-in animation: a point is where the chart reports it
  await page.goto(built(config) + hash);
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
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
  await min.fill("2025-01-05");
  await max.fill("2025-01-08");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(sales.getByText("26", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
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
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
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
  await page.keyboard.press("Control+A");
  await page.keyboard.type((await min.getAttribute("type")) === "date" ? "01052025" : "2025-01-05");
  await reach(max);
  await page.keyboard.press("Control+A");
  await page.keyboard.type((await max.getAttribute("type")) === "date" ? "01082025" : "2025-01-08");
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
  if (await max.evaluate(node => node.tagName === "SELECT")) await max.selectOption({ label: "D" });
  else await max.fill("D");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.soft(tile(page, "Total").getByText("1,110", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("a text category selection remains editable with a missing category", async ({ page }) => {
  await open(page, "editable-bars-null", "#name=B");
  const chart = tile(page, "Bars");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#name=B");
  await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled();
  await drag(page, "Bars", ["B", 1], ["C", 1]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=C");
  await expect.soft(tile(page, "Total").getByText("100", { exact: true })).toBeVisible({ timeout: 5000 });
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

test("selection form does not overwrite a newer external filter", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const chart = tile(page, "Daily sales");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  await edit.click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await page.evaluate(() => { location.hash = "date=2025-01-08..2025-01-09"; });
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
  if (await form.isVisible()) {
    await expect(form.getByLabel("date minimum", { exact: true })).toHaveValue("2025-01-08");
    await expect(form.getByLabel("date maximum", { exact: true })).toHaveValue("2025-01-09");
    await form.getByRole("button", { name: "Apply", exact: true }).click();
  }
  await expect.soft(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-08..2025-01-09");
  expect.soft(await hashWrites(page)).toBe(0);

  await open(page, "editable-regions", "#name=B&name=C&name=D");
  const bars = tile(page, "Bars");
  await expect(bars.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("9", { exact: true })).toBeVisible();
  await bars.getByRole("button", { name: "Edit selection", exact: true }).click();
  const categoryForm = bars.getByRole("group", { name: "Edit selection", exact: true });
  const maximum = categoryForm.getByLabel("name maximum", { exact: true });
  const selected = () => maximum.evaluate(node => node.tagName === "SELECT" ? node.selectedOptions[0]?.label : node.value);
  expect(await selected()).toBe("D");
  await page.evaluate(() => { location.hash = "#name=B&name=C&name=D&region=NL"; });
  await expect.poll(async () => chartPoint(page, "Bars", ["D", 1]).then(p => Number.isFinite(p.x)), { timeout: 5000 }).toBe(false);
  if (await categoryForm.isVisible()) {
    expect.soft(await selected()).not.toBe("D");
    await categoryForm.getByRole("button", { name: "Apply", exact: true }).click();
    expect.soft(new URLSearchParams((await pageHash(page)).slice(1)).getAll("name")).not.toContain("D");
  }
});

test("an open selection form never applies a category a newer filter removed", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-regions", "#name=B");
  const bars = tile(page, "Bars");
  await expect(bars.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await bars.getByRole("button", { name: "Edit selection", exact: true }).click();
  const form = bars.getByRole("group", { name: "Edit selection", exact: true });
  await form.getByLabel("name maximum", { exact: true }).selectOption({ label: "D" });
  await page.evaluate(() => { location.hash = "#name=B&region=NL"; });
  await expect.poll(async () => chartPoint(page, "Bars", ["D", 1]).then(p => Number.isFinite(p.x)), { timeout: 5000 }).toBe(false);
  if (await form.isVisible()) await form.getByRole("button", { name: "Apply", exact: true }).click();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=B&region=NL");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("report printing hides the entire selection form but keeps the chart", async ({ page }) => {
  await open(page, "editable-scatter-report", "#x=1..2&y=1..2");
  const chart = tile(page, "Points");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
  await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
  const form = chart.getByRole("group", { name: "Edit selection", exact: true });
  await expect(form.getByLabel("x minimum", { exact: true })).toBeVisible();
  await form.getByLabel("x minimum", { exact: true }).fill("1.5");
  await form.getByLabel("x maximum", { exact: true }).fill("0");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  const invalid = form.locator('[aria-invalid="true"]').first();
  await expect(invalid).toBeVisible({ timeout: 5000 });
  const ids = await invalid.getAttribute("aria-errormessage") || await invalid.getAttribute("aria-describedby");
  expect(ids).toBeTruthy();
  const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
  await expect(message).toBeVisible({ timeout: 5000 });
  await page.emulateMedia({ media: "print" });
  for (const axis of ["x", "y"]) for (const bound of ["minimum", "maximum"]) {
    await expect.soft(form.getByLabel(`${axis} ${bound}`, { exact: true })).toBeHidden({ timeout: 5000 });
    await expect.soft(form.getByText(`${axis} ${bound}`, { exact: true })).toBeHidden({ timeout: 5000 });
  }
  await expect.soft(message).toBeHidden({ timeout: 5000 });
  await expect.soft(chart.getByRole("img")).toBeVisible({ timeout: 5000 });
});

for (const design of ["classic-bi", "market-desk", "timetable-board", "visible-grid", "report", "explorer"]) {
  test(`${design} empty and refused selection fields have visible boundaries in light and dark`, async ({ page }) => {
    await open(page, `editable-scatter-${design}`, "#x=1..2&y=1..2");
    const chart = tile(page, "Points");
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
    for (const scheme of ["light", "dark"]) {
      const dark = page.getByRole("checkbox", { name: "Dark theme" });
      if (scheme === "dark") await dark.check();
      await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
      const form = chart.getByRole("group", { name: "Edit selection", exact: true });
      const field = form.getByLabel("x maximum", { exact: true });
      await expect(field).toHaveValue("2", { timeout: 5000 });
      await field.fill("");
      await page.keyboard.press("Tab");
      const boundaryContrast = () => field.evaluate(node => {
        // Adapted from the canvas compositing contrast helper in pivot-table.spec.mjs.
        const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
        const context = canvas.getContext("2d");
        const backgrounds = [];
        for (let element = node; element; element = element.parentElement) backgrounds.unshift(getComputedStyle(element).backgroundColor);
        const luminance = colors => {
          context.clearRect(0, 0, 1, 1);
          for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        };
        const surface = luminance(backgrounds.slice(0, -1));
        const field = luminance(backgrounds);
        const style = getComputedStyle(node);
        const border = luminance([...backgrounds, style.borderTopColor]);
        const contrast = value => (Math.max(surface, value) + 0.05) / (Math.min(surface, value) + 0.05);
        const borderVisible = parseFloat(style.borderTopWidth) > 0 && !["none", "hidden"].includes(style.borderTopStyle);
        return Math.max(contrast(field), borderVisible ? contrast(border) : 1);
      });
      expect.soft(await boundaryContrast(), `${design} ${scheme} empty`).toBeGreaterThanOrEqual(3);
      await form.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(field).toHaveAttribute("aria-invalid", "true", { timeout: 5000 });
      const ids = await field.getAttribute("aria-errormessage") || await field.getAttribute("aria-describedby");
      expect(ids).toBeTruthy();
      const message = page.locator(`[id="${ids.trim().split(/\s+/)[0]}"]`);
      await expect.soft(message).toBeVisible({ timeout: 5000 });
      await page.keyboard.press("Tab");
      expect.soft(await boundaryContrast(), `${design} ${scheme} refused`).toBeGreaterThanOrEqual(3);
      await expect.soft(message).toBeVisible({ timeout: 5000 });
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  });
}

test("German selection editor remains usable at narrow width and doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "hand-de", "#date=2025-02-01..2025-02-28");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const chart = tile(page, "Revenue by day and region");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Orders").getByText("4", { exact: true })).toBeVisible();
  const edit = chart.getByRole("button", { name: "Auswahl bearbeiten", exact: true });
  await expect(edit).toBeVisible({ timeout: 5000 });
  await edit.click();
  const form = chart.getByRole("group", { name: "Auswahl bearbeiten", exact: true });
  for (const control of [form.getByLabel("date Minimum", { exact: true }), form.getByLabel("date Maximum", { exact: true }), form.getByRole("button", { name: "Anwenden", exact: true }), form.getByRole("button", { name: "Abbrechen", exact: true })]) {
    await expect.soft(control).toBeVisible();
    await control.focus();
    await expect.soft(control).toBeFocused();
    const box = await control.boundingBox();
    expect.soft(box.x).toBeGreaterThanOrEqual(0);
    expect.soft(box.x + box.width).toBeLessThanOrEqual(320);
  }
  for (const bound of ["Minimum", "Maximum"]) {
    const field = form.getByLabel(`date ${bound}`, { exact: true });
    const widths = await field.evaluate(node => {
      const clone = node.cloneNode();
      Object.assign(clone.style, { position: "absolute", visibility: "hidden", width: "max-content", minWidth: "0", maxWidth: "none" });
      node.parentElement.append(clone);
      const style = getComputedStyle(node);
      const chrome = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const result = { available: node.getBoundingClientRect().width - chrome, needed: clone.getBoundingClientRect().width - chrome };
      clone.remove();
      return result;
    });
    expect.soft(widths.available, `${bound}: ${JSON.stringify(widths)}`).toBeGreaterThanOrEqual(widths.needed);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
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
    await expect.soft(control).toBeFocused({ timeout: 5000 });
    const box = await control.boundingBox();
    expect.soft(box.x).toBeGreaterThanOrEqual(0);
    expect.soft(box.x + box.width).toBeLessThanOrEqual(320);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

for (const fixture of [
  { file: "counters", chart: "Upper counter", kpi: "Reading", initial: "11", filter: "counter", exact: "9007199254740993", lower: "9007199254740992", after: "18" },
  { file: "float-brush", chart: "Tick", kpi: "Rows", initial: "1", filter: "tick", exact: "1000000000000000128", lower: "1000000000000000000", after: "1" },
]) {
  test(`selection form preserves exact ${fixture.filter} bounds`, async ({ page }) => {
    await countHashWrites(page);
    await open(page, fixture.file, `#${fixture.filter}=${fixture.exact}..${fixture.exact}`);
    const chart = tile(page, fixture.chart);
    await expect(chart.getByRole("img")).toBeVisible();
    await expect(tile(page, fixture.kpi).getByText(fixture.initial, { exact: true })).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeVisible({ timeout: 5000 });
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await edit.click();
    await expect(form.getByLabel(`${fixture.filter} minimum`, { exact: true })).toHaveValue(fixture.exact);
    await expect(form.getByLabel(`${fixture.filter} maximum`, { exact: true })).toHaveValue(fixture.exact);
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    expect.soft(await hashWrites(page)).toBe(0);
    expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#${fixture.filter}=${fixture.exact}..${fixture.exact}`);
    await edit.click();
    await form.getByLabel(`${fixture.filter} minimum`, { exact: true }).fill(fixture.lower);
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect.soft(tile(page, fixture.kpi).getByText(fixture.after, { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#${fixture.filter}=${fixture.lower}..${fixture.exact}`);
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
}

for (const fixture of [
  { config: "editable-days-mixed", title: "Daily sales", total: "Sales", initial: "#date=2025-01-03..2025-01-05", start: "2025-01-04", end: "2025-01-06" },
  { config: "mixed-numbers", title: "Numbers", total: "Total", initial: "#tick=3..5", start: 4, end: 6 },
]) test(`nonmonotonic ${fixture.title} axis starts a new selection instead of editing`, async ({ page }) => {
  await open(page, fixture.config, fixture.initial);
  const chart = tile(page, fixture.title);
  await expect(tile(page, fixture.total).getByText("12", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(fixture.initial);
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect.soft(edit).toBeDisabled({ timeout: 5000 });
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

for (const [order, initial] of [["mixed", "130"], ["ascending", "90"]]) for (const width of [1440, 390]) test(`numeric ${order} categories with a missing value cannot be edited at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, `null-numbers-${order}`, "#tick=1..2");
  const chart = tile(page, "Numbers"), total = tile(page, "Total");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(total.getByText(initial, { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#tick=1..2");
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect.soft(edit).toBeDisabled({ timeout: 5000 });
  const one = await chartPoint(page, "Numbers", [1, 30]);
  const two = await chartPoint(page, "Numbers", [2, 30]);
  const pitch = two.x - one.x;
  const interior = { x: one.x - pitch / 2, y: one.y };
  await page.mouse.move(interior.x, interior.y);
  expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, interior)).not.toMatch(/move|resize/);
  const from = { x: one.x + pitch / 2, y: one.y };
  await page.mouse.move(from.x, from.y);
  const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, from);
  expect.soft(cursor).not.toMatch(/move|resize/);
  await page.mouse.down();
  await page.mouse.move(from.x + pitch * 2, from.y, { steps: 8 });
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).not.toContain("NaN");
  await expect.soft(total.getByText(/^[\d,]+$/, { exact: true })).toBeVisible({ timeout: 5000 });
});

test("a date category selection with a missing value cannot be edited", async ({ page }) => {
  await open(page, "null-dates", "#date=2025-01-01..2025-01-02");
  const chart = tile(page, "Dates");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("90", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-01..2025-01-02");
  const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
  if (await edit.count()) await expect.soft(edit).toBeDisabled({ timeout: 5000 });
  const point = await chartPoint(page, "Dates", ["2025-01-02", 30]);
  await page.mouse.move(point.x, point.y);
  expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, point)).not.toMatch(/move|resize/);
  await drag(page, "Dates", ["2025-01-02", 30], ["2025-01-03", 30]);
  expect.soft(decodeURIComponent(await pageHash(page))).not.toContain("NaN");
  await expect.soft(tile(page, "Total").getByText(/^[\d,]+$/, { exact: true })).toBeVisible({ timeout: 5000 });
});

for (const fixture of [
  { name: "small", initial: "2e-16..4e-16", from: 3e-16, to: 4e-16, expected: "3e-16..5e-16" },
  { name: "large", initial: "1000000000000.002..1000000000000.004", from: 1000000000000.003, to: 1000000000000.004, expected: "1000000000000.003..1000000000000.005" },
  { name: "tiny", initial: "2e-102..4e-102", from: 3e-102, to: 4e-102, expected: "3e-102..5e-102" },
]) test(`moving ${fixture.name} numeric steps preserves the range`, async ({ page }) => {
  await countHashWrites(page);
  await open(page, `step-${fixture.name}`, `#tick=${fixture.initial}`);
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
  await open(page, "decimal-ticks", "#tick=0.4..0.6");
  await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#tick=0.4..0.6");
  await drag(page, "Ticks", [0.5, 5], [0.7, 5]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#tick=0.6..0.8");
  await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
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

test("editable range: moving a date span previews without filtering and commits once", async ({ page }) => {
  await countHashWrites(page);
  const errors = await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = "Daily sales";
  const check = expect.configure({ timeout: 5000 });
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await check(select(page, line)).toHaveAttribute("aria-pressed", "true");
  await marked(page, line, ["2025-01-01", 1]).toBe(true);
  await marked(page, line, ["2025-01-10", 10]).toBe(true);
  const initial = decodeURIComponent(await pageHash(page));
  await drag(page, line, ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await check(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(initial);
  await expect.soft(tile(page, line).getByText(/2025-01-05|01\/05\/2025|Jan(?:uary)? 5,? 2025/)).toBeVisible({ timeout: 5000 });
  await expect.soft(tile(page, line).getByText(/2025-01-07|01\/07\/2025|Jan(?:uary)? 7,? 2025/)).toBeVisible({ timeout: 5000 });
  await page.mouse.up();
  await expect.soft(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-07");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  await marked(page, line, ["2025-01-01", 1]).toBe(true);
  await marked(page, line, ["2025-01-10", 10]).toBe(true);
  expect(errors).toEqual([]);
});

test("switching dashboard tabs during an edit cancels it and restores hover", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days-tabs", "#date=2025-01-03..2025-01-05");
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, "Daily sales", ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await expect(tile(page, "Daily sales").getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.getByRole("tab", { name: "Detail" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Detail" })).toHaveAttribute("aria-selected", "true", { timeout: 5000 });
  await page.mouse.up();
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
  await page.mouse.move(point.x, point.y);
  await expect.soft(tile(page, "Daily sales").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(new URLSearchParams((await pageHash(page)).slice(1)).get("date")).toBe("2025-01-03..2025-01-05");
  const dates = await page.evaluate(() => window.rangeChanges.map(hash => new URLSearchParams(hash.slice(1)).get("date")));
  expect.soft(dates.every(date => date === "2025-01-03..2025-01-05")).toBe(true);
});

test("a lost mouse release cancels the edit and restores chart hover", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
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

for (const config of ["editable-days", "editable-days-free"]) test(`held selection preview endpoints are not covered by a ${config === "editable-days" ? "preset" : "custom-class"} tooltip`, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, config, "#date=2025-01-03..2025-01-05");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(tile(page, "Daily sales").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-05");
  await drag(page, "Daily sales", ["2025-01-04", 9.5], ["2025-01-06", 9.5], { release: false });
  const chart = tile(page, "Daily sales");
  const tooltip = chart.getByText("2025-01-06", { exact: true });
  for (const date of ["2025-01-05", "2025-01-07"]) {
    const endpoint = chart.getByText(date);
    await expect(endpoint).toBeVisible({ timeout: 5000 });
    const tooltipAbove = await endpoint.evaluate((node, date) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let text;
      while ((text = walker.nextNode()) && !text.data.includes(date)) {}
      if (!text) throw new Error(`Missing preview endpoint ${date}`);
      const range = document.createRange(), start = text.data.indexOf(date);
      range.setStart(text, start);
      range.setEnd(text, start + date.length);
      const box = range.getBoundingClientRect();
      return document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2).some(element => element.textContent.trim() === "2025-01-06");
    }, date);
    expect.soft(tooltipAbove, date).toBe(false);
    if (config === "editable-days-free") {
      const overlap = await endpoint.evaluate((node, date) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let text;
        while ((text = walker.nextNode()) && !text.data.includes(date)) {}
        const range = document.createRange(), start = text.data.indexOf(date);
        range.setStart(text, start); range.setEnd(text, start + date.length);
        const a = range.getBoundingClientRect(), tip = node.closest('[role="group"]').querySelector('.custom-tip');
        const b = tip.getBoundingClientRect(), style = getComputedStyle(tip);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      }, date);
      expect.soft(overlap, date).toBe(false);
    }
  }
  // ECharts' tooltip can have pointer-events: none and be absent from elementsFromPoint.
  if (config === "editable-days") await expect.soft(tooltip).toBeHidden({ timeout: 5000 });
  await page.mouse.up();
  if (config === "editable-days-free") {
    const point = await chartPoint(page, "Daily sales", ["2025-01-08", 8]);
    await page.mouse.move(point.x, point.y);
    await expect.soft(chart.locator(".custom-tip").getByText("2025-01-08", { exact: true })).toBeVisible({ timeout: 5000 });
  }
});

for (const fixture of [{ width: 320, size: "200%", config: "editable-days", first: 9, last: 10, total: "19" }, { width: 390, size: "100%", config: "editable-days-30", first: 29, last: 30, total: "59" }, { width: 1440, size: "100%", config: "editable-days-30", first: 29, last: 30, total: "59" }]) {
  test(`visible right grip resizes an edge selection at ${fixture.width}px`, async ({ page }) => {
    await page.setViewportSize({ width: fixture.width, height: 900 });
    const date = day => `2025-01-${String(day).padStart(2, "0")}`;
    await open(page, fixture.config, `#date=${date(fixture.first)}..${date(fixture.last)}`);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fixture.size);
    const chart = tile(page, "Daily sales");
    await expect(tile(page, "Sales").getByText(fixture.total, { exact: true })).toBeVisible();
    const last = await chartPoint(page, "Daily sales", [date(fixture.last), fixture.last]);
    const previous = await chartPoint(page, "Daily sales", [date(fixture.first), fixture.first]);
    const grips = await chart.locator("i").evaluateAll(nodes => nodes.map(node => {
      const r = node.getBoundingClientRect(), s = getComputedStyle(node);
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: s.visibility === "visible" };
    }).filter(r => r.visible && r.width > 0 && r.height > r.width));
    const rightGrips = grips.filter(grip => Math.abs(grip.x - last.x) < Math.abs(grip.x - previous.x));
    expect(rightGrips).toHaveLength(1);
    const [grip] = rightGrips;
    const press = { x: grip.x + grip.width / 2 - 1, y: grip.y };
    await page.mouse.move(press.x, press.y);
    const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, press);
    await page.mouse.down();
    await page.mouse.move(press.x - (last.x - previous.x), press.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(cursor).toMatch(/resize/);
    await expect.soft(tile(page, "Sales").getByText(String(fixture.first), { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#date=${date(fixture.first)}..${date(fixture.first)}`);
  });
}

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

test("a clipped selection edge agrees with its visible grip", async ({ page }) => {
  await open(page, "editable-scatter", "#x=1..3&y=1..3&zoom=tile-2:2..4");
  const chart = tile(page, "Points");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toContain("zoom=tile-2:2..4");
  const bottom = await chartPoint(page, "Points", [2, 2]);
  const top = await chartPoint(page, "Points", [2, 3]);
  const point = { x: bottom.x + 2, y: (bottom.y + top.y) / 2 };
  const hasGrip = await chart.locator("i").evaluateAll((nodes, p) => nodes.some(node => {
    const r = node.getBoundingClientRect(), style = getComputedStyle(node);
    return r.width > 0 && r.height > r.width && style.visibility === "visible" && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  }), point);
  await page.mouse.move(point.x, point.y);
  const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, point);
  await page.mouse.down();
  await page.mouse.move(point.x + 34, point.y, { steps: 8 });
  await page.mouse.up();
  const params = new URLSearchParams((await pageHash(page)).slice(1));
  const [low, high] = params.get("x").split("..").map(Number);
  expect.soft(low).toBeGreaterThan(1);
  expect.soft(params.get("y")).toBe("1..3");
  if (cursor === "move") {
    expect.soft(hasGrip, "a move cursor must not be shown on a visible resize grip").toBe(false);
    expect.soft(high - low).toBeCloseTo(2, 8);
  } else {
    expect.soft(cursor).toMatch(/resize/);
    expect.soft(high).toBe(3);
  }
});

test("editable rectangle: moving and resizing a corner commits both ranges together", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-scatter", "#x=1..2&y=1..2");
  const chart = "Points";
  await expect(tile(page, chart).getByRole("img")).toBeVisible();
  await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
  await marked(page, chart, [1, 1]).toBe(true);
  await tile(page, "Total").evaluate(node => {
    window.totalValues = [];
    new MutationObserver(() => window.totalValues.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
  });
  await drag(page, chart, [1.5, 1.5], [2.5, 2.5], { release: false });
  await expect.soft(tile(page, "Total").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(await hashWrites(page)).toBe(0);
  await page.mouse.up();
  await expect.soft(tile(page, "Total").getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..3&y=2..3");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  const values = await page.evaluate(() => window.totalValues);
  expect.soft(values.every(value => { const numbers = value.match(/[\d,]+/g) || []; return numbers.every(number => ["11", "110"].includes(number)); })).toBe(true);
  await page.evaluate(() => { location.hash = "#x=2..3&y=2..3"; });
  await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.evaluate(() => { window.rangeChanges = []; });
  await drag(page, chart, [3, 3], [4, 4]);
  await expect.soft(tile(page, "Total").getByText("1,110", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#x=2..4&y=2..4");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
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
    for (const cancel of ["return", "touchCancel", "second finger", "second finger on header"]) {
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
      if (cancel === "second finger on header") {
        const heading = await page.getByRole("heading", { name: "Editable bars" }).boundingBox();
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [mid, { x: heading.x + heading.width / 2, y: heading.y + heading.height / 2, id: 2 }] });
      }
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

  test("one finger moves a category span by one category", async ({ page }) => {
    await countHashWrites(page);
    await open(page, "editable-bars", "#name=B&name=C");
    const chart = "Bars";
    await expect(tile(page, chart).getByRole("img")).toBeVisible();
    await expect(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
    await marked(page, chart, ["B", 1]).toBe(true);
    const b = await chartPoint(page, chart, ["B", 1]);
    const c = await chartPoint(page, chart, ["C", 1]);
    const d = await chartPoint(page, chart, ["D", 1]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: (b.x + c.x) / 2, y: b.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: (c.x + d.x) / 2, y: b.y }] });
    await expect.soft(tile(page, "Total").getByText("110", { exact: true })).toBeVisible();
    expect.soft(await hashWrites(page)).toBe(0);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.soft(tile(page, "Total").getByText("1,100", { exact: true })).toBeVisible();
    expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=C&name=D");
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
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

test("editable range: moving at the boundary keeps width and resizing cannot cross", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-08..2025-01-09");
  const line = "Daily sales";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
  await marked(page, line, ["2025-01-08", 6]).toBe(true);
  const eight = await chartPoint(page, line, ["2025-01-08", 6]);
  const nine = await chartPoint(page, line, ["2025-01-09", 6]);
  const ten = await chartPoint(page, line, ["2025-01-10", 6]);
  await page.mouse.move((eight.x + nine.x) / 2, eight.y);
  await page.mouse.down();
  await page.mouse.move(ten.x, ten.y, { steps: 8 });
  await page.mouse.up();
  await expect.soft(tile(page, "Sales").getByText("19", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-09..2025-01-10");
  await page.evaluate(() => { location.hash = "#date=2025-01-03..2025-01-05"; });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.evaluate(() => { window.rangeChanges = []; });
  await drag(page, line, ["2025-01-03", 6], ["2025-01-07", 6]);
  await expect.soft(tile(page, "Sales").getByText("5", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-05");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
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

test("moving large integer bounds preserves their exact width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "ticks-1000", "#tick=1000000000000111..1000000000000226");
  await expect(tile(page, "Ticks").getByRole("img")).toBeVisible();
  await expect(tile(page, "Rows").getByText("116", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#tick=1000000000000111..1000000000000226");
  await drag(page, "Ticks", [1000000000000168, 500], [1000000000000188, 500]);
  const bounds = new URLSearchParams((await pageHash(page)).slice(1)).get("tick").split("..").map(BigInt);
  expect.soft(bounds[0]).toBeGreaterThan(1000000000000111n);
  expect.soft(bounds[1] - bounds[0]).toBe(115n);
});

test("a short large-integer interval can be edited", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "ticks-50", "#tick=1000000000000011..1000000000000022");
  await expect(tile(page, "Ticks").getByRole("img")).toBeVisible();
  await expect(tile(page, "Rows").getByText("12", { exact: true })).toBeVisible();
  await expect(tile(page, "Ticks").getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled({ timeout: 5000 });
  await drag(page, "Ticks", [1000000000000016, 25], [1000000000000018, 25]);
  const bounds = new URLSearchParams((await pageHash(page)).slice(1)).get("tick").split("..").map(BigInt);
  expect.soft(bounds[0]).toBeGreaterThan(1000000000000011n);
  expect.soft(bounds[1] - bounds[0]).toBe(11n);
});

for (const { width, size, last } of [{ width: 1440, size: "100%", last: 10 }, { width: 390, size: "100%", last: 30 }, { width: 320, size: "200%", last: 10 }]) test(`a single day at the plot edge moves without growing at ${width}px`, async ({ page }) => {
  const date = day => `2025-01-${String(day).padStart(2, "0")}`;
  await page.setViewportSize({ width, height: 900 });
  await open(page, last === 30 ? "editable-days-30" : "editable-days", `#date=${date(last)}..${date(last)}`);
  await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
  await expect(tile(page, "Daily sales").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText(String(last), { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe(`#date=${date(last)}..${date(last)}`);
  await drag(page, "Daily sales", [date(last), 6], [date(last - 1), 6]);
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(`#date=${date(last - 1)}..${date(last - 1)}`);
  await expect.soft(tile(page, "Sales").getByText(String(last - 1), { exact: true })).toBeVisible({ timeout: 5000 });
});

test("a single selected bar band moves to the next band", async ({ page }) => {
  await open(page, "editable-bars", "#name=B");
  await expect(tile(page, "Total").getByText("10", { exact: true })).toBeVisible();
  await drag(page, "Bars", ["B", 1], ["C", 1]);
  await expect.soft(tile(page, "Total").getByText("100", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=C");
});

test("descending dates move in chronological order", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days-desc", "#date=2025-01-03..2025-01-05");
  const line = "Daily sales";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await drag(page, line, ["2025-01-04", 6], ["2025-01-05", 6]);
  await expect.soft(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-04..2025-01-06");
  await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  await page.evaluate(() => { location.hash = "#date=2025-01-03..2025-01-05"; });
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  await drag(page, line, ["2025-01-05", 6], ["2025-01-06", 6]);
  await expect.soft(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-06");
});

test("descending numeric categories move and resize in value order", async ({ page }) => {
  await open(page, "descending-numbers", "#tick=3..5");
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
  await open(page, "hand", "#date=2025-02-20..2025-02-28");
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
  await open(page, "hand", "#day=2025-01-15&day=2025-01-25&day=2025-02-05");
  const chart = "Revenue by sales day";
  await expect(tile(page, chart).getByRole("img")).toBeVisible();
  await expect(tile(page, "Revenue").getByText("$740.00", { exact: true })).toBeVisible();
  await marked(page, chart, ["2025-01-25", 350]).toBe(true);
  await drag(page, chart, ["2025-01-25", 350], ["2025-02-05", 350]);
  await expect.soft(tile(page, "Revenue").getByText("$770.00", { exact: true })).toBeVisible({ timeout: 5000 });
  await expect.soft(chips(page)).toHaveText(["day: 2025-01-25×", "day: 2025-02-05×", "day: 2025-02-15×"], { timeout: 5000 });
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("selection guards: sparse categories replace and lasso has no editor", async ({ page }) => {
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
  await expect(tile(page, "Big ids").getByRole("button", { name: "Edit selection", exact: true })).toHaveCount(0);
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

test("editable range: a newer external filter wins over a held move", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = "Daily sales";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await marked(page, line, ["2025-01-04", 6]).toBe(true);
  await drag(page, line, ["2025-01-04", 6], ["2025-01-06", 6], { release: false });
  await page.evaluate(() => { location.hash = "#date=2025-01-08..2025-01-09"; });
  await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
  await page.mouse.up();
  await page.getByRole("heading", { name: "Editable days" }).click();
  await expect.soft(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-08..2025-01-09");
  expect(await hashWrites(page)).toBe(0);

  await open(page, "editable-regions", "#name=B");
  await expect(tile(page, "Bars").getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible();
  await drag(page, "Bars", ["B", 1], ["D", 1], { release: false });
  await page.evaluate(() => { location.hash = "#name=B&region=NL"; });
  await expect.poll(async () => chartPoint(page, "Bars", ["D", 1]).then(p => Number.isFinite(p.x)), { timeout: 5000 }).toBe(false);
  await page.mouse.up();
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#name=B&region=NL");
  expect.soft(await hashWrites(page)).toBe(0);
  await expect.soft(tile(page, "Sales").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
});

test("editable range: escape cancels a resize and release commits the next resize", async ({ page }) => {
  await countHashWrites(page);
  await open(page, "editable-days", "#date=2025-01-03..2025-01-05");
  const line = "Daily sales";
  await expect(tile(page, line).getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
  await marked(page, line, ["2025-01-04", 6]).toBe(true);
  const initial = decodeURIComponent(await pageHash(page));
  await drag(page, line, ["2025-01-05", 6], ["2025-01-07", 6], { release: false });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe(initial);
  expect.soft(await hashWrites(page)).toBe(0);
  await drag(page, line, ["2025-01-05", 6], ["2025-01-07", 6]);
  await expect.soft(tile(page, "Sales").getByText("25", { exact: true })).toBeVisible({ timeout: 5000 });
  expect.soft(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-03..2025-01-07");
  await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
});

test("editable range: the endpoint form applies an inclusive date interval", async ({ page }) => {
  const errors = await open(page, "editable-days", "#date=2025-01-05..2025-01-07");
  const check = expect.configure({ timeout: 5000 });
  const line = tile(page, "Daily sales");
  await expect(line.getByRole("img")).toBeVisible();
  await expect(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
  await check(select(page, "Daily sales")).toHaveAttribute("aria-pressed", "true");
  await marked(page, "Daily sales", ["2025-01-01", 1]).toBe(true);
  await marked(page, "Daily sales", ["2025-01-10", 10]).toBe(true);
  const edit = line.getByRole("button", { name: "Edit selection", exact: true });
  await check(edit).toBeVisible();
  await edit.click();
  const form = line.getByRole("group", { name: "Edit selection", exact: true });
  await form.getByLabel("date minimum", { exact: true }).fill("2025-01-05");
  await form.getByLabel("date maximum", { exact: true }).fill("2025-01-08");
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await check(tile(page, "Sales").getByText("26", { exact: true })).toBeVisible();
  expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-08");
  expect(errors).toEqual([]);
});
