// Spec 0008 §3, §4 and acceptance 5–6: real CLI builds over file://, driven through the chart toolbar and pointer gestures.
// Zoom is view metadata: the hand fixture's $2,260.50 KPI and filter hash remain independent.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { countHashWrites, hashWrites, pageHash } from "./hash-writes.mjs";
import { sliderOutline } from "./slider-outline.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

async function countWorkerMessages(page) {
  await page.addInitScript(() => {
    window.zoomWorkerMessages = 0;
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      window.zoomWorkerMessages++;
      return postMessage.apply(this, args);
    };
  });
}

let tmp;

test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zoom-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.copyFileSync(`${root}fixtures/hand/targets.xlsx`, path.join(tmp, "targets.xlsx"));
  fs.copyFileSync(`${root}fixtures/hand/acceptance.yaml`, path.join(tmp, "acceptance.yaml"));
  fs.copyFileSync(`${root}fixtures/hand/sections.yaml`, path.join(tmp, "sections.yaml"));
  const brush = fs.readFileSync(`${root}fixtures/hand/brush.yaml`, "utf8");
  fs.writeFileSync(path.join(tmp, "hand.yaml"), brush);
  const plain = brush.replace(/^    brush:.*\n/gm, "");
  if (plain.includes("brush:")) throw new Error("the hand brush fixture no longer has the brush keys this test removes");
  fs.writeFileSync(path.join(tmp, "plain.yaml"), plain.replace("    title: Daily revenue\n", "    title: Daily revenue\n    id: daily\n"));
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/selection/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  const selection = fs.readFileSync(`${root}examples/selection/dashboard.yaml`, "utf8").split("tiles:\n")[0];
  fs.writeFileSync(path.join(tmp, "sync.yaml"), selection + `tiles:
  - { type: kpi, title: Readings, sql: "SELECT COUNT(*) AS value FROM observations WHERE {{filters:observations}}" }
  - type: echarts
    preset: line
    id: temperatures
    title: Daily temperatures
    zoom: {sync: days}
    sql: "SELECT day AS x, AVG(temp_c) AS y FROM observations WHERE {{filters:observations}} GROUP BY 1 ORDER BY 1"
  - type: echarts
    preset: line
    id: rainfall
    title: Daily rainfall
    zoom: {sync: days}
    sql: "SELECT day AS x, AVG(precip_mm) AS y FROM observations WHERE {{filters:observations}} GROUP BY 1 ORDER BY 1"
`);
  // Every day keeps its symbol: on a dense axis ECharts thins the symbols by label spacing, which depends on the system
  // font (macOS shows 9 of the 90), and a thinned day has no element to click (issue #341).
  const click = plain.replace("    preset: line\n    title: Daily revenue\n", "    preset: line\n    title: Daily revenue\n    click: day\n    exclude: [day, date]\n    option: {series: [{showAllSymbol: true}]}\n");
  if (!click.includes("click: day")) throw new Error("the hand fixture no longer has the line this test configures");
  fs.writeFileSync(path.join(tmp, "click.yaml"), click);
  // The same line without the fixture's symbol override: ECharts thins the symbols of a dense axis (issue #344).
  fs.writeFileSync(path.join(tmp, "dense.yaml"), click.replace("    option: {series: [{showAllSymbol: true}]}\n", ""));
  const off = brush.replace("    preset: line\n    title: Daily revenue\n", "    preset: line\n    title: Daily revenue\n    zoom: false\n");
  if (!off.includes("zoom: false")) throw new Error("the hand brush fixture no longer has the line this test configures");
  fs.writeFileSync(path.join(tmp, "off.yaml"), off);
  fs.copyFileSync(`${root}examples/selection/dashboard.yaml`, path.join(tmp, "selection.yaml"));
  fs.writeFileSync(path.join(tmp, "compat.yaml"), `title: Zoom compatibility
name: zoom-compatibility
sources:
  t: { read: "(VALUES (1, 8), (2, 16), (3, 24), (4, 32), (5, 40)) v(x, y)" }
tiles:
  - { type: echarts, preset: bar, id: bars, title: Bars, sql: "SELECT CAST(x AS VARCHAR) AS x, y FROM t ORDER BY x" }
  - type: vega
    id: authored
    title: Authored Vega
    zoom: {sync: numbers}
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative}, y: {field: y, type: quantitative}}
      params: [{name: viewport, select: {type: interval, encodings: [x]}, bind: scales}]
  - type: vega
    id: automatic
    title: Automatic Vega
    zoom: {sync: numbers}
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative}, y: {field: y, type: quantitative}}
`);
  const compat = fs.readFileSync(path.join(tmp, "compat.yaml"), "utf8");
  fs.writeFileSync(path.join(tmp, "auto.yaml"), compat.replace(/  - type: vega\n    id: authored[\s\S]*?(?=  - type: vega\n    id: automatic)/, "") + `  - { type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t" }\n`);
  fs.writeFileSync(path.join(tmp, "linked-controls.yaml"), `title: Linked controls
name: linked-controls
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(0, 101, 5) t(i))"}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t"}
  - type: echarts
    preset: scatter
    title: ECharts points
    zoom: {sync: numbers}
    sql: "SELECT x, y FROM t ORDER BY x"
  - type: vega
    title: Vega points
    zoom: {sync: numbers}
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative}, y: {field: y, type: quantitative}}
`);
  fs.writeFileSync(path.join(tmp, "author-zoom.yaml"), `title: Author zoom
name: author-zoom
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(0, 101) t(i))"}
tiles:
  - type: echarts
    title: Author zoom
    sql: "SELECT x, y FROM t ORDER BY x"
    bind: {x: x, y: y}
    option: {series: [{type: scatter}], dataZoom: [{type: slider, xAxisIndex: 0, start: 20, end: 80, filterMode: none}]}
`);
  fs.writeFileSync(path.join(tmp, "vega-days.yaml"), `title: Vega days
name: vega-days
sources:
  t: {read: "(SELECT i, DATE '2025-01-01' + CAST(i AS INTEGER) AS day, i % 2 AS parity FROM range(0, 101) t(i))"}
dims:
  parity: {col: parity}
tiles:
  - {type: kpi, title: Filtered rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - type: vega
    title: Vega days
    zoom: {sync: days}
    sql: "SELECT day AS x, i AS y FROM t WHERE {{filters:t}} ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal}, y: {field: y, type: quantitative}}
`);
  fs.writeFileSync(path.join(tmp, "layout-vega.yaml"), `title: Layout
name: layout
locale: de-DE
sources:
  t: {read: "(SELECT i AS meter, i AS y FROM range(0, 101) t(i))"}
ranges:
  meter: {col: meter}
tiles:
  - type: vega
    title: Temperatur und Niederschlag
    select: {x: meter}
    sql: "SELECT meter, y FROM t ORDER BY meter"
    spec:
      mark: point
      encoding: {x: {field: meter, type: quantitative}, y: {field: y, type: quantitative}}
  - type: vega
    title: Tageshöchsttemperaturen im Zeitverlauf
    show_sql: true
    sql: "SELECT meter, y FROM t ORDER BY meter"
    spec:
      mark: point
      encoding: {x: {field: meter, type: quantitative}, y: {field: y, type: quantitative}}
`);
  // A derived v7 shell: the default one, with the tile heading's wrapping set inline instead of by the utility class.
  const layout = fs.readFileSync(path.join(tmp, "layout-vega.yaml"), "utf8");
  if (!layout.includes("title: Temperatur und Niederschlag\n")) throw new Error("the layout fixture no longer has the title this test shortens");
  fs.writeFileSync(path.join(tmp, "layout-derived.yaml"), layout.replace("title: Temperatur und Niederschlag\n", "title: Niederschlag\n"));
  const shell = fs.readFileSync(`${root}src/featherbi/assets/shell.js`, "utf8");
  const id = "      title.id = `tile-${i}-title`;\n";
  if (!shell.includes(id)) throw new Error("the default shell no longer has the heading line this test derives from");
  fs.writeFileSync(path.join(tmp, "derived-shell.js"), shell.replace(id, id + `      if (!kpi) {
        title.classList.remove(...[...title.classList].filter(name => name.startsWith("wrap-")));
        title.style.overflowWrap = "anywhere";
      }
`));
  fs.writeFileSync(path.join(tmp, "tabbed-scatter.yaml"), `title: Tabbed scatter
name: tabbed-scatter
sources:
  t: {read: "(SELECT i AS x, i AS y, i % 2 AS parity FROM range(0, 101) t(i))"}
dims:
  parity: {col: parity}
layout: tabs
sections:
  - title: First
    tiles:
      - {type: kpi, title: Filtered rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
      - {type: echarts, preset: scatter, title: First scatter, zoom: {sync: pair}, sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"}
  - title: Second
    tiles:
      - {type: echarts, preset: scatter, title: Second scatter, zoom: {sync: pair}, sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"}
`);
  fs.writeFileSync(path.join(tmp, "outlier.yaml"), `title: Outlier
name: outlier
sources:
  t: {read: "(SELECT i AS x, CASE WHEN i = 100 THEN 10000 ELSE i END AS y FROM range(0, 101) t(i))"}
tiles:
  - {type: echarts, preset: scatter, title: Outlier points, zoom: {sync: pair}, sql: "SELECT x, y FROM t ORDER BY x"}
`);
  fs.writeFileSync(path.join(tmp, "selected-points.yaml"), `title: Selected points
name: selected-points
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(0, 101) t(i))"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Selected rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - type: vega
    title: Selected points
    select: {x: x, y: y}
    sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"
    spec:
      params: [{name: rectangle, select: {type: interval, encodings: [x, y]}}]
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: rectangle, value: 1}, value: 0.3}
  - type: vega
    title: Selection without zoom
    zoom: false
    select: {x: x, y: y}
    sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"
    spec:
      params: [{name: rectangle, select: {type: interval, encodings: [x, y]}}]
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: rectangle, value: 1}, value: 0.3}
`);
  fs.writeFileSync(path.join(tmp, "ordinal-selection.yaml"), `title: Ordinal selection
name: ordinal-selection
sources:
  t: {read: "(SELECT i AS k, i % 5 AS y FROM range(0, 11) t(i))"}
ranges:
  k: {col: k}
tiles:
  - {type: kpi, title: Selected count, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - type: vega
    title: Ordinal points
    select: {x: k}
    sql: "SELECT k, y FROM t WHERE {{filters:t}} ORDER BY k"
    spec:
      params: [{name: span, select: {type: interval, encodings: [x]}}]
      mark: point
      encoding:
        x: {field: k, type: ordinal}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.25}
  - type: vega
    title: Quantitative points
    select: {x: k}
    sql: "SELECT k, y FROM t WHERE {{filters:t}} ORDER BY k"
    spec:
      params: [{name: span, select: {type: interval, encodings: [x]}}]
      mark: point
      encoding:
        x: {field: k, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.25}
`);
  fs.writeFileSync(path.join(tmp, "category-filter.yaml"), `title: Category filter
name: category-filter
sources:
  t: {read: "(SELECT i AS n, 'L' || i::VARCHAR AS x, i % 10 AS y FROM range(0, 101) t(i))"}
ranges:
  n: {col: n}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - {type: echarts, preset: line, title: Categories, sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY n"}
`);
  fs.writeFileSync(path.join(tmp, "linked-filter.yaml"), `title: Linked filter
name: linked-filter
sources:
  t: {read: "(SELECT i AS n, 'L' || i::VARCHAR AS x, i AS y FROM range(0, 101) t(i))"}
ranges:
  n: {col: n}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - {type: echarts, preset: line, title: A, zoom: {sync: g}, sql: "SELECT x, 10 * (n % 11) AS y FROM t WHERE {{filters:t}} ORDER BY n"}
  - {type: echarts, preset: scatter, title: B, zoom: {sync: g}, sql: "SELECT n AS x, n AS y FROM t ORDER BY n"}
`);
  fs.writeFileSync(path.join(tmp, "pan-filter.yaml"), `title: Pan filter
name: pan-filter
sources:
  t: {read: "(SELECT i AS n, i % 2 AS parity FROM range(0, 101) t(i))"}
ranges:
  n: {col: n}
dims:
  parity: {col: parity}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - {type: echarts, preset: scatter, title: ECharts points, zoom: {sync: g}, sql: "SELECT n AS x, n AS y FROM t WHERE {{filters:t}} ORDER BY n"}
  - type: vega
    title: Vega points
    click: parity
    zoom: {sync: g}
    sql: "SELECT n AS x, n AS y, parity FROM t WHERE {{filters:t}} ORDER BY n"
    spec:
      padding: 32
      mark: point
      encoding: {x: {field: x, type: quantitative}, y: {field: y, type: quantitative}}
`);
  const panFilter = fs.readFileSync(path.join(tmp, "pan-filter.yaml"), "utf8");
  fs.writeFileSync(path.join(tmp, "pan-brush.yaml"), panFilter.replace("title: ECharts points, zoom:", "title: ECharts points, brush: n, zoom:"));
  fs.writeFileSync(path.join(tmp, "pan-default.yaml"), panFilter.replace("      padding: 32\n", ""));
  fs.writeFileSync(path.join(tmp, "pan-peer.yaml"), panFilter.replace('SELECT n AS x, n AS y FROM t WHERE {{filters:t}} ORDER BY n', 'SELECT n AS x, n AS y FROM t ORDER BY n'));
  fs.writeFileSync(path.join(tmp, "wheel-groups.yaml"), fs.readFileSync(path.join(tmp, "linked-filter.yaml"), "utf8") + `  - {type: echarts, preset: scatter, title: C, zoom: {sync: other}, sql: "SELECT n AS x, n AS y FROM t ORDER BY n"}
`);
  fs.writeFileSync(path.join(tmp, "category-survivors.yaml"), fs.readFileSync(path.join(tmp, "category-filter.yaml"), "utf8").replace("i % 10 AS y", "i AS y"));
  fs.writeFileSync(path.join(tmp, "log-axes.yaml"), `title: Log axes
name: log-axes
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(1, 101) t(i))"}
tiles:
  - type: vega
    title: Vega positive log
    zoom: {sync: positive}
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative, scale: {type: log, domain: [1, 100]}}, y: {field: y, type: quantitative}}
  - type: echarts
    preset: scatter
    title: ECharts positive log
    zoom: {sync: echarts}
    sql: "SELECT x, y FROM t ORDER BY x"
    option: {xAxis: {type: log, min: 1, max: 100}}
  - type: vega
    title: Vega negative log
    zoom: {sync: negative}
    sql: "SELECT -x AS x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative, scale: {type: log, domain: [-100, -1]}}, y: {field: y, type: quantitative}}
`);
  fs.writeFileSync(path.join(tmp, "newest-days.yaml"), `title: Newest days
name: newest-days
sources:
  t: {read: "(SELECT DATE '2025-01-01' + CAST(i AS INTEGER) AS x, i AS y FROM range(0, 101) t(i))"}
tiles:
  - {type: echarts, preset: line, title: Newest days, zoom: {sync: dates}, sql: "SELECT x, y FROM t ORDER BY x DESC"}
`);
  fs.writeFileSync(path.join(tmp, "vega-extents.yaml"), `title: Vega extents
name: vega-extents
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(0, 101) t(i))"}
tiles:
  - type: vega
    title: Filtered points
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      transform: [{filter: "datum.x < 41"}]
      mark: point
      encoding: {x: {field: x, type: quantitative}, y: {field: y, type: quantitative}}
  - type: vega
    title: Fixed domain points
    sql: "SELECT x, y FROM t ORDER BY x"
    spec:
      mark: point
      encoding: {x: {field: x, type: quantitative, scale: {domain: [0, 40], nice: false}}, y: {field: y, type: quantitative}}
`);
  fs.writeFileSync(path.join(tmp, "linked-controls-de.yaml"), `locale: de-DE\n${fs.readFileSync(path.join(tmp, "linked-controls.yaml"), "utf8")}`);
  fs.writeFileSync(path.join(tmp, "isolated-controls.yaml"), fs.readFileSync(path.join(tmp, "linked-controls.yaml"), "utf8") + `  - {type: echarts, preset: scatter, title: Other group, zoom: {sync: other}, sql: "SELECT x, y FROM t ORDER BY x"}
  - {type: echarts, preset: line, title: Same group days, zoom: {sync: numbers}, sql: "SELECT DATE '2025-01-01' + CAST(x AS INTEGER) AS x, y FROM t ORDER BY x"}
  - {type: echarts, preset: scatter, id: standalone, title: Standalone, sql: "SELECT x, y FROM t ORDER BY x"}
`);
  fs.writeFileSync(path.join(tmp, "numeric.yaml"), `title: Numeric categories
name: numeric-categories
sources:
  t: { read: "(VALUES (1, 8), (2, 16), (3, 24), (4, 32), (5, 40)) v(x, y)" }
tiles:
  - { type: echarts, preset: line, title: Numeric categories, sql: "SELECT x, y FROM t ORDER BY x" }
`);
  // Spec 0022 §3 and acceptance 4: 100 days that end on 2026-12-10 (not today), on a daily category axis, a time axis and a Vega time
  // scale; ten days of them; and the days from 2026-11-01 without 2026-12-04, newest first.
  fs.writeFileSync(path.join(tmp, "calendar-days.yaml"), `title: Calendar days
name: calendar-days
sources:
  t: {read: "(SELECT DATE '2026-12-10' - CAST(i AS INTEGER) AS day, 100 - i AS y FROM range(0, 100) t(i))"}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - {type: echarts, preset: line, title: Line days, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"}
  - {type: echarts, preset: scatter, title: Scatter days, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"}
  - type: vega
    title: Vega days
    zoom: {sync: days}
    sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal}, y: {field: y, type: quantitative}}
  - {type: echarts, preset: line, id: ten, title: Ten days, sql: "SELECT day AS x, y FROM t WHERE day >= DATE '2026-12-01' ORDER BY day"}
  - {type: echarts, preset: line, id: sparse, title: Sparse days, sql: "SELECT day AS x, y FROM t WHERE day >= DATE '2026-11-01' AND day <> DATE '2026-12-04' ORDER BY day DESC"}
`);
  fs.writeFileSync(path.join(tmp, "calendar-days-de.yaml"), `locale: de-DE\n${fs.readFileSync(path.join(tmp, "calendar-days.yaml"), "utf8")}`);
  // Spec 0022 §3 at the edges of the data, 20 days that end on 2026-12-10: a row without a date and no dated row at all; axes that
  // run on to the end of December (Vega's \`nice\` and fixed domain, a free chart's \`max\`); samples at noon beside a daily peer;
  // Vega transforms that decide what is plotted (a filter that drops the newest rows, a calculated time field); and
  // 100 days of peaks and troughs for the slider's outline.
  fs.writeFileSync(path.join(tmp, "calendar-edges.yaml"), `title: Calendar edges
name: calendar-edges
sources:
  t: {read: "(SELECT DATE '2026-12-10' - CAST(i AS INTEGER) AS day, 20 - i AS y FROM range(0, 20) t(i))"}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t"}
  - {type: echarts, preset: line, id: gap, title: Undated row, sql: "SELECT day AS x, y FROM t WHERE day >= DATE '2026-12-01' UNION ALL SELECT NULL::DATE, 18 ORDER BY x"}
  - {type: echarts, preset: line, id: undated, title: No dates, sql: "SELECT NULL::DATE AS x, 18 AS y"}
  - type: vega
    id: nice
    title: Padded month
    sql: "SELECT day AS x, y FROM t ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal, scale: {type: utc, nice: month}}, y: {field: y, type: quantitative}}
  - type: vega
    id: fixed
    title: Fixed months
    sql: "SELECT day AS x, y FROM t ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal, scale: {type: utc, domain: ["2026-11-01", "2026-12-31"]}}, y: {field: y, type: quantitative}}
  - type: echarts
    id: max
    title: Free month
    sql: "SELECT day, y FROM t ORDER BY day"
    bind: {x: day, y: y}
    option: {xAxis: {type: time, max: "2026-12-31"}, series: [{type: line}]}
  - type: vega
    title: Noon points
    zoom: {sync: noon}
    sql: "SELECT day + INTERVAL '12 hours' AS x, y FROM t ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal, scale: {type: utc, nice: false}}, y: {field: y, type: quantitative}}
  - {type: echarts, preset: line, title: Noon peer, zoom: {sync: noon}, sql: "SELECT day AS x, y FROM t ORDER BY day"}
  - type: vega
    id: tail
    title: Filtered tail
    sql: "SELECT DATE '2026-12-20' - CAST(i AS INTEGER) AS x, 30 - i AS y FROM range(0, 30) t(i) ORDER BY x"
    spec:
      mark: point
      transform: [{filter: "datum.y <= 20"}]
      encoding: {x: {field: x, type: temporal, scale: {type: utc, nice: false}}, y: {field: y, type: quantitative}}
  - type: vega
    id: calc
    title: Calculated month
    sql: "SELECT day AS raw, y FROM t ORDER BY day"
    spec:
      mark: point
      transform: [{calculate: "toDate(datum.raw)", as: event}]
      encoding: {x: {field: event, type: temporal, scale: {type: utc, nice: month}}, y: {field: y, type: quantitative}}
  - type: vega
    title: Calculated noon
    zoom: {sync: calcnoon}
    sql: "SELECT day + INTERVAL '12 hours' AS raw, y FROM t ORDER BY day"
    spec:
      mark: point
      transform: [{calculate: "toDate(datum.raw)", as: event}]
      encoding: {x: {field: event, type: temporal, scale: {type: utc, nice: false}}, y: {field: y, type: quantitative}}
  - {type: echarts, preset: line, title: Calculated noon peer, zoom: {sync: calcnoon}, sql: "SELECT day AS x, y FROM t ORDER BY day"}
  - {type: echarts, preset: line, id: waves, title: Waves, sql: "SELECT DATE '2026-12-10' - CAST(i AS INTEGER) AS x, CASE WHEN i % 10 < 5 THEN 90 ELSE 10 END AS y FROM range(0, 100) t(i) ORDER BY x"}
`);
  // Spec 0022 §4 and acceptance 4: ten days, 1–10 Dec 2026, y the day of the month, on one zoom group: a wide daily category line, a
  // time-axis scatter and a Vega time scale; the same days without 6 Dec on a category and on a time axis; the first five days
  // only; and outside the group a standalone line, bars on plain categories and a chart with \`zoom: false\`.
  fs.writeFileSync(path.join(tmp, "guides.yaml"), `title: Guides
name: guides
sources:
  t: {read: "(SELECT DATE '2026-12-10' - CAST(i AS INTEGER) AS day, 10 - i AS y FROM range(0, 10) t(i))"}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t WHERE {{filters:t}}"}
  - {type: echarts, preset: line, title: Line days, size: wide, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"}
  - {type: echarts, preset: scatter, title: Scatter days, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"}
  - type: vega
    title: Vega days
    zoom: {sync: days}
    sql: "SELECT day AS x, y FROM t WHERE {{filters:t}} ORDER BY day"
    spec:
      mark: point
      encoding: {x: {field: x, type: temporal, scale: {type: utc}}, y: {field: y, type: quantitative}}
  - {type: echarts, preset: line, title: Sparse line, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE day <> DATE '2026-12-06' ORDER BY day"}
  - {type: echarts, preset: scatter, title: Sparse points, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE day <> DATE '2026-12-06' ORDER BY day"}
  - {type: echarts, preset: scatter, title: Early points, zoom: {sync: days}, sql: "SELECT day AS x, y FROM t WHERE day <= DATE '2026-12-05' ORDER BY day"}
  - {type: echarts, preset: line, id: alone, title: Alone, sql: "SELECT day AS x, y FROM t ORDER BY day"}
  - {type: echarts, preset: bar, id: bars, title: Bars, sql: "SELECT CAST(y AS VARCHAR) AS x, y FROM t ORDER BY y"}
  - {type: echarts, preset: line, id: off, title: "Off", zoom: false, sql: "SELECT day AS x, y FROM t ORDER BY day"}
`);
  fs.writeFileSync(path.join(tmp, "guides-de.yaml"), `locale: de-DE\n${fs.readFileSync(path.join(tmp, "guides.yaml"), "utf8")}  - {type: echarts, preset: scatter, title: Numeric scatter, size: wide, sql: "SELECT y*1000 AS x, y FROM t ORDER BY day"}\n`);
  // The guide where a chart is less plain (#425): sevenths and instants five seconds apart (the last a quarter second later), whose labels are long; 10 001 points on
  // an axis, several to a pixel; the numbers 0–10 beside a clamped Vega scale that shows 3–7 only, a row without a y, marks that
  // Vega draws at a mean and at the month of a day, a number axis against names, a tooltip without a line, a failing query, a
  // Vega scale of a fixed 400 pixels whose plot clips what a narrow tile has no room for, and a line of numbers over letters.
  const point = (title, sync, sql, x, y = "{field: y, type: quantitative}", mark = "point") => `  - type: vega
    title: ${title}
    zoom: {sync: ${sync}}
    sql: "${sql}"
    spec:
      mark: ${mark}
      encoding: {x: ${x}, y: ${y}}
`;
  fs.writeFileSync(path.join(tmp, "guide-edges.yaml"), `title: Guide edges
name: guide-edges
sources:
  n: {read: "(SELECT i AS q, i % 2 AS odd, ['Sales', 'Support', 'Research'][1 + i % 3] AS dept FROM range(1, 11) t(i))"}
  small: {read: "(SELECT i AS x, i % 10 AS y FROM range(0, 11) t(i))"}
  dense: {read: "(SELECT i AS x, i % 7 AS y FROM range(0, 10001) t(i))"}
  ticks: {read: "(SELECT TIMESTAMP '2026-12-10 12:34:05' + to_milliseconds(CAST(5000 * i + CASE WHEN i = 9 THEN 250 ELSE 0 END AS INTEGER)) AS x, i AS y FROM range(0, 10) t(i))"}
  months: {read: "(SELECT DATE '2026-09-15' + to_months(CAST(i AS INTEGER)) AS x, i AS y FROM range(0, 3) t(i))"}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM n"}
  - {type: echarts, preset: scatter, title: Sevenths, zoom: {sync: sevenths}, sql: "SELECT q / 7.0 AS x, q AS y FROM n WHERE q <= 7 ORDER BY q"}
${point("Seconds", "seconds", "SELECT x, y FROM ticks ORDER BY x", "{field: x, type: temporal, scale: {type: utc}}")}  - {type: echarts, preset: scatter, title: Dense points, zoom: {sync: dense}, sql: "SELECT x, y FROM dense ORDER BY x"}
${point("Dense line", "dense", "SELECT x, y FROM dense ORDER BY x", "{field: x, type: quantitative}", undefined, "line")}  - {type: echarts, preset: scatter, title: Small points, zoom: {sync: small}, sql: "SELECT x, y FROM small ORDER BY x"}
${point("Clamped", "small", "SELECT x, y FROM small ORDER BY x", "{field: x, type: quantitative, scale: {domain: [3, 7], clamp: true}}")}  - {type: echarts, preset: scatter, title: Holes, zoom: {sync: small}, sql: "SELECT q AS x, NULLIF(q, 4) AS y FROM n ORDER BY q"}
${point("Means", "small", "SELECT q, odd FROM n ORDER BY q", "{aggregate: mean, field: q, type: quantitative}", "{field: odd, type: nominal}")}${point("Months", "months", "SELECT x, y FROM months ORDER BY x", "{field: x, timeUnit: utcyearmonth, type: temporal, scale: {type: utc}}")}  - type: echarts
    title: Departments
    zoom: {sync: small}
    sql: "SELECT q, dept FROM n ORDER BY q"
    bind: {x: q, y: dept}
    option: {yAxis: {type: category}, series: [{type: scatter}]}
  - type: echarts
    title: Bare tooltip
    zoom: {sync: small}
    sql: "SELECT x, y FROM small ORDER BY x"
    bind: {x: x, y: y}
    option: {tooltip: {trigger: axis, axisPointer: {type: none}}, series: [{type: line}]}
  - {type: echarts, preset: scatter, title: Failing points, zoom: {sync: small}, sql: "SELECT q AS x, CASE WHEN {{param:growth}} = 50 THEN error('planned') ELSE q END AS y FROM n ORDER BY q"}
${point("Failing view", "small", "SELECT q AS x, CASE WHEN {{param:growth}} = 50 THEN error('planned') ELSE q END AS y FROM n ORDER BY q", "{field: x, type: quantitative}")}${point("Fixed range", "small", "SELECT q AS x, q AS y FROM n ORDER BY q", "{field: x, type: quantitative, scale: {domain: [0, 10], range: [0, 400]}}", undefined, "{type: point, clip: true}")}  - {type: echarts, preset: line, title: Letters, zoom: {sync: small}, sql: "SELECT chr(CAST(64 + q AS INTEGER)) AS x, q AS y FROM n ORDER BY q"}
  - type: echarts
    title: Click letters
    zoom: {sync: small}
    sql: "SELECT chr(CAST(64 + q AS INTEGER)) AS x, q AS y FROM n ORDER BY q"
    bind: {x: x, y: y}
    option: {xAxis: {type: category}, tooltip: {trigger: axis, triggerOn: click}, series: [{type: line}]}
  - type: vega
    title: Dot strip
    zoom: false
    sql: "SELECT q AS x FROM n ORDER BY q"
    spec:
      height: 0
      mark: {type: point, filled: true, size: 100}
      encoding:
        x: {field: x, type: quantitative, scale: {domain: [0, 10], range: [0, 400]}, axis: {offset: 10, title: Tag}}
`);
  fs.writeFileSync(path.join(tmp, "guide-edges-de.yaml"), `locale: de-DE\n${fs.readFileSync(path.join(tmp, "guide-edges.yaml"), "utf8")}`);
  // Reuse the zero-height strip from the guide fixture, without its 10,001-point neighbour.
  const strip = fs.readFileSync(path.join(tmp, "guide-edges.yaml"), "utf8").split("  - type: vega\n    title: Dot strip\n")[1];
  const horizontal = `  - type: vega\n    title: Dot strip\n${strip}`;
  const vertical = horizontal.replace("title: Dot strip", "title: Vertical strip").replace("height: 0", "width: 0").replace("SELECT q AS x", "SELECT q AS y").replace("        x: {field: x, type: quantitative, scale: {domain: [0, 10], range: [0, 400]}", "        y: {field: y, type: quantitative, scale: {domain: [0, 10], range: [240, 0]}");
  const styled = vertical.replace("title: Vertical strip", "title: Styled strip").replace("filled: true, size: 100", "filled: true, size: 100, color: '#a02020', opacity: 0.4");
  // The same paint through Vega-Embed's own config, which a default of the theme must not outrank (#490).
  const embedStyled = vertical.replace("title: Vertical strip", "title: Embed-styled strip").replace("    spec:\n", "    spec:\n      usermeta: {embedOptions: {config: {mark: {color: '#a02020', opacity: 0.4}}}}\n");
  fs.writeFileSync(path.join(tmp, "strip-contrast.yaml"), `title: Strips\nname: strips\nsources:\n  n: {read: "(SELECT i AS q FROM range(1, 11) t(i))"}\ntiles:\n${horizontal}${vertical}${styled}${embedStyled}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(config) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, ...(["vega-days", "linked-controls", "linked-controls-de", "selection", "click", "author-zoom", "newest-days", "tabbed-scatter", "ordinal-selection", "selected-points", "log-axes", "category-filter", "category-survivors", "linked-filter", "wheel-groups", "outlier", "pan-filter", "pan-brush", "pan-default", "pan-peer", "calendar-days", "calendar-days-de", "calendar-edges", "guides", "guides-de", "guide-edges", "guide-edges-de", "strip-contrast", "layout-derived"].includes(config) ? ["--offline"] : []), ...(config === "layout-derived" ? ["--shell", "derived-shell.js"] : []), "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
async function open(page, config, hash = "") {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(built(config) + hash);
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const shows = (page, title, text) => expect(tile(page, title).getByText(text, { exact: true }), title).toBeVisible();
const zoomBox = (page, title) => tile(page, title).getByRole("button", { name: "Zoom box" });
const resetZoom = (page, title) => tile(page, title).getByRole("button", { name: "Reset zoom" });
async function openZoom(chart) {
  const toggle = chart.getByRole("group", { name: /^(Chart actions|Diagrammaktionen)$/ }).getByRole("button", { name: "Zoom", exact: true });
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  return chart.getByRole("group", { name: "Zoom", exact: true });
}

test("zoom panel closes only after its chart leaves the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 300 });
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  const image = chart.getByRole("img");
  await expect(image).toBeVisible();
  const panel = await openZoom(chart);
  await expect(panel).toBeVisible();
  await image.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top + 40));
  const partlyVisible = await image.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top < 0 && rect.bottom > 0;
  });
  expect(partlyVisible).toBe(true);
  await expect(panel).toBeVisible();
  await image.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().bottom + 10));
  expect(await image.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThan(0);
  await expect(panel).toBeHidden();
});

// A data coordinate as a viewport point, using the chart's public conversion API.
async function chartPoint(page, title, point) {
  const chart = tile(page, title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  const image = chart.getByRole("img");
  await image.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  return image.evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
    return { x: box.x + x, y: box.y + y };
  }, point);
}
async function boxZoom(page, title, from, to) {
  const a = await chartPoint(page, title, from);
  const b = await chartPoint(page, title, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}
// The endpoints are drawn at 0 and 100 on both axes in linked-controls.
async function numericPlot(page, title) {
  await tile(page, title).getByRole("img").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  if (title === "ECharts points") {
    const a = await chartPoint(page, title, [0, 0]);
    const b = await chartPoint(page, title, [100, 100]);
    return { left: a.x, top: b.y, width: b.x - a.x, height: a.y - b.y };
  }
  const marks = tile(page, title).locator("g.role-mark path");
  await expect(marks).toHaveCount(21);
  const a = await marks.first().boundingBox(), b = await marks.last().boundingBox();
  return { left: a.x + a.width / 2, top: b.y + b.height / 2, width: b.x - a.x, height: a.y - b.y };
}
async function dragQuarter(page, plot) {
  await page.mouse.move(plot.left + plot.width / 2, plot.top + plot.height / 2);
  await page.mouse.down();
  await page.mouse.move(plot.left + plot.width * 0.75, plot.top + plot.height * 0.75, { steps: 8 });
  await page.mouse.up();
}

test("an author's ECharts dataZoom has no page Zoom panel", async ({ page }) => {
  await open(page, "author-zoom");
  const chart = tile(page, "Author zoom");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0);
  await expect(chart.getByRole("group", { name: "Zoom", exact: true })).toHaveCount(0);
});

test("a quarter-plot drag still selects an authored Vega interval", async ({ page }) => {
  await open(page, "selected-points");
  await shows(page, "Selected rows", "101");
  const chart = tile(page, "Selected points");
  await chart.scrollIntoViewIfNeeded();
  const marks = chart.locator("g.mark-symbol path");
  await expect(marks).toHaveCount(101);
  const a = await marks.first().boundingBox(), b = await marks.last().boundingBox();
  const plot = { left: a.x + a.width / 2, top: b.y + b.height / 2, width: b.x - a.x, height: a.y - b.y };
  expect(new URL(page.url()).hash).toBe("");
  await dragQuarter(page, plot);
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).has("y")).toBe(true);
  const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
  const [left, right] = params.get("x").split("..").map(Number);
  const [bottom, top] = params.get("y").split("..").map(Number);
  expect.soft(Math.abs(left - 50)).toBeLessThanOrEqual(100 / plot.width + 1);
  expect.soft(Math.abs(right - 75)).toBeLessThanOrEqual(100 / plot.width + 1);
  expect.soft(Math.abs(bottom - 25)).toBeLessThanOrEqual(100 / plot.height + 1);
  expect.soft(Math.abs(top - 50)).toBeLessThanOrEqual(100 / plot.height + 1);
});

test("with every ECharts drag tool off a drag still moves x only", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  await expect(chart.getByRole("img")).toBeVisible();
  const plot = await numericPlot(page, "ECharts points");
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toBe("numbers:25..75");
  const box = chart.getByRole("button", { name: "Zoom box", exact: true });
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await box.click();
  await expect(box).toHaveAttribute("aria-pressed", "false");
  const y = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [50, 50])[1];
  });
  const before = await y();
  await dragQuarter(page, plot);
  await expect.poll(window).not.toBe("numbers:25..75");
  const [start, end] = window().slice("numbers:".length).split("..").map(Number);
  expect.soft(start).toBeLessThan(25);
  expect.soft(end - start).toBeCloseTo(50, 0);
  expect.soft(Math.abs((await y()) - before)).toBeLessThanOrEqual(1);
});

for (const origin of ["ECharts points", "Vega points"]) {
  test(`${origin} Pan moves both axes and Undo restores the linked window`, async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, origin);
    const peer = tile(page, origin === "ECharts points" ? "Vega points" : "ECharts points");
    await expect(chart.getByRole("img")).toBeVisible();
    await expect(peer.getByRole("img")).toBeVisible();
    const plot = await numericPlot(page, origin);
    const panel = await openZoom(chart);
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    expect(window()).toBeNull();
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(window).toBe("numbers:25..75");
    const pan = panel.getByRole("button", { name: "Pan", exact: true });
    await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await pan.click();
    await expect(panel).toBeHidden();
    const toggle = chart.getByRole("group", { name: "Chart actions" }).getByRole("button", { name: "Zoom, Pan on", exact: true });
    await expect(toggle).toBeVisible();
    const pointY = async title => {
      const image = tile(page, title).getByRole("img");
      if (title === "ECharts points") return image.evaluate(async node => {
        const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
        return (await import(charts.url)).getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [50, 50])[1];
      });
      return (await tile(page, title).locator("g.role-mark path").nth(10).boundingBox()).y - (await image.boundingBox()).y;
    };
    const peerTitle = origin === "ECharts points" ? "Vega points" : "ECharts points";
    const peerYBefore = await pointY(peerTitle);
    const peerX = async () => {
      const image = peer.getByRole("img");
      if (peerTitle === "ECharts points") return image.evaluate(async node => {
        const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
        return (await import(charts.url)).getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [50, 50])[0];
      });
      return (await peer.locator("g.role-mark path").nth(10).boundingBox()).x - (await image.boundingBox()).x;
    };
    const peerXBefore = await peerX();
    const originYBefore = await pointY(origin);
    await dragQuarter(page, plot);
    await expect.poll(() => {
      const match = window()?.match(/^numbers:([^.]*(?:\.[^.]+)?)\.\.([^.]*(?:\.[^.]+)?)$/);
      return match ? match.slice(1).map(Number) : [];
    }).toHaveLength(2);
    const [start, end] = window().slice("numbers:".length).split("..").map(Number);
    expect.soft(Math.abs(start - 12.5)).toBeLessThanOrEqual(100 / plot.width);
    expect.soft(Math.abs(end - 62.5)).toBeLessThanOrEqual(100 / plot.width);
    expect.soft(Math.abs((await pointY(origin)) - originYBefore - plot.height / 4)).toBeLessThanOrEqual(1.5);
    expect.soft(await peerX()).toBeGreaterThan(peerXBefore + 1);
    expect.soft(Math.abs((await pointY(peerTitle)) - peerYBefore)).toBeLessThanOrEqual(1);
    await toggle.click();
    await expect(pan).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
    await expect.poll(window).toBe("numbers:25..75");
    expect.soft(Math.abs((await pointY(origin)) - originYBefore)).toBeLessThanOrEqual(1);
    expect.soft(Math.abs((await peerX()) - peerXBefore)).toBeLessThanOrEqual(1);
    await shows(page, "Rows", "21");
  });
}

test("Pan stops at the data boundary and full-view drags add no history", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  await expect(chart.getByRole("img")).toBeVisible();
  const plot = await numericPlot(page, "ECharts points");
  const panel = await openZoom(chart);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  expect(window()).toBeNull();
  await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  await dragQuarter(page, plot);
  expect.soft(window()).toBeNull();
  const toggle = chart.getByRole("button", { name: "Zoom, Pan on", exact: true });
  await toggle.click();
  await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(window).toBe("numbers:25..75");
  await toggle.click();
  const start = { x: plot.left + plot.width / 2, y: plot.top + plot.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + plot.width, start.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(window).toBe("numbers:0..50");
  await toggle.click();
  await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  await expect.poll(window).toBe("numbers:25..75");
});

for (const width of [1440, 390, 320]) {
  test(`Pan leaves tile and toolbar dimensions unchanged at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    await expect(chart.getByRole("img")).toBeVisible();
    const actions = chart.getByRole("group", { name: "Chart actions" });
    const beforeTile = await chart.boundingBox(), beforeActions = await actions.boundingBox();
    const panel = await openZoom(chart);
    const pan = panel.getByRole("button", { name: "Pan", exact: true });
    await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    if (width === 320) {
      const box = await panel.boundingBox();
      expect.soft(box.x).toBeGreaterThanOrEqual(0);
      expect.soft(box.x + box.width).toBeLessThanOrEqual(width);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
    await pan.click();
    await expect(chart.getByRole("button", { name: "Zoom, Pan on", exact: true })).toBeVisible();
    const afterTile = await chart.boundingBox(), afterActions = await actions.boundingBox();
    for (const [before, after] of [[beforeTile, afterTile], [beforeActions, afterActions]]) {
      expect.soft(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
    }
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("Vega Zoom panel with Pan fits at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "Vega points");
  const panel = await openZoom(chart);
  await expect(panel.getByRole("button", { name: "Pan", exact: true })).toBeVisible({ timeout: 5000 });
  const box = await panel.boundingBox();
  expect.soft(box.x).toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width).toBeLessThanOrEqual(320);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test.describe("Pan touch", () => {
  test.use({ hasTouch: true });
for (const title of ["ECharts points", "Vega points"]) {
  test(`${title} one-finger vertical drag with Pan off preserves current scrolling behavior`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "CDP touch is Chromium-only");
    await page.setViewportSize({ width: 390, height: 500 });
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, title);
    await expect(chart.getByRole("img")).toBeVisible();
    if (title === "ECharts points") {
      const box = chart.getByRole("button", { name: "Zoom box", exact: true });
      if (await box.getAttribute("aria-pressed") === "true") await box.click();
    }
    await page.evaluate(() => { const spacer = document.createElement("div"); spacer.style.height = "1000px"; document.body.append(spacer); });
    const plot = await numericPlot(page, title);
    const start = { x: plot.left + plot.width / 2, y: plot.top + plot.height * 0.7, id: 1 };
    const end = { ...start, y: start.y - Math.min(80, plot.height * 0.4) };
    const scroll = await page.evaluate(() => window.scrollY);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...start, y: start.y + (end.y - start.y) * i / 8 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    if (title === "Vega points") {
      await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 3000 }).toBeGreaterThan(scroll);
    } else {
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
      expect(new URL(page.url()).hash).toBe("");
    }
  });
}
test("one-finger Pan moves the plot without scrolling the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  await expect(chart.getByRole("img")).toBeVisible();
  const plot = await numericPlot(page, "ECharts points");
  const panel = await openZoom(chart);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  expect(window()).toBeNull();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(window).toBe("numbers:25..75");
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  const start = { x: plot.left + plot.width / 2, y: plot.top + plot.height / 2, id: 1 };
  const end = { x: start.x + plot.width / 4, y: start.y + plot.height / 4, id: 1 };
  const cdp = await page.context().newCDPSession(page);
  const scroll = await page.evaluate(() => window.scrollY);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(window).not.toBe("numbers:25..75");
  expect.soft(Math.abs((await page.evaluate(() => window.scrollY)) - scroll)).toBeLessThanOrEqual(1);
  const [left, right] = window().slice("numbers:".length).split("..").map(Number);
  expect.soft(Math.abs(left - 12.5)).toBeLessThanOrEqual(100 / plot.width);
  expect.soft(Math.abs(right - 62.5)).toBeLessThanOrEqual(100 / plot.width);
});

});

for (const kind of ["days", "categories"]) {
  test(`Pan moves ${kind} in whole entries without changing the window length`, async ({ page }) => {
    const title = kind === "days" ? "Newest days" : "A";
    await open(page, kind === "days" ? "newest-days" : "linked-filter");
    const chart = tile(page, title);
    await expect(chart.getByRole("img")).toBeVisible();
    const a = await chartPoint(page, title, [kind === "days" ? "2025-01-01" : "L0", 0]);
    const b = await chartPoint(page, title, [kind === "days" ? "2025-04-11" : "L100", 0]);
    const image = await chart.getByRole("img").boundingBox();
    const plot = { left: Math.min(a.x, b.x), width: Math.abs(a.x - b.x), top: image.y + image.height / 4, height: image.height / 2 };
    const panel = await openZoom(chart);
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    expect(window()).toBeNull();
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    const initial = kind === "days" ? "dates:2025-01-26..2025-03-17" : "g:25..75";
    await expect.poll(window).toBe(initial);
    if (kind === "categories") await expect.poll(() => zoomCategories(page, title)).toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 25}`));
    const pan = panel.getByRole("button", { name: "Pan", exact: true });
    await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await pan.click();
    await dragQuarter(page, plot);
    if (kind === "days") {
      await expect.poll(window).not.toBe(initial);
      const [start, end] = window().split(":")[1].split("..");
      expect.soft(start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect.soft(end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect.soft((Date.parse(end) - Date.parse(start)) / 86400000).toBe(50);
      expect.soft([12, 13]).toContain((Date.parse(start) - Date.parse("2025-01-26")) / 86400000);
    } else {
      const categories = () => zoomCategories(page, title);
      await expect.poll(categories).not.toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 25}`));
      const actual = await categories();
      expect.soft([12, 13]).toContain(Number(actual[0].slice(1)));
      expect.soft(actual).toEqual(Array.from({ length: 51 }, (_, i) => `L${Number(actual[0].slice(1)) + i}`));
    }
  });
}

// A generated Vega chart of the 101 days from 2025-01-01: Zoom in shows the 51 from 2025-01-26 to 2025-03-17, 50 days across the plot.
// A quarter of the plot is 12.5 of them, so a drag that far to the right takes the window 12 or 13 whole days back, 50 days long.
async function vegaDays(page) {
  await open(page, "vega-days");
  await shows(page, "Filtered rows", "101");
  const chart = tile(page, "Vega days");
  await chart.getByRole("img").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const panel = await openZoom(chart);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(window).toBe("days:2025-01-26..2025-03-17");
  await panel.getByRole("button", { name: "Pan", exact: true }).click();
  await expect(panel).toBeHidden();
  const box = await chart.locator("path.background").first().boundingBox();
  const back = () => {
    const [start, end] = window().split(":")[1].split("..");
    expect.soft(start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect.soft((Date.parse(end) - Date.parse(start)) / 86400000).toBe(50);
    expect.soft([12, 13]).toContain((Date.parse("2025-01-26") - Date.parse(start)) / 86400000);
  };
  return { chart, panel, window, back, plot: { left: box.x, top: box.y, width: box.width, height: box.height } };
}

test("Vega Pan moves days by whole days without changing the window length", async ({ page }) => {
  const { window, back, plot } = await vegaDays(page);
  await dragQuarter(page, plot);
  await expect.poll(window).not.toBe("days:2025-01-26..2025-03-17");
  back();
});

test("a filter during Vega Pan commits the reached window and ends the drag", async ({ page }) => {
  const { chart, panel, window, back, plot } = await vegaDays(page);
  await page.getByRole("button", { name: /^parity / }).click();
  await expect(page.getByRole("option", { name: "0", exact: true })).toBeVisible();
  const start = { x: plot.left + plot.width / 2, y: plot.top + plot.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + plot.width / 4, start.y, { steps: 8 });
  await expect.poll(window).not.toBe("days:2025-01-26..2025-03-17");
  const reached = window();
  back();
  // The even rows keep both ends of the axis (day 0 and day 100): the history stays.
  await page.getByRole("option", { name: "0", exact: true, includeHidden: true }).evaluate(option => option.click());
  await shows(page, "Filtered rows", "51");
  await page.mouse.move(start.x + plot.width / 2, start.y, { steps: 4 });
  expect.soft(window()).toBe(reached);
  await page.mouse.up();
  await page.keyboard.press("Escape"); // the filter's list
  await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
  const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
  await undo.click();
  await expect.poll(window).toBe("days:2025-01-26..2025-03-17");
  await undo.click();
  await expect.poll(window).toBeNull();
  await expect(undo).toBeDisabled();
});

test("Pan drags do not click a point, but a stationary press still selects it", async ({ page }) => {
  await open(page, "click", "#date=2025-02-01..2025-02-28&region=EU");
  await shows(page, "Revenue", "$300.00");
  const chart = tile(page, "Daily revenue");
  await expect(chart.getByRole("img")).toBeVisible();
  const panel = await openZoom(chart);
  const params = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(params().get("day")).toBeNull();
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  let point = await chartPoint(page, "Daily revenue", ["2025-02-15", 180]);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 30, point.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600); // Zoom defers point clicks by 500 ms.
  expect.soft(params().get("day")).toBeNull();
  await shows(page, "Revenue", "$300.00");
  point = await chartPoint(page, "Daily revenue", ["2025-02-15", 180]);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => params().get("day")).toBe("2025-02-15");
  await shows(page, "Revenue", "$180.00");
});

test("Vega Pan includes the right plot edge without clicking a mark", async ({ page }) => {
  await open(page, "pan-default", "#zoom=g:25..75");
  await shows(page, "Rows", "101");
  const chart = tile(page, "Vega points");
  const marks = chart.locator("g.role-mark path");
  await expect(marks).toHaveCount(101);
  await chart.scrollIntoViewIfNeeded();
  const edge = await marks.nth(75).boundingBox();
  const middle = await marks.nth(50).boundingBox();
  const start = { x: edge.x + edge.width / 2 - 2, y: edge.y + edge.height / 2 };
  const target = { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 };
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toBe("g:25..75");
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Pan", exact: true }).click();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await expect.soft.poll(window, { timeout: 2000 }).not.toBe("g:25..75");
  await page.mouse.move(start.x, start.y, { steps: 8 });
  await page.mouse.up();
  await expect.soft.poll(window, { timeout: 2000 }).toBe("g:25..75");
  await page.waitForTimeout(600); // The chart delays point clicks by 500 ms.
  expect.soft(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("parity")).toBeNull();
  await expect.soft(tile(page, "Rows").getByText("101", { exact: true })).toBeVisible({ timeout: 2000 });
});

test("Vega Pan ignores a drag starting on an axis label", async ({ page }) => {
  await open(page, "pan-filter", "#zoom=g:25..75");
  await shows(page, "Rows", "101");
  const chart = tile(page, "Vega points");
  await chart.scrollIntoViewIfNeeded();
  const labels = chart.locator('g.role-axis text').filter({ hasText: /^40$/ });
  await expect(labels).toHaveCount(2);
  const boxes = await Promise.all((await labels.all()).map(label => label.boundingBox()));
  const box = boxes.sort((a, b) => a.x - b.x)[0];
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Pan", exact: true }).click();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.soft.poll(window, { timeout: 2000 }).toBe("g:25..75");
});

for (const [config, filtered] of [["pan-filter", "both charts"], ["pan-peer", "only the peer"]]) {
  test(`a changed linked range clears held Pan history with ${filtered} filtered`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await open(page, config, "#zoom=g:25..75");
    await shows(page, "Rows", "101");
    const chart = tile(page, "ECharts points");
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const left = await chartPoint(page, "ECharts points", [25, 50]);
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await expect.poll(window).toBe("g:25..75");
    const panel = await openZoom(chart);
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + (center.x - left.x) * 0.4, center.y, { steps: 8 });
    await expect.poll(window).not.toBe("g:25..75");
    const reached = window();
    const maximum = page.getByLabel("n maximum");
    await maximum.focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("80");
    await page.keyboard.press("Enter");
    await shows(page, "Rows", "81");
    await page.mouse.up();
    await expect.soft.poll(window, { timeout: 2000 }).toBe(reached);
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await expect.soft(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled({ timeout: 2000 });
    const peer = await openZoom(tile(page, "Vega points"));
    await expect.soft(peer.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled({ timeout: 2000 });
  });
}

test("a filter during Pan commits the reached window and ends the drag", async ({ page }) => {
  await open(page, "tabbed-scatter");
  await shows(page, "Filtered rows", "101");
  const chart = tile(page, "First scatter");
  await expect(chart.getByRole("img")).toBeVisible();
  const a = await chartPoint(page, "First scatter", [0, 0]);
  const b = await chartPoint(page, "First scatter", [100, 100]);
  const width = b.x - a.x, height = a.y - b.y;
  const panel = await openZoom(chart);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  expect(window()).toBeNull();
  await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(window).toBe("pair:25..75");
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  await page.getByRole("button", { name: /^parity / }).click();
  await expect(page.getByRole("option", { name: "0", exact: true })).toBeVisible();
  const start = { x: a.x + width / 2, y: b.y + height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + width / 4, start.y, { steps: 8 });
  await page.getByRole("option", { name: "0", exact: true, includeHidden: true }).evaluate(option => option.click());
  await shows(page, "Filtered rows", "51");
  const reached = window();
  const [left, right] = reached.slice("pair:".length).split("..").map(Number);
  expect.soft(Math.abs(left - 12.5)).toBeLessThanOrEqual(100 / width);
  expect.soft(Math.abs(right - 62.5)).toBeLessThanOrEqual(100 / width);
  await page.mouse.move(start.x + width / 3, start.y);
  await page.mouse.up();
  await expect.poll(window).toBe(reached);
  await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
  await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  await expect.poll(window).toBe("pair:25..75");
});

test("a category filter during Pan retains surviving categories and Undo restores the previous window", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page, "linked-filter");
  await shows(page, "Rows", "101");
  const chart = tile(page, "A");
  const a = await chartPoint(page, "A", ["L0", 0]);
  const b = await chartPoint(page, "A", ["L100", 0]);
  const width = b.x - a.x;
  const categories = () => zoomCategories(page, "A");
  const labels = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => `L${start + i}`);
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(categories).toEqual(labels(25, 75));
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  const image = await chart.getByRole("img").boundingBox();
  const start = { x: a.x + width / 2, y: image.y + image.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + width / 4, start.y, { steps: 8 });
  await expect.poll(categories).not.toEqual(labels(25, 75));
  const reached = await categories();
  const minimum = page.getByLabel("n minimum");
  await minimum.fill("40");
  await minimum.press("Enter");
  await shows(page, "Rows", "61");
  await expect.poll(categories).toEqual(reached.filter(label => Number(label.slice(1)) >= 40));
  await page.mouse.move(start.x + width / 3, start.y);
  await page.mouse.up();
  await expect.poll(categories).toEqual(reached.filter(label => Number(label.slice(1)) >= 40));
  await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
  await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  await expect.poll(categories).toEqual(labels(40, 75));
});

for (const engine of ["ECharts", "Vega"]) {
  test(`${engine} Pan leaves the filter and selection unchanged`, async ({ page }) => {
    await countWorkerMessages(page);
    const title = engine === "ECharts" ? "Precipitation against temperature" : "Selected points";
    await open(page, engine === "ECharts" ? "selection" : "selected-points");
    const kpi = engine === "ECharts" ? "Readings" : "Selected rows";
    const count = engine === "ECharts" ? "270" : "101";
    await shows(page, kpi, count);
    const chart = tile(page, title);
    await expect(chart.getByRole("img")).toBeVisible();
    let plot;
    if (engine === "ECharts") {
      await expect(chart.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
      const a = await chartPoint(page, title, [10, 8]), b = await chartPoint(page, title, [15, 2]);
      plot = { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
    } else {
      await chart.getByRole("img").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
      const marks = chart.locator("g.mark-symbol path");
      await expect(marks).toHaveCount(101);
      const a = await marks.first().boundingBox(), b = await marks.last().boundingBox();
      plot = { left: a.x + a.width / 2, top: b.y + b.height / 2, width: b.x - a.x, height: a.y - b.y };
    }
    const panel = await openZoom(chart);
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(() => [...new URLSearchParams(new URL(page.url()).hash.slice(1)).keys()]).toEqual(["zoom"]);
    const pan = panel.getByRole("button", { name: "Pan", exact: true });
    await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await pan.click();
    const messages = await page.evaluate(() => window.zoomWorkerMessages);
    await dragQuarter(page, plot);
    await shows(page, kpi, count);
    expect.soft([...new URLSearchParams(new URL(page.url()).hash.slice(1)).keys()]).toEqual(["zoom"]);
    expect.soft(await page.evaluate(() => window.zoomWorkerMessages)).toBe(messages);
    if (engine === "Vega") {
      await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
      await pan.click();
      await dragQuarter(page, plot);
      await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).has("x")).toBe(true);
      await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).has("y")).toBe(true);
    }
  });
}

test("Pan preserves an existing ECharts rectangle and its filter values", async ({ page }) => {
  await open(page, "selection", "#temperature=10..15&precipitation=2..8");
  await shows(page, "Readings", "15");
  const title = "Precipitation against temperature";
  const chart = tile(page, title);
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  const inside = () => chartPoint(page, title, [12.4, 4.6]);
  await expect.poll(async () => paintedAt(page, title, await inside())).toBe(true);
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  const box = await chart.getByRole("img").boundingBox();
  const start = await inside();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + box.width * 0.05, start.y, { steps: 8 });
  await page.mouse.up();
  const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect.soft(params.get("temperature")).toBe("10..15");
  expect.soft(params.get("precipitation")).toBe("2..8");
  await shows(page, "Readings", "15");
  await expect.poll(async () => paintedAt(page, title, await inside())).toBe(true);
});

test("Pan preserves an existing authored Vega interval and its filter values", async ({ page }) => {
  await open(page, "selected-points", "#x=40..60&y=40..60");
  await shows(page, "Selected rows", "21");
  const chart = tile(page, "Selected points");
  const marks = chart.locator("g.mark-symbol path");
  await expect(marks).toHaveCount(101);
  const selected = () => marks.evaluateAll(nodes => nodes.map((node, i) => getComputedStyle(node).opacity === "1" ? i : null).filter(i => i !== null));
  const expected = Array.from({ length: 21 }, (_, i) => 40 + i);
  await expect.poll(selected).toEqual(expected);
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  const box = await chart.getByRole("img").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect.soft(params.get("x")).toBe("40..60");
  expect.soft(params.get("y")).toBe("40..60");
  await shows(page, "Selected rows", "21");
  await expect.poll(selected).toEqual(expected);
  const brush = chart.locator("g.rectangle_brush_bg path");
  await expect.poll(async () => (await brush.boundingBox())?.width ?? 0).toBeGreaterThan(0);
});

test("Rectangle and Zoom box replace Pan, and toggling Pan restores the previous tool", async ({ page }) => {
  await open(page, "selection");
  await shows(page, "Readings", "270");
  const chart = tile(page, "Precipitation against temperature");
  await expect(chart.getByRole("img")).toBeVisible();
  const rectangle = chart.getByRole("button", { name: "Rectangle", exact: true });
  const box = chart.getByRole("button", { name: "Zoom box", exact: true });
  await expect(rectangle).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveAttribute("aria-pressed", "false");
  const panel = await openZoom(chart);
  const pan = panel.getByRole("button", { name: "Pan", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  await expect(rectangle).toHaveAttribute("aria-pressed", "false");
  await box.click();
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await expect(chart.getByRole("button", { name: "Zoom", exact: true })).toBeVisible();
  await openZoom(chart);
  await pan.click();
  await rectangle.click();
  await expect(rectangle).toHaveAttribute("aria-pressed", "true");
  await expect(chart.getByRole("button", { name: "Zoom", exact: true })).toBeVisible();
  await box.click();
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await openZoom(chart);
  await pan.click();
  await expect(box).toHaveAttribute("aria-pressed", "false");
  await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
  await expect(pan).toHaveAttribute("aria-pressed", "true");
  await pan.click();
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await expect(rectangle).toHaveAttribute("aria-pressed", "false");
});

test("German Pan names expose its pressed state", async ({ page }) => {
  await open(page, "linked-controls-de");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  await expect(chart.getByRole("img")).toBeVisible();
  const panel = await openZoom(chart);
  const pan = panel.getByRole("button", { name: "Verschieben", exact: true });
  await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
  await pan.click();
  await expect(panel).toBeHidden();
  const toggle = chart.getByRole("button", { name: "Zoom, Verschieben an", exact: true });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(pan).toHaveAttribute("aria-pressed", "true");
  await pan.click();
  await expect(chart.getByRole("button", { name: "Zoom", exact: true })).toBeVisible();
});

for (const origin of ["ECharts points", "Vega points"]) for (const interruption of ["Escape", "pointercancel", "second finger"]) {
  test.describe(`${origin} ${interruption} cancellation`, () => {
  test.use({ hasTouch: interruption === "second finger" });
  test(`Pan cancelled by ${interruption} restores the starting window without an undo step`, async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, origin);
    await expect(chart.getByRole("img")).toBeVisible();
    const plot = await numericPlot(page, origin);
    const panel = await openZoom(chart);
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    expect(window()).toBeNull();
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(window).toBe("numbers:25..75");
    const pointY = () => origin === "Vega points"
      ? chart.locator("g.role-mark path").nth(10).boundingBox().then(box => box.y)
      : chart.getByRole("img").evaluate(async node => {
        const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
        return (await import(charts.url)).getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [50, 50])[1];
      });
    const initialY = await pointY();
    const pan = panel.getByRole("button", { name: "Pan", exact: true });
    await expect(pan).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await pan.click();
    await expect(panel).toBeHidden();
    const start = { x: plot.left + plot.width / 2, y: plot.top + plot.height / 2 };
    const moved = { x: start.x + plot.width / 4, y: start.y + plot.height / 4 };
    if (interruption === "second finger") {
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
      await touch("touchStart", [{ ...start, id: 1 }]);
      await touch("touchMove", [{ ...moved, id: 1 }]);
      await touch("touchStart", [{ ...moved, id: 1 }, { x: moved.x + 20, y: moved.y, id: 2 }]);
      await touch("touchEnd", []);
    } else {
      await page.evaluate(() => document.addEventListener("pointerdown", event => { window.panPointer = { id: event.pointerId, target: event.target }; }, { capture: true, once: true }));
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(moved.x, moved.y, { steps: 8 });
      if (interruption === "Escape") await page.keyboard.press("Escape");
      else await page.evaluate(() => window.panPointer.target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: window.panPointer.id, pointerType: "mouse", isPrimary: true })));
      await page.mouse.move(moved.x + 10, moved.y + 10);
      await page.mouse.up();
    }
    await expect.poll(window).toBe("numbers:25..75");
    expect.soft(Math.abs((await pointY()) - initialY)).toBeLessThanOrEqual(1);
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
    await expect.poll(window).toBeNull();
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  });
  });
}

async function paintedAt(page, title, point) {
  return tile(page, title).getByRole("img").evaluate((node, point) => {
    const box = node.getBoundingClientRect();
    const x = point.x - box.x;
    const y = point.y - box.y;
    return [...node.querySelectorAll("canvas")].some(canvas => {
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      return canvas.getContext("2d").getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3] > 0;
    });
  }, point);
}
const xLabels = (page, title) => tile(page, title).getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  return chart.getModel().getComponent("xAxis").axis.getViewLabels().map(label => label.formattedLabel);
});
const zoomWindow = (page, title, index = 0) => tile(page, title).getByRole("img").evaluate(async (node, index) => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const { start, end } = chart.getOption().dataZoom[index];
  return { start, end };
}, index);
const zoomCategories = (page, title) => tile(page, title).getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const option = chart.getOption();
  const { startValue, endValue } = option.dataZoom[0];
  const data = option.xAxis[0].data;
  const start = typeof startValue === "number" ? startValue : data.indexOf(startValue);
  const end = typeof endValue === "number" ? endValue : data.indexOf(endValue);
  return data.slice(start, end + 1);
});

// The title's letters a reader cannot see or reach beside Collapse: a heading's box may end before the button while its text runs under it.
const lettersUnderCollapse = (heading, collapse) => heading.evaluate((heading, collapse) => {
  const button = collapse.getBoundingClientRect();
  const text = heading.firstChild, range = document.createRange();
  let covered = "";
  for (let i = 0; i < text.length; i++) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    for (const box of range.getClientRects()) {
      if (!box.width) continue;
      const under = box.left < button.right && box.right > button.left && box.top < button.bottom && box.bottom > button.top;
      if (under || !heading.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) covered += text.data[i];
    }
  }
  return covered;
}, collapse);

// Measured from an origin/main a019f799 offline build of layout-vega.yaml in Chromium at 844px height.
for (const [width, values, scales] of [[320, [[424, 88], [444, 108]], [["160%", 3], ["200%", 4]]], [390, [[404, 68], [404, 68]], [["200%", 3]]]]) {
  test(`German Vega tile layout matches the original at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "layout-vega");
    const original = async () => {
      for (const [i, title] of ["Temperatur und Niederschlag", "Tageshöchsttemperaturen im Zeitverlauf"].entries()) {
        const chart = tile(page, title), image = chart.getByRole("img");
        await expect(image).toBeVisible();
        const card = await chart.boundingBox(), plot = await image.boundingBox();
        expect.soft(card.height, title).toBeCloseTo(values[i][0], 0);
        expect.soft(plot.y - card.y, title).toBeCloseTo(values[i][1], 0);
      }
    };
    await original();
    // Enlarged text leaves no room beside the title: the toolbar goes under it, and the three words stay whole on at
    // most three lines, clear of Collapse. At 320px doubled "Niederschlag" is wider than the tile and breaks once, as on
    // the original. Back at the reader's own size the tile is as it was.
    const chart = tile(page, "Temperatur und Niederschlag");
    const edit = chart.getByRole("button", { name: "Auswahl bearbeiten", exact: true });
    for (const [scale, lines] of scales) {
      await page.evaluate(scale => { document.documentElement.style.fontSize = scale; }, scale);
      const measure = async () => chart.getByRole("heading").evaluate((heading, collapse) => {
        const box = heading.getBoundingClientRect();
        return { lines: Math.round(box.height / parseFloat(getComputedStyle(heading).lineHeight)), bottom: box.bottom, right: box.right, collapse: collapse.getBoundingClientRect().left, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      }, await chart.getByRole("button", { name: "Temperatur und Niederschlag einklappen", exact: true }).elementHandle());
      await expect.poll(async () => (await edit.boundingBox()).y - (await measure()).bottom, `toolbar under the title at ${scale}`).toBeGreaterThanOrEqual(0);
      const shown = await measure();
      expect.soft(shown.lines, `title lines at ${scale}`).toBeLessThanOrEqual(lines);
      expect.soft(shown.right, `title clear of Collapse at ${scale}`).toBeLessThanOrEqual(shown.collapse + 0.5);
      expect.soft(shown.overflow, `page overflow at ${scale}`).toBeLessThanOrEqual(0);
      const collapse = chart.getByRole("button", { name: "Temperatur und Niederschlag einklappen", exact: true });
      await collapse.focus();
      expect.soft(await lettersUnderCollapse(chart.getByRole("heading"), await collapse.elementHandle()), `title letters under Collapse at ${scale}`).toBe("");
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await expect.poll(async () => (await chart.boundingBox()).height).toBeCloseTo(values[0][0], 0);
    await original();
    if (width !== 320) return;
    // A derived shell's heading is its own (shell.md, Roles): its inline wrapping stays, and at doubled text no letter of
    // "Niederschlag" lies under the focused Collapse or takes its presses there.
    await open(page, "layout-derived", "#meter=20..40");
    const derived = tile(page, "Niederschlag"), heading = derived.getByRole("heading");
    await expect(derived.getByRole("button", { name: "Auswahl bearbeiten", exact: true })).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const collapse = derived.getByRole("button", { name: "Niederschlag einklappen", exact: true });
    await collapse.focus();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); // the resized row has been measured
    expect.soft(await lettersUnderCollapse(heading, await collapse.elementHandle()), "title letters under Collapse in a derived shell").toBe("");
    expect.soft(await heading.evaluate(node => node.style.overflowWrap), "the derived shell's inline wrapping").toBe("anywhere");
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "page overflow in a derived shell").toBeLessThanOrEqual(0);
  });
}

test("Vega reset belongs to its zoom panel rather than its toolbar", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "Vega points");
  await expect(chart.getByRole("img")).toBeVisible();
  const actions = chart.getByRole("group", { name: "Chart actions" });
  await expect(actions.getByRole("button", { name: "Zoom", exact: true })).toBeVisible();
  await expect.soft(actions.getByRole("button", { name: "Reset zoom", exact: true })).toHaveCount(0, { timeout: 3000 });
  const panel = await openZoom(chart);
  await expect(panel.getByRole("button", { name: "Reset zoom", exact: true })).toBeVisible({ timeout: 3000 });
});

// Measured from a real origin/main a019f799 build of fixtures/hand/acceptance.yaml in Chromium,
// at 900px height, after both chart images rendered. Values are tile height, chart top and left relative to tile.
for (const [width, expected] of [
  [1920, [[396, 60, 16], [396, 60, 16]]],
  [1440, [[396, 60, 16], [396, 60, 16]]],
  [1280, [[396, 60, 16], [396, 60, 16]]],
  [1024, [[404, 68, 16], [404, 60, 16]]],
  [390, [[404, 68, 16], [396, 60, 16]]],
]) {
  test(`chart tiles retain their original layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "acceptance");
    await shows(page, "Revenue", "$2,260.50");
    for (const [index, title] of ["Revenue vs target by region", "Revenue by channel"].entries()) {
      const chart = tile(page, title);
      const image = chart.getByRole("img");
      await expect(image).toBeVisible();
      const tileBox = await chart.boundingBox();
      const imageBox = await image.boundingBox();
      for (const [actual, reference] of [[tileBox.height, expected[index][0]], [imageBox.y - tileBox.y, expected[index][1]], [imageBox.x - tileBox.x, expected[index][2]]]) {
        expect(Math.abs(actual - reference), `${title} at ${width}px: ${actual} vs ${reference}`).toBeLessThanOrEqual(1);
      }
    }
  });
}

for (const origin of ["ECharts points", "Vega points"]) {
  test(`${origin} zoom panel opens, stays open, and closes by button, Escape, and outside press`, async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, origin);
    const actions = chart.getByRole("group", { name: "Chart actions" });
    const toggle = actions.getByRole("button", { name: "Zoom", exact: true });
    const panel = chart.getByRole("group", { name: "Zoom", exact: true });
    const peer = tile(page, origin === "ECharts points" ? "Vega points" : "ECharts points");
    const peerToggle = peer.getByRole("group", { name: "Chart actions" }).getByRole("button", { name: "Zoom", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Zoom in", "Zoom out", "Undo zoom", "Move left", "Move right", "Move down", "Move up"]) {
      await expect(panel.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await panel.getByRole("button", { name: "Move right", exact: true }).click();
    await expect(panel).toBeVisible();
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    await undo.click();
    await undo.click();
    await expect(undo).toBeDisabled();
    expect(await panel.evaluate(node => node.contains(document.activeElement))).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await peerToggle.click();
    await expect(panel).toBeHidden();
    await expect(peer.getByRole("group", { name: "Zoom", exact: true })).toBeVisible();
    await page.getByRole("heading", { name: "Linked controls", exact: true }).click();
    await expect(peer.getByRole("group", { name: "Zoom", exact: true })).toBeHidden();
  });

  test(`${origin} buttons share linked zoom history with the peer`, async ({ page }) => {
    await countHashWrites(page);
    await countWorkerMessages(page);
    const errors = await open(page, "linked-controls");
    const peer = origin === "ECharts points" ? "Vega points" : "ECharts points";
    await shows(page, "Rows", "21");
    await expect(tile(page, "ECharts points").getByRole("img")).toBeVisible();
    await expect(tile(page, "Vega points").getByRole("img")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    const marks = tile(page, "Vega points").locator("g.role-mark path");
    await expect(marks).toHaveCount(21);
    const echartsGap = async () => {
      const a = await chartPoint(page, "ECharts points", [40, 40]);
      const b = await chartPoint(page, "ECharts points", [60, 60]);
      return Math.abs(a.x - b.x);
    };
    const vegaGap = async () => Math.abs((await marks.nth(8).boundingBox()).x - (await marks.nth(12).boundingBox()).x);
    const baseline = { e: await echartsGap(), v: await vegaGap() };
    expect(baseline.e).toBeGreaterThan(0);
    expect(baseline.v).toBeGreaterThan(0);
    const messages = await page.evaluate(() => window.zoomWorkerMessages);
    expect(messages).toBeGreaterThan(0); // the worker was observed during initial queries
    const button = (title, name) => tile(page, title).getByRole("button", { name, exact: true });
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await openZoom(tile(page, origin));
    await expect(button(origin, "Zoom in")).toBeEnabled({ timeout: 1500 });
    for (const title of [origin, peer]) {
      await openZoom(tile(page, title));
      await expect(button(title, "Zoom in")).toBeEnabled();
      await expect(button(title, "Zoom out")).toBeDisabled();
      await expect(button(title, "Undo zoom")).toBeDisabled();
      await expect(button(title, "Reset zoom")).toBeVisible();
      for (const name of ["Move left", "Move right", "Move down", "Move up"]) await expect(button(title, name)).toBeVisible();
    }
    await openZoom(tile(page, origin));
    await button(origin, "Zoom in").click();
    await expect.poll(window).toBe("numbers:25..75");
    await expect.poll(echartsGap).toBeGreaterThan(baseline.e * 1.5);
    await expect.poll(vegaGap).toBeGreaterThan(baseline.v * 1.5);
    expect(await hashWrites(page)).toBe(1);
    const echarts40 = async () => (await chartPoint(page, "ECharts points", [40, 40])).x;
    const vega40 = async () => (await marks.nth(8).boundingBox()).x;
    const beforeMove = { e: await echarts40(), v: await vega40() };
    await button(origin, "Move right").click();
    await expect.poll(window).toBe("numbers:37.5..87.5");
    await expect.poll(echarts40).toBeLessThan(beforeMove.e - baseline.e);
    await expect.poll(vega40).toBeLessThan(beforeMove.v - baseline.v);
    expect(await hashWrites(page)).toBe(2);
    await openZoom(tile(page, peer));
    await button(peer, "Undo zoom").click();
    await expect.poll(window).toBe("numbers:25..75");
    await expect.poll(echarts40).toBeCloseTo(beforeMove.e, 0);
    await expect.poll(vega40).toBeCloseTo(beforeMove.v, 0);
    expect(await hashWrites(page)).toBe(3);
    await openZoom(tile(page, origin));
    await button(origin, "Undo zoom").click();
    await expect.poll(window).toBeNull();
    await expect.poll(echartsGap).toBeCloseTo(baseline.e, 0);
    await expect.poll(vegaGap).toBeCloseTo(baseline.v, 0);
    expect(await hashWrites(page)).toBe(4);
    await expect(button(origin, "Undo zoom")).toBeDisabled();
    await openZoom(tile(page, peer));
    await expect(button(peer, "Undo zoom")).toBeDisabled();
    await shows(page, "Rows", "21");
    await page.getByRole("heading", { name: "Linked controls", exact: true }).click();
    await pageHash(page); // also catch deferred work after an unrelated input
    expect(await page.evaluate(() => window.zoomWorkerMessages)).toBe(messages);
    expect(errors).toEqual([]);
  });
}

test("a box creates one history step and loading or resetting clears it", async ({ page }) => {
  const errors = await open(page, "sync");
  const first = "Daily temperatures", peer = "Daily rainfall";
  await shows(page, "Readings", "270");
  await expect(zoomBox(page, first)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await boxZoom(page, first, ["2025-02-01", 6], ["2025-02-28", 14]);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toBe("days:2025-02-01..2025-02-28");
  const link = page.url();
  const undo = title => tile(page, title).getByRole("button", { name: "Undo zoom", exact: true });
  await openZoom(tile(page, peer));
  await expect(undo(peer)).toBeEnabled({ timeout: 1500 });
  await undo(peer).click();
  await expect.poll(window).toBeNull();
  await openZoom(tile(page, first));
  await expect(undo(first)).toBeDisabled();
  await page.goto(link);
  await shows(page, "Readings", "270");
  expect(window()).toBe("days:2025-02-01..2025-02-28");
  await openZoom(tile(page, first));
  await expect(undo(first)).toBeDisabled();
  await tile(page, first).getByRole("button", { name: "Zoom in", exact: true }).click();
  await openZoom(tile(page, peer));
  await expect(undo(peer)).toBeEnabled();
  await resetZoom(page, peer).click();
  await expect.poll(window).toBeNull();
  await openZoom(tile(page, first));
  await expect(undo(first)).toBeDisabled();
  await tile(page, first).getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(window).toBeNull();
  await openZoom(tile(page, peer));
  await expect(undo(peer)).toBeDisabled();
  await boxZoom(page, first, ["2025-02-01", 6], ["2025-02-28", 14]);
  await expect.poll(window).toBe("days:2025-02-01..2025-02-28");
  await openZoom(tile(page, peer));
  await expect(undo(peer)).toBeEnabled();
  const point = await chartPoint(page, first, ["2025-02-15", 10]);
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(window).toBeNull();
  await openZoom(tile(page, peer));
  await expect(undo(peer)).toBeDisabled();
  await page.evaluate(() => { location.hash = "zoom=days:2025-02-01..2025-02-28"; });
  await expect.poll(window).toBe("days:2025-02-01..2025-02-28");
  await expect(undo(peer)).toBeDisabled();
  await shows(page, "Readings", "270");
  expect(errors).toEqual([]);
});

// Spec 0022 §3: a loaded link starts with an empty history. 0–100 halves to 25–75; 10–40 and no window come with the link.
test("a link that brings another window, or none, leaves nothing to undo", async ({ page }) => {
  const errors = await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const button = (title, name) => tile(page, title).getByRole("button", { name, exact: true });
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await openZoom(tile(page, "ECharts points"));
  await expect(button("ECharts points", "Zoom in")).toBeEnabled();
  await button("ECharts points", "Zoom in").click();
  await expect.poll(window).toBe("numbers:25..75");
  await openZoom(tile(page, "Vega points"));
  await expect(button("Vega points", "Undo zoom")).toBeEnabled();
  await page.evaluate(() => { location.hash = "zoom=numbers:10..40"; });
  await expect.poll(window).toBe("numbers:10..40");
  for (const title of ["ECharts points", "Vega points"]) {
    await openZoom(tile(page, title));
    await expect(button(title, "Undo zoom")).toBeDisabled();
  }
  await button("Vega points", "Zoom in").click();
  await expect.poll(window).toBe("numbers:17.5..32.5");
  await openZoom(tile(page, "ECharts points"));
  await expect(button("ECharts points", "Undo zoom")).toBeEnabled();
  await page.evaluate(() => { location.hash = ""; });
  await expect.poll(window).toBeNull();
  for (const title of ["ECharts points", "Vega points"]) {
    await openZoom(tile(page, title));
    await expect(button(title, "Undo zoom")).toBeDisabled();
  }
  await shows(page, "Rows", "21");
  expect(errors).toEqual([]);
});

for (const title of ["ECharts points", "Vega points"]) {
  test(`${title} zoom panel works by keyboard alone`, async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, title);
    const toggle = chart.getByRole("group", { name: "Chart actions" }).getByRole("button", { name: "Zoom", exact: true });
    await expect(toggle).toBeVisible();
    const panel = chart.getByRole("group", { name: "Zoom", exact: true });
    const tabTo = async control => {
      for (let i = 0; i < 80 && !(await control.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
    };
    await tabTo(toggle);
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    const windowValue = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await tabTo(panel.getByRole("button", { name: "Zoom in", exact: true }));
    await page.keyboard.press("Enter");
    await expect.poll(windowValue).toBe("numbers:25..75");
    await tabTo(panel.getByRole("button", { name: "Undo zoom", exact: true }));
    await page.keyboard.press("Enter");
    await expect.poll(windowValue).toBeNull();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
  });
}

test("a panel tooltip does not cover panel buttons at doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "linked-controls-de");
  await shows(page, "Rows", "21");
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const chart = tile(page, "ECharts points");
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Vergrößern", exact: true }).click();
  const undo = panel.getByRole("button", { name: "Zoom rückgängig", exact: true });
  await undo.focus();
  await expect(undo).toBeFocused();
  const tooltip = panel.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  const tip = await tooltip.boundingBox();
  const buttons = panel.getByRole("button");
  for (let i = 0; i < await buttons.count(); i++) {
    const button = await buttons.nth(i).boundingBox();
    const overlaps = tip.x < button.x + button.width && tip.x + tip.width > button.x && tip.y < button.y + button.height && tip.y + tip.height > button.y;
    expect(overlaps, `tooltip covers ${await buttons.nth(i).getAttribute("aria-label")}`).toBe(false);
  }
});

test("German zoom controls remain keyboard reachable at narrow doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const errors = await open(page, "linked-controls-de");
  await shows(page, "Rows", "21");
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const chart = tile(page, "ECharts points");
  const toggle = chart.getByRole("group", { name: "Diagrammaktionen" }).getByRole("button", { name: "Zoom", exact: true });
  for (let i = 0; i < 50 && !(await toggle.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = chart.getByRole("group", { name: "Zoom", exact: true });
  const button = name => panel.getByRole("button", { name, exact: true });
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(button("Vergrößern")).toBeEnabled({ timeout: 1500 });
  for (const name of ["Verkleinern", "Zoom rückgängig", "Nach links", "Nach rechts", "Nach unten", "Nach oben"]) {
    await expect(button(name)).toHaveCount(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const tabAndEnter = async name => {
    await expect(button(name)).toBeEnabled();
    const key = await button(name).evaluate(node => (node.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING ? "Shift+Tab" : "Tab"));
    for (let i = 0; i < 50 && !(await button(name).evaluate(node => node === document.activeElement)); i++) await page.keyboard.press(key);
    await expect(button(name)).toBeFocused();
    const box = await button(name).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await page.keyboard.press("Enter");
  };
  await tabAndEnter("Vergrößern");
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("numbers:25..75");
  for (const name of ["Nach rechts", "Nach unten", "Nach oben", "Nach links", "Verkleinern", "Vergrößern"]) await tabAndEnter(name);
  await tabAndEnter("Zoom rückgängig");
  await expect(button("Zoom rückgängig")).toBeEnabled();
  for (let i = 0; i < 10 && await button("Zoom rückgängig").isEnabled(); i++) await tabAndEnter("Zoom rückgängig");
  await expect(button("Zoom rückgängig")).toBeDisabled();
  expect(await panel.evaluate(node => node.contains(document.activeElement))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});

for (const title of ["ECharts points", "Vega points"]) for (const [width, doubled] of [[390, false], [320, false], [320, true]]) {
  test(`${title} controls remain pressable at ${width}px${doubled ? " with doubled text" : ""}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    if (doubled) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    const chart = tile(page, title);
    const press = async control => {
      await control.scrollIntoViewIfNeeded();
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      expect(await control.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), { x, y }), `control centre is covered in ${title}`).toBe(true);
      await page.mouse.click(x, y);
    };
    await press(chart.getByRole("button", { name: `Collapse ${title}` }));
    await press(chart.getByRole("button", { name: `Expand ${title}` }));
    const actions = chart.getByRole("group", { name: "Chart actions" });
    await expect(actions.getByRole("button", { name: "Zoom", exact: true })).toBeVisible();
    const buttons = actions.getByRole("button");
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const button = buttons.nth(i);
      if (await button.isEnabled()) await press(button);
    }
    await press(chart.getByRole("combobox", { name: `Download ${title}` }));
    await page.keyboard.press("Escape");
    if (width === 320 && doubled) {
      const panel = await openZoom(chart);
      for (const name of ["Zoom in", "Move left", "Move right", "Move up", "Move down", "Zoom out", "Undo zoom"]) {
        const button = panel.getByRole("button", { name, exact: true });
        await expect(button).toBeEnabled();
        await press(button);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

test("dispatched ctrl wheel zooms an ECharts canvas", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const point = await chartPoint(page, "ECharts points", [50, 50]);
  await tile(page, "ECharts points").getByRole("img").locator("canvas").first().evaluate((canvas, point) => {
    canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
  }, point);
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toMatch(/^numbers:/);
});

for (const interruption of ["Undo zoom", "Zoom in"]) {
  test(`wheel zoom after ${interruption} creates a separate undo step`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    await chart.getByRole("group", { name: "Chart actions" }).getByRole("button", { name: "Zoom", exact: true }).click();
    const panel = chart.getByRole("group", { name: "Zoom", exact: true });
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    const point = await chartPoint(page, "ECharts points", [50, 50]);
    const action = await panel.getByRole("button", { name: interruption, exact: true }).elementHandle();
    const result = await chart.evaluate((node, { point, action }) => {
      const canvas = node.querySelector('[role="img"] canvas');
      const windowValue = () => new URLSearchParams(location.hash.slice(1)).get("zoom");
      const wheel = () => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
      const start = performance.now();
      wheel();
      const afterFirst = windowValue();
      action.click();
      const beforeSecond = windowValue();
      const elapsed = performance.now() - start;
      wheel();
      return { afterFirst, beforeSecond, afterSecond: windowValue(), elapsed };
    }, { point, action });
    expect(result.elapsed, `wheel events must be less than 300 ms apart; measured ${result.elapsed.toFixed(1)} ms`).toBeLessThan(300);
    expect(result.afterFirst).toMatch(/^numbers:/);
    expect(result.beforeSecond).not.toBe(result.afterFirst);
    if (interruption === "Undo zoom") expect(result.beforeSecond).toBeNull();
    expect(result.afterSecond).not.toBe(result.beforeSecond);
    const windowValue = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    const beforeSecond = result.beforeSecond;
    await undo.click();
    await expect.poll(windowValue).toBe(beforeSecond);
  });
}

test("wheel ticks separated by another group have separate undo steps", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 2400 });
  await open(page, "wheel-groups");
  await shows(page, "Rows", "101");
  const b = await chartPoint(page, "B", [50, 50]);
  const c = await chartPoint(page, "C", [50, 50]);
  const bCanvas = await tile(page, "B").getByRole("img").locator("canvas").first().elementHandle();
  const cCanvas = await tile(page, "C").getByRole("img").locator("canvas").first().elementHandle();
  const result = await page.evaluate(async ({ b, c, bCanvas, cCanvas }) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    let count = 0;
    const base = performance.now();
    window.addEventListener("wheel", event => Object.defineProperty(event, "timeStamp", { value: base + count++ * 100 }), { capture: true, once: false });
    const tick = (canvas, point) => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
    const value = () => new URLSearchParams(location.hash.slice(1)).get("zoom");
    tick(bCanvas, b); const afterB = value();
    tick(cCanvas, c); const afterC = value();
    const { start, end } = echarts.getInstanceByDom(cCanvas.closest('[role="img"]')).getOption().dataZoom[0];
    tick(bCanvas, b); return { afterB, afterC, afterLast: value(), cWindow: { start, end } };
  }, { b, c, bCanvas, cCanvas });
  const values = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom") || "";
  expect(result.afterB).toMatch(/^g:/);
  expect(result.afterLast).not.toBe(result.afterC);
  const cWindow = result.cWindow;
  expect(cWindow.start).toBeGreaterThan(0);
  await expect.soft.poll(() => zoomWindow(page, "C"), { timeout: 2000 }).toEqual(cWindow);
  const undo = (await openZoom(tile(page, "B"))).getByRole("button", { name: "Undo zoom", exact: true });
  await undo.click();
  await expect.soft.poll(values, { timeout: 2000 }).toContain(result.afterB);
  await expect.soft(undo).toBeEnabled({ timeout: 2000 });
  await expect.soft.poll(() => zoomWindow(page, "C"), { timeout: 2000 }).toEqual(cWindow);
  if (await undo.isEnabled()) await undo.click();
  await expect.soft.poll(() => zoomWindow(page, "B"), { timeout: 2000 }).toEqual({ start: 0, end: 100 });
  await expect.soft.poll(() => zoomWindow(page, "C"), { timeout: 2000 }).toEqual(cWindow);
  await expect.soft(undo).toBeDisabled({ timeout: 2000 });
});

test("wheel after a zoom and its undo starts a separate step", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page, "linked-filter");
  await shows(page, "Rows", "101");
  const panel = await openZoom(tile(page, "B"));
  const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
  const zoom = await panel.getByRole("button", { name: "Zoom in", exact: true }).elementHandle();
  const undoHandle = await undo.elementHandle();
  const point = await chartPoint(page, "B", [50, 50]);
  const canvas = await tile(page, "B").getByRole("img").locator("canvas").first().elementHandle();
  const first = await page.evaluate(({ canvas, point, zoom, undoHandle }) => {
    let count = 0;
    const base = performance.now();
    window.addEventListener("wheel", event => Object.defineProperty(event, "timeStamp", { value: base + count++ * 100 }), { capture: true });
    const tick = () => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
    tick();
    const first = new URLSearchParams(location.hash.slice(1)).get("zoom");
    zoom.click();
    const afterZoom = new URLSearchParams(location.hash.slice(1)).get("zoom");
    undoHandle.click();
    const afterUndo = new URLSearchParams(location.hash.slice(1)).get("zoom");
    tick();
    return { first, afterZoom, afterUndo };
  }, { canvas, point, zoom, undoHandle });
  expect(first.first).toMatch(/^g:/);
  expect(first.afterZoom).not.toBe(first.first);
  expect(first.afterUndo).toBe(first.first);
  const value = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await undo.click();
  await expect.soft.poll(value, { timeout: 2000 }).toBe(first.first);
  await expect.soft(undo).toBeEnabled({ timeout: 2000 });
  if (await undo.isEnabled()) await undo.click();
  await expect.soft.poll(value, { timeout: 2000 }).toBeNull();
  await expect.soft(undo).toBeDisabled();
});

test("wheel zoom groups short pauses into one undo and long pauses into two", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 400 });
  const errors = await open(page, "linked-controls");
  const title = "ECharts points";
  await shows(page, "Rows", "21");
  const point = await chartPoint(page, title, [50, 50]);
  await page.mouse.move(point.x, point.y);
  const beforeScroll = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(beforeScroll);
  expect(new URL(page.url()).hash).toBe("");
  const centered = await chartPoint(page, title, [50, 50]);
  await page.mouse.move(centered.x, centered.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(100);
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toMatch(/^numbers:/);
  const panel = await openZoom(tile(page, "Vega points"));
  const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
  await expect(undo).toBeEnabled({ timeout: 1500 });
  await undo.click();
  await expect.poll(window).toBeNull();
  await expect(undo).toBeDisabled();
  const next = await chartPoint(page, title, [50, 50]);
  await page.mouse.move(next.x, next.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await expect.poll(window).toMatch(/^numbers:/);
  const first = window();
  await page.waitForTimeout(600);
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(window).not.toBe(first);
  await openZoom(tile(page, "Vega points"));
  await undo.click();
  await expect.poll(window).toBe(first);
  await undo.click();
  await expect.poll(window).toBeNull();
  await expect(undo).toBeDisabled();
  await shows(page, "Rows", "21");
  expect(errors).toEqual([]);
});

test("filter refresh keeps history for an unchanged domain and clears it for a changed domain", async ({ page }) => {
  const errors = await open(page, "hand");
  await shows(page, "Revenue", "$2,260.50");
  const stable = tile(page, "Daily revenue");
  const changing = tile(page, "Revenue by sales day");
  await expect(stable.getByRole("img")).toBeVisible();
  await expect(changing.getByRole("img")).toBeVisible();
  const control = (chart, name) => chart.getByRole("button", { name, exact: true });
  await openZoom(stable);
  await expect(control(stable, "Zoom in")).toBeEnabled({ timeout: 1500 });
  await control(stable, "Zoom in").click();
  await expect(control(stable, "Undo zoom")).toBeEnabled();
  const zoomPart = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  const before = zoomPart();
  expect(before).not.toBeNull();
  await page.evaluate(() => { location.hash += "&region=EU"; });
  await shows(page, "Revenue", "$850.00");
  expect(zoomPart()).toBe(before); // only the filter changed: the link kept its window
  await expect(control(stable, "Undo zoom")).toBeEnabled(); // daily series includes every day even when region changes
  await control(stable, "Undo zoom").click();
  await expect(control(stable, "Undo zoom")).toBeDisabled();
  await openZoom(changing);
  await control(changing, "Zoom in").click();
  await expect(control(changing, "Undo zoom")).toBeEnabled();
  await page.getByLabel("From", { exact: true }).fill("2025-02-15");
  await openZoom(changing);
  await expect(control(changing, "Undo zoom")).toBeDisabled();
  expect(errors).toEqual([]);
});

test.describe("Pan pinch", () => {
  test.use({ hasTouch: true });
  for (const steps of [1, 4]) test(`full-view Pan pinch with ${steps} move(s) matches Zoom box and is one step`, async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    const cdp = await page.context().newCDPSession(page);
    const points = distance => [{ x: center.x - distance, y: center.y, id: 1 }, { x: center.x + distance, y: center.y, id: 2 }];
    const pinch = async () => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(40) });
      for (let i = 1; i <= steps; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(40 + 60 * i / steps) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await expect(zoomBox(page, "ECharts points")).toHaveAttribute("aria-pressed", "true");
    await pinch();
    await expect.poll(window).toMatch(/^numbers:/);
    const expected = window();
    const panel = await openZoom(chart);
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    await undo.click();
    await expect.poll(window).toBeNull();
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    await pinch();
    await expect.soft.poll(window, { timeout: 1500 }).toBe(expected);
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await expect.soft(undo).toBeEnabled({ timeout: 1500 });
    if (await undo.isEnabled()) await undo.click();
    await expect.soft.poll(window).toBeNull();
    await expect.soft(undo).toBeDisabled();
  });
  test("a second finger landing without movement adds no Pan step", async ({ page }) => {
    await open(page, "linked-controls", "#zoom=numbers:25..75");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const panel = await openZoom(chart);
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{...center, id: 1}] });
    const mark = tile(page, "Vega points").locator("g.role-mark path").nth(8);
    await expect(mark).toBeVisible();
    await mark.evaluate(node => {
      window.landingFrames = [];
      window.captureLanding = true;
      const sample = () => {
        if (!window.captureLanding) return;
        window.landingFrames.push(node.getBoundingClientRect().x);
        requestAnimationFrame(sample);
      };
      sample();
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{...center, id: 1}, {x: center.x + 40, y: center.y, id: 2}] });
    await page.waitForTimeout(150);
    const frames = await page.evaluate(() => { window.captureLanding = false; return window.landingFrames; });
    expect(frames.length).toBeGreaterThan(2);
    expect(Math.max(...frames) - Math.min(...frames)).toBeLessThan(1);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await expect.soft.poll(window, { timeout: 2000 }).toBe("numbers:25..75");
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await expect.soft(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled({ timeout: 2000 });
  });
  test("Reset of an unrelated group does not commit a cancelled Pan", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await open(page, "isolated-controls", "#zoom=numbers:25..75&zoom=other:20..80");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    const other = tile(page, "Other group");
    const mark = tile(page, "Vega points").locator("g.role-mark path").nth(8);
    await expect(mark).toBeVisible();
    const initialX = (await mark.boundingBox()).x;
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const panel = await openZoom(chart);
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const first = { x: center.x, y: center.y, id: 1 };
    const moved = { ...first, x: first.x + 34 };
    await touch("touchStart", [first]);
    await touch("touchMove", [moved]);
    const reset = other.getByRole("button", { name: "Reset zoom", exact: true });
    await other.getByRole("button", { name: "Zoom", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(reset).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => zoomWindow(page, "Other group")).toEqual({ start: 0, end: 100 });
    await touch("touchStart", [moved, { x: moved.x + 20, y: moved.y, id: 2 }]);
    await touch("touchEnd", []);
    const windows = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).getAll("zoom");
    await expect.soft.poll(windows, { timeout: 2000 }).toEqual(["numbers:25..75"]);
    await expect.soft.poll(() => zoomWindow(page, "ECharts points"), { timeout: 2000 }).toEqual({ start: 25, end: 75 });
    await expect.soft.poll(async () => Math.abs((await mark.boundingBox()).x - initialX), { timeout: 2000 }).toBeLessThanOrEqual(1);
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await expect.soft(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled({ timeout: 2000 });
  });
  for (const move of [0, 45]) test(`anchored Pan landing and ${move}px movement preserve a brush after the click delay`, async ({ page }) => {
    await open(page, "pan-brush", "#n=15..85&zoom=g:25..75");
    await shows(page, "Rows", "71");
    const chart = tile(page, "ECharts points");
    const plot = await numericPlot(page, "ECharts points");
    const x = plot.left + plot.width / 2, y = plot.top + plot.height * 0.85;
    const panel = await openZoom(chart);
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const first = { x: x - 40, y, id: 1 };
    await touch("touchStart", [first]);
    await page.waitForTimeout(560);
    await touch("touchStart", [first, { x: x + 40, y, id: 2 }]);
    if (move) await touch("touchMove", [first, { x: x + 40 + move, y, id: 2 }]);
    await touch("touchEnd", []);
    await page.waitForTimeout(600);
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("n")).toBe("15..85");
    await shows(page, "Rows", "71");
  });
  test("regripping a Pan pinch keeps the reached window and one undo", async ({ page }) => {
    await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const panel = await openZoom(chart);
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const point = (x, id) => ({ x: center.x + x, y: center.y, id });
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await touch("touchStart", [point(-40, 1), point(40, 2)]);
    for (const d of [52, 64, 76, 88]) await touch("touchMove", [point(-d, 1), point(d, 2)]);
    await expect.poll(window).toMatch(/^numbers:/);
    await touch("touchEnd", [point(88, 2)]);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const reached = window();
    expect(reached).toMatch(/^numbers:/);
    await touch("touchStart", [point(-88, 1), point(40, 2)]);
    await touch("touchEnd", []);
    await expect.soft.poll(window, { timeout: 2000 }).toBe(reached);
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect.poll(window).toBeNull();
    await expect(undo).toBeDisabled();
  });
  for (const timing of ["before landing", "after landing"]) test(`Reset ${timing} during a Pan touch remains reset after release`, async ({ page }) => {
    await open(page, "linked-controls", "#zoom=numbers:25..75");
    await shows(page, "Rows", "21");
    const chart = tile(page, "ECharts points");
    const center = await chartPoint(page, "ECharts points", [50, 50]);
    const panel = await openZoom(chart);
    await panel.getByRole("button", { name: "Pan", exact: true }).click();
    const reset = chart.getByRole("button", { name: "Reset zoom", exact: true });
    const cdp = await page.context().newCDPSession(page);
    const first = { x: center.x - 40, y: center.y, id: 1 };
    const second = { x: center.x + 40, y: center.y, id: 2 };
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
    if (timing === "after landing") await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(reset).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(window).toBeNull();
    await expect.poll(() => zoomWindow(page, "ECharts points")).toEqual({ start: 0, end: 100 });
    if (timing === "before landing") await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.soft.poll(window, { timeout: 2000 }).toBeNull();
    await expect.soft.poll(() => zoomWindow(page, "ECharts points"), { timeout: 2000 }).toEqual({ start: 0, end: 100 });
    await chart.getByRole("button", { name: "Zoom, Pan on", exact: true }).click();
    await expect.soft(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  });
});

test.describe("pinch history", () => {
  test.use({ hasTouch: true });
  test("a pinch is one undo step shared with the peer", async ({ page }) => {
  const errors = await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const center = await chartPoint(page, "ECharts points", [50, 50]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: center.x - 40, y: center.y }, { x: center.x + 40, y: center.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: center.x - 100, y: center.y }, { x: center.x + 100, y: center.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toMatch(/^numbers:/);
  const undo = (await openZoom(tile(page, "Vega points"))).getByRole("button", { name: "Undo zoom", exact: true });
  await expect(undo).toBeEnabled({ timeout: 1500 });
  await undo.click();
  await expect.poll(window).toBeNull();
  await expect(undo).toBeDisabled();
  await shows(page, "Rows", "21");
  expect(errors).toEqual([]);
  });
});

for (const origin of ["ECharts points", "Vega points"]) for (const undoFrom of ["origin", "peer"]) {
  test(`${origin} restores only its local vertical zoom when ${undoFrom} undoes`, async ({ page }) => {
    const errors = await open(page, "linked-controls");
    await shows(page, "Rows", "21");
    const echartsGap = async () => {
      const a = await chartPoint(page, "ECharts points", [40, 40]);
      const b = await chartPoint(page, "ECharts points", [60, 60]);
      return Math.abs(a.y - b.y);
    };
    const vegaGap = async () => {
      const marks = tile(page, "Vega points").locator("g.role-mark path");
      const a = await marks.nth(8).boundingBox();
      const b = await marks.nth(12).boundingBox();
      return Math.abs(a.y - b.y);
    };
    await expect(tile(page, "Vega points").locator("g.role-mark path")).toHaveCount(21);
    const baseline = { e: await echartsGap(), v: await vegaGap() };
    expect(baseline.e).toBeGreaterThan(0);
    expect(baseline.v).toBeGreaterThan(0);
    const peer = origin === "ECharts points" ? "Vega points" : "ECharts points";
    await openZoom(tile(page, origin));
    const zoom = tile(page, origin).getByRole("button", { name: "Zoom in", exact: true });
    await expect(zoom).toBeEnabled({ timeout: 1500 });
    await zoom.click();
    await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("numbers:25..75");
    if (origin === "ECharts points") {
      await expect.poll(echartsGap).toBeGreaterThan(baseline.e * 1.5);
      await expect.poll(vegaGap).toBeCloseTo(baseline.v, 0);
    } else {
      await expect.poll(vegaGap).toBeGreaterThan(baseline.v * 1.5);
      await expect.poll(echartsGap).toBeCloseTo(baseline.e, 0);
    }
    await openZoom(tile(page, undoFrom === "peer" ? peer : origin));
    await tile(page, undoFrom === "peer" ? peer : origin).getByRole("button", { name: "Undo zoom", exact: true }).click();
    await expect.poll(echartsGap).toBeCloseTo(baseline.e, 0);
    await expect.poll(vegaGap).toBeCloseTo(baseline.v, 0);
    expect(new URL(page.url()).hash).toBe("");
    expect(errors).toEqual([]);
  });
}

test("zoom and undo retain inclusive authored Vega selection endpoints", async ({ page }) => {
  await open(page, "selected-points", "#x=40..60&y=40..60");
  await shows(page, "Selected rows", "21");
  const chart = tile(page, "Selected points");
  const marks = chart.locator("g.mark-symbol path");
  await expect(marks).toHaveCount(101);
  const selected = () => marks.evaluateAll(nodes => nodes.map((node, i) => getComputedStyle(node).opacity === "1" ? i : null).filter(i => i !== null));
  const expected = Array.from({ length: 21 }, (_, i) => 40 + i);
  await expect.poll(selected).toEqual(expected);
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await panel.getByRole("button", { name: "Move up", exact: true }).click();
  await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(params.get("x")).toBe("40..60");
  expect(params.get("y")).toBe("40..60");
  await shows(page, "Selected rows", "21");
  await expect.poll(selected, { timeout: 3000 }).toEqual(expected);
});

for (const commit of ["quick click", "held click", "Enter"]) {
  test(`filter commit by ${commit} leaves no empty zoom step`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await open(page, "linked-filter");
    const labels = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => `L${start + i}`);
    const categories = () => zoomCategories(page, "A");
    const windowValue = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await shows(page, "Rows", "101");
    await expect.poll(categories).toEqual(labels(0, 100));
    const panel = await openZoom(tile(page, "A"));
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    await expect(undo).toBeDisabled();
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(categories).toEqual(labels(25, 75));
    await expect.poll(windowValue).toBe("g:25..75");
    const minimum = page.getByLabel("n minimum");
    await minimum.fill("40");
    if (commit === "Enter") await minimum.press("Enter");
    else {
      const point = await chartPoint(page, "A", ["L50", 50]);
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      if (commit === "held click") await expect.poll(categories).toEqual(labels(40, 75));
      await page.mouse.up();
    }
    await shows(page, "Rows", "61");
    await expect.poll(categories).toEqual(labels(40, 75));
    await openZoom(tile(page, "A"));
    await undo.click();
    await expect.soft.poll(windowValue, { timeout: 2000 }).toBeNull();
    await expect.soft.poll(() => zoomWindow(page, "B"), { timeout: 2000 }).toEqual({ start: 0, end: 100 });
    await expect.soft(undo).toBeDisabled({ timeout: 2000 });
    await minimum.fill("");
    await minimum.press("Enter");
    await shows(page, "Rows", "101");
    await expect.soft.poll(categories, { timeout: 2000 }).toEqual(labels(40, 75));
  });
}

test("a slider pan held over a filter repaint is one undo step", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page, "linked-filter");
  await shows(page, "Rows", "101");
  const chart = tile(page, "A");
  const windowValue = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  const panel = await openZoom(chart);
  const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
  await expect(undo).toBeDisabled();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(windowValue).toBe("g:25..75");
  await expect.poll(() => zoomCategories(page, "A")).toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 25}`));
  const image = chart.getByRole("img");
  await image.scrollIntoViewIfNeeded();
  const box = await image.boundingBox();
  // The slider's band is the canvas' last 20 px; a drag in its upper half moves the window.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 17);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height - 17, { steps: 8 });
  await expect.poll(() => zoomCategories(page, "A"), { timeout: 3000 }).not.toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 25}`));
  const minimum = page.getByLabel("n minimum");
  await minimum.fill("40");
  await minimum.press("Enter");
  await shows(page, "Rows", "61");
  await expect.poll(() => image.evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().xAxis[0].data[0];
  })).toBe("L40");
  await page.mouse.up();
  await openZoom(chart);
  await undo.click();
  await expect.poll(windowValue, { timeout: 3000 }).toBe("g:25..75");
  const labels = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => `L${start + i}`);
  await expect.soft.poll(() => zoomCategories(page, "A"), { timeout: 2000 }).toEqual(labels(40, 75));
  await minimum.fill("");
  await minimum.press("Enter");
  await shows(page, "Rows", "101");
  await expect.soft.poll(() => zoomCategories(page, "A"), { timeout: 2000 }).toEqual(labels(40, 75));
  await undo.click();
  await expect.soft.poll(windowValue, { timeout: 2000 }).toBeNull();
  await expect.soft.poll(() => zoomWindow(page, "B"), { timeout: 2000 }).toEqual({ start: 0, end: 100 });
  await expect.soft(undo).toBeDisabled({ timeout: 2000 });
});

test("wheel steps interrupted before a filter repaint remain separate", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page, "linked-filter");
  await shows(page, "Rows", "101");
  const a = await chartPoint(page, "A", ["L50", 50]);
  const b = await chartPoint(page, "B", [50, 50]);
  const image = await tile(page, "A").getByRole("img").elementHandle();
  const aCanvas = await tile(page, "A").getByRole("img").locator("canvas").first().elementHandle();
  const bCanvas = await tile(page, "B").getByRole("img").locator("canvas").first().elementHandle();
  const minimum = page.getByLabel("n minimum");
  await minimum.fill("40");
  await page.evaluate(({ a, b, aCanvas, bCanvas }) => {
    let count = 0;
    const base = performance.now();
    window.addEventListener("wheel", event => Object.defineProperty(event, "timeStamp", { value: base + count++ * 100 }), { capture: true });
    window.testTick = (canvas, point) => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
    window.testWheelInputs = { a, b, aCanvas, bCanvas };
  }, { a, b, aCanvas, bCanvas });
  const before = await minimum.evaluate(node => {
    node.blur();
    const { a, b, aCanvas, bCanvas } = window.testWheelInputs;
    window.testTick(bCanvas, b);
    const first = new URLSearchParams(location.hash.slice(1)).get("zoom");
    window.testTick(aCanvas, a);
    return first;
  });
  expect(before).toMatch(/^g:/);
  await shows(page, "Rows", "61");
  await expect.poll(() => image.evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().xAxis[0].data[0];
  })).toBe("L40");
  await page.evaluate(() => { const { b, bCanvas } = window.testWheelInputs; window.testTick(bCanvas, b); });
  const undo = (await openZoom(tile(page, "B"))).getByRole("button", { name: "Undo zoom", exact: true });
  await undo.click();
  await expect.soft.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom"), { timeout: 2000 }).toBe(before);
});

for (const timing of ["across", "after"]) {
  test(`wheel ticks ${timing} a filter repaint form one undo step`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await open(page, "linked-filter");
    await shows(page, "Rows", "101");
    const chart = tile(page, "A");
    const panel = await openZoom(chart);
    const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
    const windowValue = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(() => zoomCategories(page, "A")).toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 25}`));
    await panel.getByRole("button", { name: "Move right", exact: true }).click();
    await expect.poll(() => zoomCategories(page, "A")).toEqual(Array.from({ length: 51 }, (_, i) => `L${i + 38}`));
    await expect.poll(windowValue).toBe("g:25..75");
    const point = await chartPoint(page, "B", [50, 50]);
    const minimum = page.getByLabel("n minimum");
    await minimum.fill("40");
    const image = await chart.getByRole("img").elementHandle();
    const canvas = await tile(page, "B").getByRole("img").locator("canvas").first().elementHandle();
    await page.evaluate(async ({ point, image, canvas }) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const base = performance.now();
      let count = 0;
      window.addEventListener("wheel", event => {
        Object.defineProperty(event, "timeStamp", { value: base + count++ * 100 });
      }, { capture: true });
      window.testTick = () => {
        const first = echarts.getInstanceByDom(image).getOption().xAxis[0].data[0];
        canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: point.x, clientY: point.y }));
        return first;
      };
    }, { point, image, canvas });
    if (timing === "across") {
      const first = await minimum.evaluate(node => { node.blur(); return window.testTick(); });
      expect(first).toBe("L0");
    } else await minimum.press("Enter");
    await shows(page, "Rows", "61");
    await expect.poll(() => chart.getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().xAxis[0].data[0];
    })).toBe("L40");
    if (timing === "after") expect(await page.evaluate(() => window.testTick())).toBe("L40");
    expect(await page.evaluate(() => window.testTick())).toBe("L40");
    await expect.poll(windowValue).not.toBe("g:25..75");
    await openZoom(chart);
    await undo.click();
    await expect.soft.poll(windowValue, { timeout: 2000 }).toBe("g:25..75");
    await undo.click();
    await expect.soft.poll(windowValue, { timeout: 2000 }).toBeNull();
    await expect.soft(undo).toBeDisabled({ timeout: 2000 });
  });
}

test("a disjoint filter resets the category window for zoom and moves", async ({ page }) => {
  await open(page, "category-filter");
  const chart = tile(page, "Categories");
  const categories = () => zoomCategories(page, "Categories");
  const labels = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => `L${start + i}`);
  await shows(page, "Rows", "101");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(0, 100));
  const box = await chart.getByRole("img").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await categories()).length, { timeout: 5000 }).toBeLessThan(101);
  await page.evaluate(() => { location.hash = "n=85.."; });
  await shows(page, "Rows", "16");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(85, 100));
  await page.evaluate(() => { location.hash = ""; });
  await shows(page, "Rows", "101");
  await expect.soft.poll(categories, { timeout: 3000 }).toEqual(labels(0, 100));
  // Start afresh before testing navigation so the filter-clear check above has no new zoom.
  await page.reload();
  await shows(page, "Rows", "101");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(0, 100));
  const again = await chart.getByRole("img").boundingBox();
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await categories()).length, { timeout: 5000 }).toBeLessThan(101);
  await page.evaluate(() => { location.hash = "n=85.."; });
  await shows(page, "Rows", "16");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(85, 100));
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.soft.poll(categories, { timeout: 3000 }).toEqual(labels(89, 96));
  const left = panel.getByRole("button", { name: "Move left", exact: true });
  const right = panel.getByRole("button", { name: "Move right", exact: true });
  await expect.soft(left).toBeEnabled({ timeout: 3000 });
  await expect.soft(right).toBeEnabled({ timeout: 3000 });
  if (await left.isEnabled() && await right.isEnabled()) {
    await left.click();
    await expect.soft.poll(categories, { timeout: 3000 }).not.toEqual(labels(89, 96));
    await right.click();
    await expect.soft.poll(categories, { timeout: 3000 }).toEqual(labels(89, 96));
  }
});

test("a partial filter keeps only the surviving category window when cleared", async ({ page }) => {
  await open(page, "category-survivors");
  const chart = tile(page, "Categories");
  const categories = () => zoomCategories(page, "Categories");
  const labels = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => `L${start + i}`);
  await shows(page, "Rows", "101");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(0, 100));
  const box = await chart.getByRole("img").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  // origin/main a019f799: five centred wheel ticks yield L19..L81; filtering at 40 leaves L40..L81.
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(19, 81));
  await page.evaluate(() => { location.hash = "n=40.."; });
  await shows(page, "Rows", "61");
  await expect.poll(categories, { timeout: 5000 }).toEqual(labels(40, 81));
  await page.evaluate(() => { location.hash = ""; });
  await shows(page, "Rows", "101");
  await expect.soft.poll(categories, { timeout: 3000 }).toEqual(labels(40, 81));
});

for (const [title, group, expected] of [
  ["Vega positive log", "positive", "25.75..75.25"],
  ["ECharts positive log", "echarts", "25.75..75.25"],
  ["Vega negative log", "negative", "-75.25..-25.75"],
]) {
  test(`${title} zooms by the numeric axis rule`, async ({ page }) => {
    await open(page, "log-axes");
    const chart = tile(page, title);
    await expect(chart.getByRole("img")).toBeVisible();
    const panel = await openZoom(chart);
    const value = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    expect(value()).toBeNull();
    const zoom = panel.getByRole("button", { name: "Zoom in", exact: true });
    await expect(zoom).toBeEnabled();
    await zoom.click();
    await expect.soft.poll(value, { timeout: 3000 }).toBe(`${group}:${expected}`);
    if (group === "negative") {
      const left = panel.getByRole("button", { name: "Move left", exact: true });
      const right = panel.getByRole("button", { name: "Move right", exact: true });
      await expect.soft(left).toBeEnabled({ timeout: 3000 });
      await expect.soft(right).toBeEnabled({ timeout: 3000 });
      if (await left.isEnabled() && await right.isEnabled()) {
        await left.click();
        await expect.soft.poll(value, { timeout: 3000 }).toBe("negative:-87.625..-38.125");
        await right.click();
        await expect.soft.poll(value, { timeout: 3000 }).toBe(`negative:${expected}`);
      }
    }
  });
}

test("clearing a Vega selection keeps keyboard focus in chart actions", async ({ page }) => {
  await open(page, "selected-points", "#x=40..60&y=40..60");
  await shows(page, "Selected rows", "21");
  const chart = tile(page, "Selected points");
  const clear = chart.getByRole("button", { name: "Clear selection" });
  const zoom = chart.getByRole("button", { name: "Zoom", exact: true });
  await expect(clear).toBeEnabled();
  await expect(zoom).toBeVisible();
  await clear.focus();
  await expect(clear).toBeFocused();
  await page.keyboard.press("Enter");
  await shows(page, "Selected rows", "101");
  await expect.soft(zoom).toBeFocused({ timeout: 3000 });
  await page.evaluate(() => { location.hash = "x=40..60&y=40..60"; });
  await shows(page, "Selected rows", "21");
  const plain = tile(page, "Selection without zoom");
  const plainClear = plain.getByRole("button", { name: "Clear selection" });
  await expect(plain.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0);
  await expect(plainClear).toBeEnabled();
  await plainClear.focus();
  await page.keyboard.press("Enter");
  await shows(page, "Selected rows", "101");
  await expect.soft(plain.getByRole("combobox", { name: "Download Selection without zoom" })).toBeFocused({ timeout: 3000 });
});

test("restored numeric ranges shade every ordinal member through zoom and undo", async ({ page }) => {
  await open(page, "ordinal-selection", "#k=2..8");
  await shows(page, "Selected count", "7");
  const expected = [2, 3, 4, 5, 6, 7, 8];
  const selected = title => tile(page, title).locator("g.mark-symbol path").evaluateAll(nodes =>
    nodes.map((node, i) => getComputedStyle(node).opacity === "1" ? i : null).filter(i => i !== null));
  for (const title of ["Ordinal points", "Quantitative points"]) {
    await expect(tile(page, title).locator("g.mark-symbol path")).toHaveCount(11);
    await expect.soft.poll(() => selected(title), { timeout: 3000 }).toEqual(expected);
  }
  const panel = await openZoom(tile(page, "Ordinal points"));
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  await shows(page, "Selected count", "7");
  await expect.soft.poll(() => selected("Ordinal points"), { timeout: 3000 }).toEqual(expected);
  await expect.soft.poll(() => selected("Quantitative points"), { timeout: 3000 }).toEqual(expected);
});

test("newest-first days zoom, move on screen, and reload from an ordered link", async ({ page }) => {
  await open(page, "newest-days");
  const chart = tile(page, "Newest days");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect.poll(() => zoomCategories(page, "Newest days")).toHaveLength(101);
  const panel = await openZoom(chart);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  expect(window()).toBeNull();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(window, { timeout: 3000 }).toBe("dates:2025-01-26..2025-03-17");
  await expect.poll(() => zoomCategories(page, "Newest days")).toHaveLength(51);
  expect((await zoomCategories(page, "Newest days")).filter((_, i) => i === 0 || i === 50)).toEqual(["2025-03-17", "2025-01-26"]);
  await panel.getByRole("button", { name: "Move right", exact: true }).click();
  await expect.poll(window).toBe("dates:2025-01-13..2025-03-04");
  await panel.getByRole("button", { name: "Move left", exact: true }).click();
  await expect.poll(window).toBe("dates:2025-01-26..2025-03-17");
  await page.reload();
  await expect.poll(() => zoomCategories(page, "Newest days")).toHaveLength(51);
  expect((await zoomCategories(page, "Newest days")).filter((_, i) => i === 0 || i === 50)).toEqual(["2025-03-17", "2025-01-26"]);
  expect(window()).toBe("dates:2025-01-26..2025-03-17");
});

for (const title of ["Filtered points", "Fixed domain points"]) {
  test(`${title} zooms from the displayed extent`, async ({ page }) => {
    await open(page, "vega-extents");
    const chart = tile(page, title);
    await expect(chart.getByRole("img")).toBeVisible();
    await expect(chart.getByRole("img")).toContainText("40");
    const panel = await openZoom(chart);
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
    expect(new URL(page.url()).hash).toBe("");
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await expect.poll(window, { timeout: 3000 }).toMatch(/:10\.\.30$/);
  });
}

test("double-clicking a Vega plot clears linked zoom history", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const chart = tile(page, "Vega points");
  const plot = chart.getByRole("img");
  await expect(plot).toBeVisible();
  const marks = chart.locator("g.role-mark path");
  await expect(marks).toHaveCount(21);
  const gap = async () => {
    const a = await marks.nth(8).boundingBox(), b = await marks.nth(12).boundingBox();
    return { x: Math.abs(a.x - b.x), y: Math.abs(a.y - b.y) };
  };
  const initial = await gap();
  expect(initial.x).toBeGreaterThan(0);
  expect(initial.y).toBeGreaterThan(0);
  const panel = await openZoom(chart);
  const undo = panel.getByRole("button", { name: "Undo zoom", exact: true });
  await expect(undo).toBeDisabled();
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await panel.getByRole("button", { name: "Move right", exact: true }).click();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toBe("numbers:37.5..87.5");
  await expect(undo).toBeEnabled();
  await chart.getByRole("button", { name: "Zoom", exact: true }).click();
  await plot.dblclick();
  await expect.poll(window).toBeNull();
  await expect.poll(async () => (await gap()).x).toBeCloseTo(initial.x, 0);
  await expect.poll(async () => (await gap()).y).toBeCloseTo(initial.y, 0);
  for (const title of ["Vega points", "ECharts points"]) {
    const current = await openZoom(tile(page, title));
    await expect(current.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled({ timeout: 3000 });
  }
});

test("scatter retains its own vertical window through filter, tab undo, and collapse", async ({ page }) => {
  await open(page, "tabbed-scatter");
  const chart = tile(page, "First scatter");
  await shows(page, "Filtered rows", "101");
  await expect(chart.getByRole("img")).toBeVisible();
  const vertical = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const zoom = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom.find(z => z.yAxisIndex != null);
    return [zoom.startValue, zoom.endValue];
  });
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(vertical).toEqual([25, 75]);
  await panel.getByRole("button", { name: "Move up", exact: true }).click();
  await expect.poll(vertical).toEqual([37.5, 87.5]);
  await page.evaluate(() => { location.hash += '&parity=0'; });
  await shows(page, "Filtered rows", "51");
  await expect.poll(vertical, { timeout: 5000 }).toEqual([37.5, 87.5]);
  await chart.getByRole("button", { name: "Collapse First scatter" }).click();
  await chart.getByRole("button", { name: "Expand First scatter" }).click();
  await expect.poll(vertical).toEqual([37.5, 87.5]);
  await page.getByRole("tab", { name: "Second" }).click();
  const peer = await openZoom(tile(page, "Second scatter"));
  await peer.getByRole("button", { name: "Undo zoom", exact: true }).click();
  await page.getByRole("tab", { name: "First" }).click();
  await expect.poll(vertical).toEqual([25, 75]);
});

test("Pan preserves the fitted axis of a wheel-zoomed scatter", async ({ page }) => {
  await open(page, "outlier");
  const title = "Outlier points", chart = tile(page, title);
  await expect(chart.getByRole("img")).toBeVisible();
  const center = await chartPoint(page, title, [50, 5000]);
  await page.mouse.move(center.x, center.y);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toMatch(/^pair:/);
  const initial = window();
  const extent = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getModel().getComponent("yAxis").axis.scale.getExtent();
  });
  await expect.poll(async () => (await extent())[1]).toBeLessThan(200);
  const fitted = await extent();
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Pan", exact: true }).click();
  for (const cancel of [true, false]) {
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x, center.y + 35, { steps: 8 });
    await expect.soft.poll(extent, { timeout: 2000 }).toEqual(fitted);
    if (cancel) {
      await page.keyboard.press("Escape");
      await expect.soft.poll(extent, { timeout: 2000 }).toEqual(fitted);
    }
    await page.mouse.up();
    await expect.soft.poll(extent, { timeout: 2000 }).toEqual(fitted);
    await expect.soft.poll(window, { timeout: 2000 }).toBe(initial);
  }
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 35, center.y, { steps: 8 });
  await page.mouse.up();
  await expect.soft.poll(window, { timeout: 2000 }).not.toBe(initial);
  const [lo, hi] = (window() || "pair:0..100").slice(5).split("..").map(Number);
  const drawn = await extent();
  expect.soft(drawn[0]).toBeLessThanOrEqual(Math.ceil(lo));
  expect.soft(drawn[0]).toBeGreaterThanOrEqual(Math.floor(lo) - 20);
  expect.soft(drawn[1]).toBeGreaterThanOrEqual(Math.floor(hi));
  expect.soft(drawn[1]).toBeLessThanOrEqual(Math.ceil(hi) + 20);
});

test("scatter reset restores fitting to the points inside a wheel zoom", async ({ page }) => {
  await open(page, "outlier", "#zoom=pair:25..75");
  const title = "Outlier points", chart = tile(page, title);
  await expect(chart.getByRole("img")).toBeVisible();
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("pair:25..75");
  await resetZoom(page, title).click();
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBeNull();
  const point = await chartPoint(page, title, [50, 5000]);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom"), { timeout: 5000 }).toMatch(/^pair:/);
  const yMaximum = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const axis = (await import(charts.url)).getInstanceByDom(node).getModel().getComponent("yAxis").axis;
    return axis.scale.getExtent()[1];
  });
  await expect.poll(yMaximum, { timeout: 5000 }).toBeLessThan(200);
});

test("scatter box keeps its vertical window when moved", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  const title = "ECharts points", chart = tile(page, title);
  await expect(chart.getByRole("img")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await expect(zoomBox(page, title)).toBeVisible();
  await boxZoom(page, title, [20, 25], [80, 75]);
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window, { timeout: 5000 }).toMatch(/^numbers:/);
  const vertical = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const zoom = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom.find(z => z.yAxisIndex != null);
    return [zoom.startValue, zoom.endValue];
  });
  const initial = await vertical();
  expect(Math.abs(initial[0] - 25)).toBeLessThan(2);
  expect(Math.abs(initial[1] - 75)).toBeLessThan(2);
  const panel = await openZoom(chart);
  const up = panel.getByRole("button", { name: "Move up", exact: true });
  const down = panel.getByRole("button", { name: "Move down", exact: true });
  await expect(up).toBeEnabled({ timeout: 3000 });
  await expect(down).toBeEnabled({ timeout: 3000 });
  await up.click();
  await expect.poll(async () => (await vertical())[0]).toBeCloseTo(initial[0] + (initial[1] - initial[0]) / 4, 0);
  await expect(down).toBeEnabled();
  await down.click();
  await expect.poll(async () => (await vertical())[0]).toBeCloseTo(initial[0], 0);
  await panel.getByRole("button", { name: "Move right", exact: true }).click();
  await expect.poll(vertical).toEqual(initial);
});

test("zoom movement stops at the data boundary without changing width", async ({ page }) => {
  const errors = await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  await expect(tile(page, "ECharts points").getByRole("img")).toBeVisible();
  const chart = tile(page, "ECharts points");
  const button = name => chart.getByRole("button", { name, exact: true });
  await openZoom(chart);
  await expect(button("Zoom in")).toBeEnabled({ timeout: 1500 });
  await expect(button("Zoom out")).toBeDisabled();
  await expect(button("Undo zoom")).toBeDisabled();
  await button("Zoom in").click();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toBe("numbers:25..75");
  await button("Move right").click();
  await expect.poll(window).toBe("numbers:37.5..87.5");
  await button("Move right").click();
  await expect.poll(window).toBe("numbers:50..100");
  await expect(button("Move right")).toBeDisabled();
  await button("Zoom out").click();
  await expect.poll(window).toBeNull();
  await expect(button("Zoom out")).toBeDisabled();
  await shows(page, "Rows", "21");
  expect(errors).toEqual([]);
});

test("a move that overshoots clamps at the edge without shrinking the window", async ({ page }) => {
  const errors = await open(page, "linked-controls", "#zoom=numbers:53..93");
  await shows(page, "Rows", "21");
  await expect(tile(page, "ECharts points").getByRole("img")).toBeVisible();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  expect(window()).toBe("numbers:53..93");
  const chart = tile(page, "ECharts points");
  await openZoom(chart);
  const right = chart.getByRole("button", { name: "Move right", exact: true });
  await expect(right).toBeEnabled({ timeout: 1500 });
  await expect(chart.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled();
  await right.click();
  await expect.poll(window).toBe("numbers:60..100");
  await expect(right).toBeDisabled();
  expect(errors).toEqual([]);
});

test("worker message counter observes filter query refreshes", async ({ page }) => {
  await countWorkerMessages(page);
  const errors = await open(page, "hand");
  await shows(page, "Revenue", "$2,260.50");
  const before = await page.evaluate(() => window.zoomWorkerMessages);
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => { location.hash = "region=EU"; });
  await shows(page, "Revenue", "$850.00");
  await expect.poll(() => page.evaluate(() => window.zoomWorkerMessages)).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

test("zoom controls do not replace disabled or author-bound navigation", async ({ page }) => {
  const errors = await open(page, "compat", "#zoom=numbers:2..4");
  const authored = tile(page, "Authored Vega");
  await expect(authored.getByRole("img")).toBeVisible();
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("numbers:2..4");
  for (const name of ["Zoom", "Zoom in", "Zoom out", "Undo zoom", "Move left", "Move right", "Reset zoom"]) {
    await expect(authored.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await page.goto(built("off"));
  await shows(page, "Revenue", "$2,260.50");
  const disabled = tile(page, "Daily revenue");
  await expect(disabled.getByRole("img")).toBeVisible();
  for (const name of ["Zoom", "Zoom in", "Zoom out", "Undo zoom", "Move left", "Move right", "Reset zoom"]) {
    await expect(disabled.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("an author's Vega scale binding still responds to wheel zoom", async ({ page }) => {
  const errors = await open(page, "compat");
  const chart = tile(page, "Authored Vega");
  const marks = chart.locator("g.role-mark path");
  await expect(marks).toHaveCount(5);
  const gap = async () => Math.abs((await marks.nth(1).boundingBox()).x - (await marks.nth(3).boundingBox()).x);
  const initial = await gap();
  expect(initial).toBeGreaterThan(0);
  const plot = chart.getByRole("img");
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(gap).toBeGreaterThan(initial);
  expect(errors).toEqual([]);
});

test("standalone and group-and-kind zoom histories remain independent", async ({ page }) => {
  const errors = await open(page, "isolated-controls");
  await shows(page, "Rows", "21");
  for (const title of ["ECharts points", "Other group", "Same group days", "Standalone"]) {
    await expect(tile(page, title).getByRole("img")).toBeVisible();
  }
  const button = (title, name) => tile(page, title).getByRole("button", { name, exact: true });
  await openZoom(tile(page, "ECharts points"));
  await expect(button("ECharts points", "Zoom in")).toBeEnabled({ timeout: 1500 });
  await button("ECharts points", "Zoom in").click();
  const windows = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).getAll("zoom");
  await expect.poll(windows).toContain("numbers:25..75");
  for (const title of ["Other group", "Same group days", "Standalone"]) {
    await openZoom(tile(page, title));
    await expect(button(title, "Undo zoom")).toBeDisabled();
  }
  for (const title of ["Other group", "Same group days", "Standalone"]) {
    await openZoom(tile(page, title));
    await button(title, "Zoom in").click();
  }
  await expect.poll(() => windows().length).toBe(4);
  await openZoom(tile(page, "Other group"));
  await button("Other group", "Undo zoom").click();
  await expect.poll(windows).toContain("numbers:25..75");
  await expect(button("Other group", "Undo zoom")).toBeDisabled();
  for (const title of ["ECharts points", "Same group days", "Standalone"]) {
    await openZoom(tile(page, title));
    await expect(button(title, "Undo zoom")).toBeEnabled();
  }
  await button("Standalone", "Undo zoom").click();
  await openZoom(tile(page, "Same group days"));
  await button("Same group days", "Undo zoom").click();
  await expect.poll(windows).toEqual(["numbers:25..75"]);
  await openZoom(tile(page, "ECharts points"));
  await button("ECharts points", "Undo zoom").click();
  await expect.poll(windows).toEqual([]);
  expect(errors).toEqual([]);
});

test("category zoom and movement retain whole visible entries", async ({ page }) => {
  const errors = await open(page, "numeric");
  const title = "Numeric categories";
  await expect(tile(page, title).getByRole("img")).toBeVisible();
  const initial = await xLabels(page, title);
  expect(initial.map(String)).toEqual(["1", "2", "3", "4", "5"]);
  const button = name => tile(page, title).getByRole("button", { name, exact: true });
  await openZoom(tile(page, title));
  await expect(button("Zoom in")).toBeEnabled({ timeout: 1500 });
  await button("Zoom in").click();
  await expect.poll(() => xLabels(page, title)).not.toEqual(initial);
  const zoomed = await xLabels(page, title);
  expect(zoomed.length).toBeGreaterThan(0);
  for (let i = 0; i < 5 && await button("Move right").isEnabled(); i++) await button("Move right").click();
  await expect(button("Move right")).toBeDisabled();
  const end = (await xLabels(page, title)).map(String);
  expect(end.length).toBeGreaterThan(0);
  expect(end.at(-1)).toBe("5");
  await button("Undo zoom").click();
  expect((await xLabels(page, title)).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("day zoom and movement use whole days and stop at the last day", async ({ page }) => {
  const errors = await open(page, "sync");
  await shows(page, "Readings", "270");
  const chart = tile(page, "Daily temperatures");
  await expect(chart.getByRole("img")).toBeVisible();
  const button = name => chart.getByRole("button", { name, exact: true });
  await openZoom(chart);
  await expect(button("Zoom in")).toBeEnabled({ timeout: 1500 });
  await button("Zoom in").click();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toMatch(/^days:\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/);
  const dates = () => window().slice(5).split("..");
  const [start, end] = dates();
  expect(Date.parse(end)).toBeGreaterThanOrEqual(Date.parse(start));
  await button("Move right").click();
  await expect.poll(() => dates()[0]).not.toBe(start);
  const [movedStart, movedEnd] = dates();
  expect(Date.parse(movedStart) - Date.parse(start)).toBeGreaterThanOrEqual(86400000);
  expect(Date.parse(movedEnd) - Date.parse(movedStart)).toBe(Date.parse(end) - Date.parse(start));
  for (let i = 0; i < 10 && await button("Move right").isEnabled(); i++) await button("Move right").click();
  await expect(button("Move right")).toBeDisabled();
  expect(dates()[1]).toBe("2025-03-31");
  expect(Date.parse(dates()[1]) - Date.parse(dates()[0])).toBe(Date.parse(end) - Date.parse(start));
  expect(errors).toEqual([]);
});

test("a slider drag makes one undo step", async ({ page }) => {
  const errors = await open(page, "plain");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  const image = tile(page, title).getByRole("img");
  await expect(image).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await image.evaluate(node => node.scrollIntoView({ block: "end" }));
  // Match the existing slider gesture control below; only the resulting link is asserted.
  const handle = await image.evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const chart = (await import(charts.url)).getInstanceByDom(node);
    const model = chart.getModel().getComponent("dataZoom", 1);
    const slider = chart.getViewOfComponentModel(model);
    const box = node.getBoundingClientRect();
    return { x: box.x + slider._location.x + slider._handleEnds[1], y: box.y + slider._location.y + slider._size[1] / 2 };
  });
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, handle.y, { steps: 8 });
  await page.mouse.up();
  const window = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
  await expect.poll(window).toMatch(/^daily:/);
  const undo = (await openZoom(tile(page, title))).getByRole("button", { name: "Undo zoom", exact: true });
  await expect(undo).toBeEnabled({ timeout: 1500 });
  await undo.click();
  await expect.poll(window).toBeNull();
  await expect(undo).toBeDisabled();
  await shows(page, "Revenue", "$2,260.50");
  expect(errors).toEqual([]);
});

test("zoom panel follows tab, collapse, and empty chart lifecycle", async ({ page }) => {
  await open(page, "sections");
  const chart = tile(page, "Revenue by region");
  await expect(chart.getByRole("img")).toBeVisible();
  const panel = chart.getByRole("group", { name: "Zoom", exact: true });
  const exercise = async () => {
    await openZoom(chart);
    await panel.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeEnabled();
    await panel.getByRole("button", { name: "Undo zoom", exact: true }).click();
  };
  await exercise();
  await page.getByRole("tab", { name: "Detail", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await exercise();
  await chart.getByRole("button", { name: "Collapse Revenue by region" }).click();
  await expect(panel).toBeHidden();
  await chart.getByRole("button", { name: "Expand Revenue by region" }).click();
  await exercise();
  await page.getByLabel("From", { exact: true }).fill("2030-01-01");
  await expect(chart.getByText("No data for the current filters.")).toBeVisible();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(chart.getByRole("img")).toBeVisible();
  await exercise();
});

test("panel presses and drags do not reach an active selection chart", async ({ page }) => {
  await open(page, "selection");
  const title = "Precipitation against temperature";
  await shows(page, "Readings", "270");
  const chart = tile(page, title);
  await expect(chart.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
  const a = await chartPoint(page, title, [10, 8]);
  const b = await chartPoint(page, title, [15, 2]);
  const panel = await openZoom(chart);
  const start = await panel.evaluate(node => {
    const rect = node.getBoundingClientRect();
    for (let y = rect.top + 1; y < rect.bottom; y += 2) for (let x = rect.left + 1; x < rect.right; x += 2) {
      const target = document.elementFromPoint(x, y);
      if (target && node.contains(target) && !target.closest("button")) return { x, y };
    }
    throw new Error("panel has no non-button surface to press");
  });
  const before = new URL(page.url()).hash;
  const zoom = await zoomWindow(page, title);
  await page.mouse.click(start.x, start.y);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await expect(panel).toBeVisible();
  expect(new URL(page.url()).hash).toBe(before);
  expect(await zoomWindow(page, title)).toEqual(zoom);
  await shows(page, "Readings", "270");
  await page.mouse.click(a.x, a.y);
  await expect(panel).toBeHidden();
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await shows(page, "Readings", "15");
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).toString()).toBe("temperature=10..15&precipitation=2..8");
});

test("zoom buttons and undo preserve active filters and selections", async ({ page }) => {
  const errors = await open(page, "hand", "#date=2025-02-01..2025-02-28&region=EU");
  await shows(page, "Revenue", "$300.00");
  const region = page.getByRole("button", { name: "Remove region: EU" });
  await expect(region).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  const chart = tile(page, "Daily revenue");
  await expect(chart.getByRole("img")).toBeVisible();
  const button = name => chart.getByRole("button", { name, exact: true });
  await openZoom(chart);
  await expect(button("Zoom in")).toBeEnabled({ timeout: 1500 });
  await button("Zoom in").click();
  await expect(button("Undo zoom")).toBeEnabled();
  await expect(region).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  await shows(page, "Revenue", "$300.00");
  const active = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(active.get("date")).toBe("2025-02-01..2025-02-28");
  expect(active.get("region")).toBe("EU");
  await button("Undo zoom").click();
  await expect(button("Undo zoom")).toBeDisabled();
  await expect(region).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  await shows(page, "Revenue", "$300.00");
  expect([...new URLSearchParams(new URL(page.url()).hash.slice(1))].map(([name, value]) => `${name}=${value}`).sort()).toEqual(["date=2025-02-01..2025-02-28", "region=EU"]);
  expect(errors).toEqual([]);
});

test("ordinary bars and authored Vega support linked zoom", async ({ page }) => {
  const errors = await open(page, "compat", "#zoom=numbers:2..4");
  await expect(zoomBox(page, "Bars")).toBeVisible();
  await expect(tile(page, "Authored Vega").locator("svg")).toBeVisible();
  await expect(tile(page, "Automatic Vega").getByLabel("Vega visualization", { exact: true }).locator("svg")).toBeVisible();
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("numbers:2..4");
  expect(errors).toEqual([]);
});

test("ordinary bar zoom links its numeric y window", async ({ page }) => {
  const errors = await open(page, "auto");
  await expect(zoomBox(page, "Bars")).toBeVisible();
  await boxZoom(page, "Bars", ["1", 8], ["4", 32]);
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toMatch(/^bars:/);
  expect(errors).toEqual([]);
});

test("generated Vega binding leaves an unmodified wheel to page scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 400 });
  const errors = await open(page, "auto");
  const plot = tile(page, "Automatic Vega").getByLabel("Vega visualization", { exact: true }).locator("svg");
  await expect(plot).toBeVisible();
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = await page.evaluate(() => scrollY);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeGreaterThan(100);
  const hash = new URL(page.url()).hash;
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
  expect(new URL(page.url()).hash).toBe(hash);
  expect(errors).toEqual([]);
});

test("a tile collapses by keyboard and chart controls stay on one tooltipped row", async ({ page }) => {
  const errors = await open(page, "hand");
  const chart = tile(page, "Daily revenue");
  await shows(page, "Revenue", "$2,260.50");
  const collapse = chart.getByRole("button", { name: "Collapse Daily revenue" });
  await collapse.focus();
  await page.keyboard.press("Enter");
  const expand = chart.getByRole("button", { name: "Expand Daily revenue" });
  await expect(expand).toBeFocused();
  await expect(chart.getByRole("img")).toBeHidden();
  await expect(chart.getByRole("combobox")).toBeHidden();
  await page.keyboard.press("Space");
  await expect(chart.getByRole("img")).toBeVisible();
  await expect(collapse).toBeFocused();

  await page.setViewportSize({ width: 320, height: 700 });
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const tool = chart.getByRole("button", { name: "Select range" });
  await tool.hover();
  await expect(tool).toHaveAttribute("data-tip", "Select range");
  await expect(page.getByRole("tooltip")).toHaveText("Select range");
  const boxes = await Promise.all((await chart.locator(".chart-toolbar button, .chart-toolbar select").all()).map(n => n.boundingBox()));
  expect(boxes.length).toBeGreaterThan(1);
  expect(Math.max(...boxes.map(b => b.y)) - Math.min(...boxes.map(b => b.y))).toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("toolbar: named keyboard controls switch the drag tool, and zoom false removes zoom controls", async ({ page }) => {
  const errors = await open(page, "plain");
  await shows(page, "Revenue", "$2,260.50");
  for (const title of ["Daily revenue", "Revenue by sales day", "Orders by day and amount"]) {
    await expect(zoomBox(page, title)).toBeVisible();
    await expect(zoomBox(page, title)).toHaveAttribute("aria-pressed", "true");
    await expect(resetZoom(page, title)).toBeVisible();
    await expect(tile(page, title).getByRole("button", { name: "Select range" })).toHaveCount(0);
    await expect(tile(page, title).getByRole("button", { name: "Clear selection" })).toHaveCount(0);
  }
  await zoomBox(page, "Daily revenue").focus();
  await page.keyboard.press("Enter");
  await expect(zoomBox(page, "Daily revenue")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await expect(zoomBox(page, "Daily revenue")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(resetZoom(page, "Daily revenue")).toBeFocused();

  await page.goto(built("hand"));
  const select = tile(page, "Daily revenue").getByRole("button", { name: "Select range" });
  await expect(select).toHaveAttribute("aria-pressed", "true");
  await expect(zoomBox(page, "Daily revenue")).toHaveAttribute("aria-pressed", "false");
  await select.focus();
  await page.keyboard.press("Tab");
  await expect(zoomBox(page, "Daily revenue")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(select).toHaveAttribute("aria-pressed", "false");
  await expect(zoomBox(page, "Daily revenue")).toHaveAttribute("aria-pressed", "true");

  await page.goto(built("off"));
  await expect(zoomBox(page, "Daily revenue")).toHaveCount(0);
  await expect(resetZoom(page, "Daily revenue")).toHaveCount(0);
  await expect(tile(page, "Daily revenue").getByRole("button", { name: "Select range" })).toBeVisible();
  await expect(tile(page, "Daily revenue").getByRole("button", { name: "Clear selection" })).toBeVisible();
  await expect(zoomBox(page, "Revenue by sales day")).toBeVisible();
  expect(errors).toEqual([]);
});

test("standalone zoom links its window by tile id; Reset zoom and double-click restore the view", async ({ page }) => {
  const errors = await open(page, "plain");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  const allLabels = await xLabels(page, title);
  // The unzoomed axis spans the fixture's days, January to March 2025 (hand README); how many labels fit depends on the font.
  expect([allLabels[0].slice(0, 7), allLabels.at(-1).slice(0, 7)]).toEqual(["2025-01", "2025-03"]);
  const url = page.url();

  await boxZoom(page, title, ["2025-02-01", 0], ["2025-02-07", 300]);
  await expect.poll(() => xLabels(page, title)).not.toEqual(allLabels);
  expect((await xLabels(page, title)).length).toBeLessThan(allLabels.length);
  // Hand fixture: Feb 4=0 and Feb 5=340, so their segment's midpoint is y=170, between gridlines.
  // The defective filter removes Feb 5 and instead joins Feb 4 directly to Feb 6 at y=0.
  const a = await chartPoint(page, title, ["2025-02-04", 0]);
  const b = await chartPoint(page, title, ["2025-02-05", 340]);
  const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  await expect.poll(() => paintedAt(page, title, midpoint)).toBe(true);
  await shows(page, "Revenue", "$2,260.50");
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toMatch(/^daily:/);
  const linked = page.url();
  expect([...new URLSearchParams(new URL(linked).hash.slice(1)).keys()]).toEqual(["zoom"]);
  await page.goto(linked);
  await expect.poll(() => xLabels(page, title)).not.toEqual(allLabels);

  await resetZoom(page, title).click();
  await expect.poll(() => xLabels(page, title)).toEqual(allLabels);
  await boxZoom(page, title, ["2025-02-01", 0], ["2025-02-07", 300]);
  await expect.poll(() => xLabels(page, title)).not.toEqual(allLabels);
  const empty = await chartPoint(page, title, ["2025-02-05", 100]);
  await page.mouse.dblclick(empty.x, empty.y);
  await expect.poll(() => xLabels(page, title)).toEqual(allLabels);
  await shows(page, "Revenue", "$2,260.50");
  expect(page.url()).toBe(url);
  expect(errors).toEqual([]);
});

test("synchronized weather zoom restores from its link and both reset controls clear it", async ({ page }) => {
  const errors = await open(page, "sync");
  const first = "Daily temperatures", second = "Daily rainfall";
  await shows(page, "Readings", "270");
  const all = await zoomCategories(page, first);
  expect(all).toHaveLength(90);
  const february = all.slice(31, 59);
  expect([february[0], february.at(-1)]).toEqual(["2025-02-01", "2025-02-28"]);
  await boxZoom(page, first, ["2025-02-01", 6], ["2025-02-28", 14]);
  await expect.poll(() => zoomCategories(page, first)).toEqual(february);
  await expect.poll(() => zoomCategories(page, second)).toEqual(february);
  await shows(page, "Readings", "270");
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom")).toBe("days:2025-02-01..2025-02-28");
  const link = page.url();
  expect([...new URLSearchParams(new URL(link).hash.slice(1)).keys()]).toEqual(["zoom"]);
  await page.goto(link);
  await expect.poll(() => zoomCategories(page, first)).toEqual(february);
  await expect.poll(() => zoomCategories(page, second)).toEqual(february);
  await shows(page, "Readings", "270");
  await resetZoom(page, second).click();
  await expect.poll(() => zoomCategories(page, first)).toEqual(all);
  await expect.poll(() => zoomCategories(page, second)).toEqual(all);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("zoom")).toBe(false);
  await page.goto(link);
  await expect.poll(() => zoomCategories(page, first)).toEqual(february);
  await resetZoom(page, first).click();
  await expect.poll(() => zoomCategories(page, second)).toEqual(all);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("zoom")).toBe(false);
  await page.goto(link);
  await expect.poll(() => zoomCategories(page, second)).toEqual(february);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(() => zoomCategories(page, first)).toEqual(all);
  await expect.poll(() => zoomCategories(page, second)).toEqual(all);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("zoom")).toBe(false);
  await shows(page, "Readings", "270");
  expect(errors).toEqual([]);
});

test("double-click reset preserves active filters, while genuine single clicks retain their behavior", async ({ page }) => {
  const active = "#date=2025-02-01..2025-02-28&region=EU";
  const errors = await open(page, "hand", active);
  const title = "Daily revenue";
  await shows(page, "Revenue", "$300.00"); // hand README: EU's February revenue, 120 + 180
  const selected = new URL(page.url()).hash;
  const allLabels = await xLabels(page, title);
  await zoomBox(page, title).click();
  await boxZoom(page, title, ["2025-02-01", 0], ["2025-02-07", 100]);
  const empty = await chartPoint(page, title, ["2025-02-02", 80]);
  await page.mouse.dblclick(empty.x, empty.y);
  await expect.poll(() => xLabels(page, title)).toEqual(allLabels);
  await shows(page, "Revenue", "$300.00");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  await expect(page.getByRole("button", { name: "Remove region: EU" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe(selected);

  // On a click-enabled chart, even a double-click on a data point is only a local zoom reset.
  await page.goto(built("click") + active);
  await shows(page, "Revenue", "$300.00");
  await boxZoom(page, title, ["2025-02-01", 0], ["2025-02-28", 200]);
  let point = await chartPoint(page, title, ["2025-02-15", 180]);
  await page.mouse.dblclick(point.x, point.y);
  await page.waitForTimeout(800);
  await shows(page, "Revenue", "$300.00");
  expect(new URL(page.url()).hash).toBe(selected);
  // A subsequent genuine single click still selects Feb 15: EU's 180 order; the date and region remain.
  point = await chartPoint(page, title, ["2025-02-15", 180]);
  await page.mouse.click(point.x, point.y);
  await shows(page, "Revenue", "$180.00");
  const params = new URL(page.url()).hash.slice(1);
  expect(new URLSearchParams(params).get("day")).toBe("2025-02-15");
  expect(new URLSearchParams(params).get("date")).toBe("2025-02-01..2025-02-28");
  expect(new URLSearchParams(params).get("region")).toBe("EU");
  expect(errors).toEqual([]);
});

// Issue #344: on a dense line ECharts draws only some point symbols; a click (and Ctrl/Cmd-click) on the line where a day has
// no symbol still picks that day. 700 px wide so the axis is dense with any system font.
test("a click on the line picks a day whose symbol ECharts thinned, and Ctrl/Cmd-click adds another", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  const errors = await open(page, "dense", "#date=2025-01-01..2025-03-31");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  // Days whose symbol is not drawn, with their place on the line (the chart scrolled into view first, as chartPoint does).
  await tile(page, title).getByRole("img").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const thinned = await tile(page, title).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const chart = (await import(charts.url)).getInstanceByDom(node);
    const data = chart.getModel().getSeriesByIndex(0).getData();
    const box = node.getBoundingClientRect();
    const days = [];
    data.each(i => {
      const row = data.getRawDataItem(i);
      // Days with revenue only: a day without a sale is no option of the `day` filter, drawn symbol or not.
      if (data.getItemGraphicEl(i) || !(row.y > 0)) return;
      const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [row.x, row.y]);
      days.push({ day: row.x, x: box.x + x, y: box.y + y });
    });
    return days;
  });
  expect(thinned.length, "days with revenue whose symbol is thinned").toBeGreaterThanOrEqual(2);
  const [first, second] = [thinned[0], thinned.at(-1)];
  // The filter panel is a closed disclosure at this width, so the state is read from the link (and the chips exist).
  const days = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).getAll("day");
  await page.mouse.click(first.x, first.y);
  await expect.poll(days).toEqual([first.day]);
  await expect(page.getByRole("button", { name: `Remove day: ${first.day}`, includeHidden: true })).toHaveCount(1);
  await page.waitForTimeout(600); // past the double-click window, so the next click is a click of its own
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.click(second.x, second.y);
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(days).toEqual([first.day, second.day]);
  // A click away from the line, between two days, picks nothing.
  await page.waitForTimeout(600);
  await page.mouse.click(first.x + 4, first.y - 60);
  await page.waitForTimeout(800);
  expect(days()).toEqual([first.day, second.day]);
  expect(errors).toEqual([]);
});

test("rapid distinct point clicks keep both selections and double-click resets only zoom", async ({ page }) => {
  const errors = await open(page, "click", "#date=2025-02-01..2025-02-28&region=EU");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$300.00");
  const first = await chartPoint(page, title, ["2025-02-05", 120]);
  const second = await chartPoint(page, title, ["2025-02-15", 180]);
  expect(Math.abs(second.x - first.x)).toBeGreaterThan(30);
  // Hover reveals the auto-hidden point symbol before the timed clicks.
  await page.mouse.move(first.x, first.y);
  await expect(tile(page, title).getByText("2025-02-05", { exact: true })).toBeVisible();
  await expect(tile(page, title).getByText("$120.00", { exact: true })).toBeVisible();
  const started = Date.now();
  await page.mouse.click(first.x, first.y);
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.click(second.x, second.y);
  await page.keyboard.up("ControlOrMeta");
  expect(Date.now() - started).toBeLessThan(500);
  // Allow the single-click disambiguation timer and resulting refreshes to settle.
  await page.waitForTimeout(800);
  await expect(page.getByRole("button", { name: "Remove day: 2025-02-05" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove day: 2025-02-15" })).toBeVisible();
  await shows(page, "Revenue", "$300.00"); // EU Feb 5 + Feb 15 = 120 + 180
  const selected = new URL(page.url()).hash;
  const allLabels = await xLabels(page, title);
  await boxZoom(page, title, ["2025-02-01", 0], ["2025-02-20", 160]);
  await expect.poll(() => xLabels(page, title)).not.toEqual(allLabels);
  const point = await chartPoint(page, title, ["2025-02-05", 120]);
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(() => xLabels(page, title)).toEqual(allLabels);
  await page.waitForTimeout(800);
  await shows(page, "Revenue", "$300.00");
  expect(new URL(page.url()).hash).toBe(selected);
  expect(errors).toEqual([]);
});

test("the x slider and Ctrl/Cmd wheel zoom locally; a plain wheel only scrolls the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const errors = await open(page, "plain");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$2,260.50");
  const point = await chartPoint(page, title, ["2025-02-15", 100]);
  await page.mouse.move(point.x, point.y);
  const scroll = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(scroll);
  expect(await zoomWindow(page, title)).toEqual({ start: 0, end: 100 });

  for (const modifier of ["Control", "Meta"]) {
    await resetZoom(page, title).click();
    await page.mouse.move(point.x, point.y);
    await page.keyboard.down(modifier);
    await page.mouse.wheel(0, -240);
    await page.keyboard.up(modifier);
    await expect.poll(async () => {
      const { start, end } = await zoomWindow(page, title);
      return end - start;
    }).toBeLessThan(100);
    await shows(page, "Revenue", "$2,260.50");
    const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
    expect(params.get("zoom")).toMatch(/^daily:/);
    expect([...params.keys()]).toEqual(["zoom"]);
  }

  await resetZoom(page, title).click();
  await tile(page, title).getByRole("img").evaluate(node => node.scrollIntoView({ block: "end" }));
  const handle = await tile(page, title).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const chart = (await import(charts.url)).getInstanceByDom(node);
    const model = chart.getModel().getComponent("dataZoom", 1);
    const slider = chart.getViewOfComponentModel(model);
    const box = node.getBoundingClientRect();
    return { x: box.x + slider._location.x + slider._handleEnds[1], y: box.y + slider._location.y + slider._size[1] / 2 };
  });
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, handle.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await zoomWindow(page, title)).end).toBeLessThan(100);
  await shows(page, "Revenue", "$2,260.50");
  const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(params.get("zoom")).toMatch(/^daily:/);
  expect([...params.keys()]).toEqual(["zoom"]);
  expect(errors).toEqual([]);
});

test("x-only wheel zoom keeps the y axis automatic after removing a filter", async ({ page }) => {
  const errors = await open(page, "plain", "#region=EU");
  const title = "Daily revenue";
  await shows(page, "Revenue", "$850.00");
  const point = await chartPoint(page, title, ["2025-02-05", 120]);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(async () => (await zoomWindow(page, title)).end - (await zoomWindow(page, title)).start).toBeLessThan(100);
  expect(await zoomWindow(page, title, 2)).toEqual({ start: 0, end: 100 });
  await page.getByRole("button", { name: "Remove region: EU" }).click();
  await shows(page, "Revenue", "$2,260.50");
  await expect.poll(() => zoomWindow(page, title, 2)).toEqual({ start: 0, end: 100 });
  // The unfiltered Feb 5 peak is 120 + 220 = 340; it must remain on the plotted axis.
  const peak = await chartPoint(page, title, ["2025-02-05", 340]);
  await expect.poll(() => paintedAt(page, title, peak)).toBe(true);
  expect(errors).toEqual([]);
});

test.describe("touch zoom", () => {
  test.use({ hasTouch: true });
  test("a two-finger pinch zooms x without a filter change", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "CDP touch emulation is Chromium-only");
    const errors = await open(page, "hand");
    const title = "Daily revenue";
    await shows(page, "Revenue", "$2,260.50");
    const center = await chartPoint(page, title, ["2025-02-15", 100]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: center.x - 40, y: center.y }, { x: center.x + 40, y: center.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: center.x - 100, y: center.y }, { x: center.x + 100, y: center.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => {
      const { start, end } = await zoomWindow(page, title);
      return end - start;
    }).toBeLessThan(100);
    await shows(page, "Revenue", "$2,260.50");
    const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
    expect(params.get("zoom")).toBeTruthy();
    expect([...params.keys()]).toEqual(["zoom"]);
    expect(errors).toEqual([]);
  });
  test("touch: a one-finger Rectangle applies once on release, Escape drops it, Clear selection restores, and two fingers zoom instead", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "CDP touch emulation is Chromium-only");
    const errors = await open(page, "selection");
    const title = "Precipitation against temperature";
    await shows(page, "Readings", "270");
    const group = tile(page, title).getByRole("group", { name: "Chart actions" });
    await expect(group.getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "true");
    const a = await chartPoint(page, title, [10, 8]);
    const b = await chartPoint(page, title, [15, 2]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
    // Escape in the middle of a drag cancels it: the release changes nothing and the next drag works.
    await touch("touchStart", a);
    await touch("touchMove", { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    await page.keyboard.press("Escape");
    await touch("touchMove", b);
    await touch("touchEnd");
    await shows(page, "Readings", "270");
    expect(new URL(page.url()).hash).toBe("");
    await touch("touchStart", a);
    await touch("touchMove", b);
    await touch("touchEnd");
    await shows(page, "Readings", "15");
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).toString()).toBe("temperature=10..15&precipitation=2..8");
    // A second drag cancelled by Escape leaves the committed selection intact.
    await touch("touchStart", a);
    await touch("touchMove", { x: a.x + 5, y: a.y + 9 });
    await page.keyboard.press("Escape");
    await touch("touchEnd");
    await shows(page, "Readings", "15");
    // Clear selection from the keyboard; the focus does not stay on the button that switches off.
    const clear = group.getByRole("button", { name: "Clear selection" });
    await clear.focus();
    await page.keyboard.press("Enter");
    await shows(page, "Readings", "270");
    await expect(clear).toBeDisabled();
    await expect(clear).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.closest("[role=group]")?.getAttribute("aria-label"))).toBe("Chart actions");
    // Two fingers: the first finger's drag is dropped and the window changes, never the filter.
    const mid = await chartPoint(page, title, [12.5, 5]);
    await touch("touchStart", { x: mid.x - 20, y: mid.y });
    await touch("touchMove", { x: mid.x - 30, y: mid.y });
    await touch("touchStart", { x: mid.x - 30, y: mid.y }, { x: mid.x + 30, y: mid.y });
    await touch("touchMove", { x: mid.x - 90, y: mid.y }, { x: mid.x + 90, y: mid.y });
    await touch("touchEnd");
    await shows(page, "Readings", "270");
    await expect.poll(async () => (await zoomWindow(page, title)).end - (await zoomWindow(page, title)).start).toBeLessThan(100);
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("temperature")).toBe(false);
    // Two fingers moved together at a fixed 80 px separation pan the narrowed window with them: it translates, keeps its span, and sets no filter.
    const narrowed = await zoomWindow(page, title);
    await touch("touchStart", { x: mid.x - 40, y: mid.y }, { x: mid.x + 40, y: mid.y });
    for (let dx = 5; dx <= 45; dx += 5) { await touch("touchMove", { x: mid.x - 40 + dx, y: mid.y }, { x: mid.x + 40 + dx, y: mid.y }); }
    await touch("touchEnd");
    const panned = await zoomWindow(page, title);
    expect(panned.end - panned.start).toBeCloseTo(narrowed.end - narrowed.start, 0);
    expect(panned.start).toBeLessThan(narrowed.start - 1); // fingers moved right: the data follows, so the window moves toward lower x
    await shows(page, "Readings", "270");
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("temperature")).toBe(false);
    expect(errors).toEqual([]);
  });
  test("zoom false lets the primary brush finish after a secondary pointerdown", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "CDP touch emulation is Chromium-only");
    const errors = await open(page, "off");
    const title = "Daily revenue";
    await shows(page, "Revenue", "$2,260.50");
    const first = await chartPoint(page, title, ["2025-02-01", 137]);
    const middle = await chartPoint(page, title, ["2025-02-15", 137]);
    const last = await chartPoint(page, title, ["2025-02-28", 137]);
    const other = await chartPoint(page, title, ["2025-01-05", 137]);
    const primary = (point, x = point.x) => ({ x, y: point.y, id: 1 });
    const secondary = { x: other.x, y: other.y, id: 2 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [primary(first, first.x - 3)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [primary(middle)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [primary(middle), secondary] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [primary(last, last.x + 3), secondary] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [secondary] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await shows(page, "Revenue", "$790.00");
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    expect(new URL(page.url()).hash).toBe("#date=2025-02-01..2025-02-28");
    expect(errors).toEqual([]);
  });
});

test("box zoom selects numeric categories 2 through 4, not their zero-based positions", async ({ page }) => {
  const errors = await open(page, "numeric");
  const title = "Numeric categories";
  await expect.poll(() => zoomCategories(page, title)).toEqual([1, 2, 3, 4, 5]);
  // Wheel affects the categorical x axis only, not the eligible primary y window.
  const point = await chartPoint(page, title, [2, 24]);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(async () => (await zoomWindow(page, title)).end - (await zoomWindow(page, title)).start).toBeLessThan(100);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("zoom")).toBe(false);
  await resetZoom(page, title).click();
  // On a category axis these conversion inputs are ordinals 1..3, hence the displayed labels 2..4; y is 8*x.
  await boxZoom(page, title, [1, 16], [3, 32]);
  await expect.poll(() => zoomCategories(page, title)).toEqual([2, 3, 4]);
  expect(errors).toEqual([]);
});

test("a partially overlapping refresh retains only surviving zoomed dates", async ({ page }) => {
  const errors = await open(page, "hand");
  const title = "Revenue by sales day";
  await shows(page, "Revenue", "$2,260.50");
  await zoomBox(page, title).click();
  await boxZoom(page, title, ["2025-02-05", 0], ["2025-03-05", 380]);
  await expect.poll(() => zoomCategories(page, title)).toEqual(["2025-02-05", "2025-02-15", "2025-02-25", "2025-03-05"]);
  await page.getByLabel("From", { exact: true }).fill("2025-02-15");
  await shows(page, "Revenue", "$1,220.50"); // 2,260.50 minus January's 700 and Feb 5's 340
  await expect.poll(() => zoomCategories(page, title)).toEqual(["2025-02-15", "2025-02-25", "2025-03-05"]);
  expect(errors).toEqual([]);
});

test("an overlapping data refresh preserves domain endpoint identities, and page Reset restores the full view", async ({ page }) => {
  const errors = await open(page, "hand");
  const title = "Revenue by sales day";
  await shows(page, "Revenue", "$2,260.50");
  await zoomBox(page, title).click();
  await boxZoom(page, title, ["2025-02-05", 0], ["2025-03-05", 240]);
  const categories = ["2025-02-05", "2025-02-15", "2025-02-25", "2025-03-05"];
  await expect.poll(() => zoomCategories(page, title)).toEqual(categories);

  // From Feb 5 the domain loses January, but all four inspected categories (Feb 5, Feb 15, Feb 25, Mar 5) remain.
  await page.getByLabel("From", { exact: true }).fill("2025-02-05");
  await shows(page, "Revenue", "$1,560.50"); // hand README: total 2,260.50 less January's 700.00
  await expect.poll(() => zoomCategories(page, title)).toEqual(categories);

  // The domain now equals the box. Widening it again must not restore automatic x sizing.
  await page.getByLabel("To", { exact: true }).fill("2025-03-05");
  await shows(page, "Revenue", "$1,170.00"); // February's 790 plus Mar 5's 380
  await expect.poll(() => zoomWindow(page, title)).toEqual({ start: 0, end: 100 });
  await expect.poll(() => zoomCategories(page, title)).toEqual(categories);
  await page.getByLabel("From", { exact: true }).fill("2025-01-01");
  await shows(page, "Revenue", "$1,870.00"); // the boxed dates plus January's 700
  await expect.poll(() => tile(page, title).getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().xAxis[0].data;
  })).toEqual(["2025-01-05", "2025-01-15", "2025-01-25", ...categories]);
  await expect.poll(() => zoomCategories(page, title)).toEqual(categories);

  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Revenue", "$2,260.50");
  await expect.poll(() => zoomWindow(page, title)).toEqual({ start: 0, end: 100 });
  expect(errors).toEqual([]);
});

// Spec 0022 §3, acceptance 4 and 6: the day shortcuts of a date axis, in the Zoom panel. Expected windows are counted by hand: the
// data ends on 2026-12-10, so 7 days are Dec 4–10, 30 days Nov 11 – Dec 10 and 90 days Sep 12 – Dec 10, both ends counted in.
const zoomParam = page => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
async function calendar(page, title, { config = "calendar-days", hash = "", rows = "100" } = {}) {
  const errors = await open(page, config, hash);
  await shows(page, "Rows", rows);
  const chart = tile(page, title);
  await expect(chart.getByRole("img").first()).toBeVisible();
  await chart.scrollIntoViewIfNeeded();
  const panel = await openZoom(chart);
  const button = name => panel.getByRole("button", { name, exact: true });
  return { errors, chart, panel, button };
}
// The page shows a date axis' window on every chart of the group: the first and last label of the ECharts category peer.
const lineDays = page => zoomCategories(page, "Line days").then(days => [days[0], days.at(-1)]);

for (const origin of ["Line days", "Scatter days", "Vega days"]) {
  test(`${origin} day shortcuts show the last calendar days, each one undo step, without filtering`, async ({ page }) => {
    await countWorkerMessages(page);
    const { errors, button } = await calendar(page, origin);
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    await expect(button("All")).toBeDisabled(); // the whole axis is already shown
    await expect(button("Undo zoom")).toBeDisabled();
    const messages = await page.evaluate(() => window.zoomWorkerMessages);
    // Unfiltered, the date inputs show the days the data has.
    const period = () => Promise.all(["From", "To"].map(name => page.getByLabel(name, { exact: true }).inputValue()));
    expect(await period()).toEqual(["2026-09-02", "2026-12-10"]);
    const windows = [["7 days", "2026-12-04"], ["30 days", "2026-11-11"], ["90 days", "2026-09-12"]];
    for (const [name, start] of windows) {
      await button(name).click();
      await expect.poll(() => zoomParam(page)).toBe(`days:${start}..2026-12-10`);
      await expect.poll(() => lineDays(page)).toEqual([start, "2026-12-10"]); // the linked peer follows
      await expect(button(name)).toBeDisabled(); // pressing it again would change nothing
    }
    await button("All").click();
    await expect.poll(() => zoomParam(page)).toBeNull();
    await expect(button("All")).toBeDisabled();
    // Four changes, four steps back, and no more.
    for (const [, start] of windows.reverse()) {
      await button("Undo zoom").click();
      await expect.poll(() => zoomParam(page)).toBe(`days:${start}..2026-12-10`);
    }
    await button("Undo zoom").click();
    await expect.poll(() => zoomParam(page)).toBeNull();
    await expect(button("Undo zoom")).toBeDisabled();
    // View only: no filter, no chip, no query.
    await shows(page, "Rows", "100");
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    expect(await period()).toEqual(["2026-09-02", "2026-12-10"]);
    expect(await page.evaluate(() => window.zoomWorkerMessages)).toBe(messages);
    expect(errors).toEqual([]);
  });
}

test("day shortcuts are clipped to a shorter domain and snap to the days that have rows", async ({ page }) => {
  const { errors, button } = await calendar(page, "Ten days");
  await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
  // Ten days of data: 30 days, 90 days and All are the view it already has.
  for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
  await button("7 days").click();
  await expect.poll(() => zoomParam(page)).toBe("ten:2026-12-04..2026-12-10");
  await button("30 days").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  await button("Undo zoom").click();
  await expect.poll(() => zoomParam(page)).toBe("ten:2026-12-04..2026-12-10");
  await button("Undo zoom").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  await expect(button("Undo zoom")).toBeDisabled();
  await page.keyboard.press("Escape");
  // Rows newest first, none for Dec 4: the seven calendar days Dec 4–10 hold the six days from Dec 5.
  const sparse = tile(page, "Sparse days");
  await sparse.scrollIntoViewIfNeeded();
  const panel = await openZoom(sparse);
  const days = panel.getByRole("button", { name: "7 days", exact: true });
  await expect(days).toBeEnabled({ timeout: 1500 });
  await expect(panel.getByRole("button", { name: "90 days", exact: true })).toBeDisabled(); // 40 days of data
  await days.click();
  await expect.poll(() => zoomParam(page)).toBe("sparse:2026-12-05..2026-12-10");
  expect((await zoomCategories(page, "Sparse days")).sort()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  await panel.getByRole("button", { name: "30 days", exact: true }).click();
  await expect.poll(() => zoomParam(page)).toBe("sparse:2026-11-11..2026-12-10");
  expect(errors).toEqual([]);
});

test("day shortcuts end on the last day the date filter leaves and keep that filter", async ({ page }) => {
  const { errors, button } = await calendar(page, "Line days", { hash: "#date=2026-10-01..2026-11-30", rows: "61" });
  const filter = async () => {
    await shows(page, "Rows", "61");
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-10-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-11-30");
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("date")).toBe("2026-10-01..2026-11-30");
  };
  await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
  await expect(button("90 days")).toBeDisabled(); // 61 days are left
  await button("7 days").click();
  await expect.poll(() => zoomParam(page)).toBe("days:2026-11-24..2026-11-30");
  await filter();
  await button("All").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  await filter();
  await button("Undo zoom").click();
  await expect.poll(() => zoomParam(page)).toBe("days:2026-11-24..2026-11-30");
  await filter();
  expect(errors).toEqual([]);
});

test("a day shortcut leaves the chart's own vertical window, and Undo brings both back", async ({ page }) => {
  const { errors, button } = await calendar(page, "Scatter days");
  await expect(button("Zoom in")).toBeEnabled({ timeout: 1500 });
  await button("Zoom in").click();
  await expect.poll(() => zoomParam(page)).not.toBeNull();
  const zoomedIn = zoomParam(page);
  const vertical = await zoomWindow(page, "Scatter days", 2);
  expect(vertical).not.toEqual({ start: 0, end: 100 });
  await button("7 days").click();
  await expect.poll(() => zoomParam(page)).toBe("days:2026-12-04..2026-12-10");
  expect(await zoomWindow(page, "Scatter days", 2)).toEqual(vertical);
  await button("Undo zoom").click();
  await expect.poll(() => zoomParam(page)).toBe(zoomedIn);
  expect(await zoomWindow(page, "Scatter days", 2)).toEqual(vertical);
  await button("Undo zoom").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  await expect.poll(() => zoomWindow(page, "Scatter days", 2)).toEqual({ start: 0, end: 100 });
  expect(errors).toEqual([]);
});

test("a number axis has no day shortcuts", async ({ page }) => {
  await open(page, "linked-controls");
  await shows(page, "Rows", "21");
  for (const title of ["ECharts points", "Vega points"]) {
    const panel = await openZoom(tile(page, title));
    await expect(panel.getByRole("button", { name: "Zoom in", exact: true })).toBeVisible();
    for (const name of ["7 days", "30 days", "90 days", "All"]) await expect(panel.getByRole("button", { name, exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});

for (const title of ["Line days", "Vega days"]) {
  test(`German ${title} day shortcuts work by keyboard at 320px and doubled text`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const errors = await open(page, "calendar-days-de");
    await shows(page, "Rows", "100");
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    const chart = tile(page, title);
    await expect(chart.getByRole("img").first()).toBeVisible();
    const toggle = chart.getByRole("group", { name: "Diagrammaktionen" }).getByRole("button", { name: "Zoom", exact: true });
    const panel = chart.getByRole("group", { name: "Zoom", exact: true });
    const button = name => panel.getByRole("button", { name, exact: true });
    const tabTo = async control => {
      const key = await control.evaluate(node => (node.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING ? "Shift+Tab" : "Tab"));
      for (let i = 0; i < 80 && !(await control.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press(key);
      await expect(control).toBeFocused();
    };
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await tabTo(toggle);
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await expect(button("7 Tage")).toBeEnabled({ timeout: 1500 });
    for (const name of ["7 Tage", "30 Tage", "90 Tage", "Alle"]) {
      const box = await button(name).boundingBox();
      expect(box.x, name).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, name).toBeLessThanOrEqual(320);
    }
    await fits();
    for (const [name, start] of [["7 Tage", "2026-12-04"], ["30 Tage", "2026-11-11"]]) {
      await tabTo(button(name));
      await page.keyboard.press("Enter");
      await expect.poll(() => zoomParam(page)).toBe(`days:${start}..2026-12-10`);
      // The shortcut now changes nothing and is off: the keyboard stays in the panel.
      await expect(button(name)).toBeDisabled();
      expect(await panel.evaluate(node => node.contains(document.activeElement))).toBe(true);
    }
    await tabTo(button("Alle"));
    await page.keyboard.press("Enter");
    await expect.poll(() => zoomParam(page)).toBeNull();
    await tabTo(button("Zoom rückgängig"));
    await page.keyboard.press("Enter");
    await expect.poll(() => zoomParam(page)).toBe("days:2026-11-11..2026-12-10");
    await fits();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
    expect(errors).toEqual([]);
  });
}

const edges = (page, title) => calendar(page, title, { config: "calendar-edges", rows: "20" });
// A Vega chart's points inside its plot: the others are clipped away, not removed.
const vegaPoints = (page, title) => tile(page, title).evaluate(node => {
  const plot = node.querySelector("g.mark-group path.background").getBoundingClientRect();
  const inside = mark => (({ x, width }) => x + width / 2 >= plot.left - 0.5 && x + width / 2 <= plot.right + 0.5)(mark.getBoundingClientRect());
  return [...node.querySelectorAll("g.mark-symbol path")].filter(inside).length;
});

test("a row without a date keeps its place on the axis and is no day for the shortcuts", async ({ page }) => {
  const { errors, chart, button } = await edges(page, "Undated row");
  await expect(chart.getByRole("alert")).toHaveCount(0);
  await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
  // Ten dated days, Dec 1–10: the longer shortcuts are the view it already has.
  for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
  await button("7 days").click();
  await expect.poll(() => zoomParam(page)).toBe("gap:2026-12-04..2026-12-10");
  expect(await zoomCategories(page, "Undated row")).toEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  await button("All").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  expect(await zoomCategories(page, "Undated row")).toHaveLength(11); // the undated row is still an entry
  await page.keyboard.press("Escape");
  // No dated row at all: the chart is drawn, and no shortcut has anything to show.
  const none = tile(page, "No dates");
  await none.scrollIntoViewIfNeeded();
  await expect(none.getByRole("img")).toBeVisible();
  await expect(none.getByRole("alert")).toHaveCount(0);
  const panel = await openZoom(none);
  for (const name of ["7 days", "30 days", "90 days", "All"]) await expect(panel.getByRole("button", { name, exact: true })).toBeDisabled();
  expect(errors).toEqual([]);
});

// 20 plotted days, Nov 21 – Dec 10, on an axis that runs to the end of December, of rows that a filter cuts down to them, or of a
// field the spec calculates: the shortcuts count from the last plotted point.
for (const [title, id] of [["Padded month", "nice"], ["Fixed months", "fixed"], ["Filtered tail", "tail"], ["Calculated month", "calc"]]) {
  test(`${title}: day shortcuts end on the last day with a row, and All keeps the axis as written`, async ({ page }) => {
    const { errors, chart, button } = await edges(page, title);
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
    const ticks = () => chart.locator(".role-axis-label").allInnerTexts();
    const written = await ticks();
    expect(await vegaPoints(page, title)).toBe(20);
    await button("7 days").click();
    await expect.poll(() => zoomParam(page)).toBe(`${id}:2026-12-04..2026-12-10`);
    await expect.poll(() => vegaPoints(page, title)).toBe(7);
    await button("All").click();
    await expect.poll(() => zoomParam(page)).toBeNull();
    await expect.poll(ticks).toEqual(written);
    expect(await vegaPoints(page, title)).toBe(20);
    await button("Undo zoom").click();
    await expect.poll(() => zoomParam(page)).toBe(`${id}:2026-12-04..2026-12-10`);
    await expect.poll(() => vegaPoints(page, title)).toBe(7);
    expect(errors).toEqual([]);
  });
}

test("a free chart's day shortcuts end on the last day with a row, not on its axis' own maximum", async ({ page }) => {
  const { errors, button } = await edges(page, "Free month");
  await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
  for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
  const written = await xLabels(page, "Free month");
  await button("7 days").click();
  await expect.poll(() => zoomParam(page)).toBe("max:2026-12-04..2026-12-10");
  await button("All").click();
  await expect.poll(() => zoomParam(page)).toBeNull();
  await expect.poll(() => xLabels(page, "Free month")).toEqual(written);
  expect(errors).toEqual([]);
});

// Samples at noon, as a column and as a field the spec calculates.
for (const [title, id, peer] of [["Noon points", "noon", "Noon peer"], ["Calculated noon", "calcnoon", "Calculated noon peer"]]) {
  test(`${title}: a window's last day holds that day's samples, and its link names days only`, async ({ page }) => {
    const { errors, button } = await edges(page, title);
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    expect(await vegaPoints(page, title)).toBe(20);
    await button("7 days").click();
    await expect.poll(() => zoomParam(page)).toBe(`${id}:2026-12-04..2026-12-10`);
    await expect.poll(() => vegaPoints(page, title)).toBe(7); // the noon of Dec 10 is one of them
    await expect.poll(() => zoomCategories(page, peer).then(days => [days[0], days.at(-1)])).toEqual(["2026-12-04", "2026-12-10"]);
    await button("All").click();
    await expect.poll(() => zoomParam(page)).toBeNull();
    await expect.poll(() => vegaPoints(page, title)).toBe(20);
    await button("Undo zoom").click();
    await expect.poll(() => zoomParam(page)).toBe(`${id}:2026-12-04..2026-12-10`);
    await expect.poll(() => vegaPoints(page, title)).toBe(7);
    expect(errors).toEqual([]);
  });
}

for (const width of [1280, 320]) {
  test(`the one slider paints the whole series behind any window at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { errors, chart, button } = await edges(page, "Waves");
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    // Peaks and troughs, both painted in every column: under the window that is the whole axis, and beside the one of seven days.
    const painted = async () => {
      await expect.poll(() => sliderOutline(chart.getByRole("img")).then(({ flat }) => flat)).toBe(0);
      const { sliders, shapes } = await sliderOutline(chart.getByRole("img"));
      expect(sliders).toBe(1);
      expect(shapes).toBeGreaterThan(1);
    };
    await painted();
    await button("7 days").click();
    await expect.poll(() => zoomParam(page)).toBe("waves:2026-12-04..2026-12-10");
    await painted();
    expect(errors).toEqual([]);
  });
}

// Spec 0022 §4 and acceptance 4 and 6 (#425): the shared guide of linked charts. The fixture's days are 1–10 Dec 2026 with y the day
// of the month. Where a chart should show the guide is taken from the chart itself: the place of that day's own drawn point.
const DEC = day => Date.UTC(2026, 11, day);
const guideOf = (page, title) => tile(page, title).getByRole("slider");
// A day's point in a chart of the guides fixture, in viewport pixels: a line preset's axis holds the days as entries, a scatter's their instants.
async function dayPoint(page, title, day) {
  if (title !== "Vega days") return chartPoint(page, title, [["Line days", "Sparse line", "Alone"].includes(title) ? `2026-12-${String(day).padStart(2, "0")}` : DEC(day), day]);
  const marks = tile(page, title).locator("g.mark-symbol path");
  await expect(marks).toHaveCount(10);
  await marks.first().evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await marks.nth(day - 1).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
// The guide a chart shows: where its line crosses the axis, in viewport pixels, and its label; null when it shows none.
const guideShown = (page, title) => guideOf(page, title).evaluate(node => {
  const [line, label] = node.children; // the layer holds the line and its label, nothing else
  const box = line.getBoundingClientRect();
  return line.checkVisibility() ? { x: box.x + box.width / 2, y: box.y + box.height / 2, label: label.checkVisibility() ? label.textContent : null } : null;
});
async function expectGuide(page, title, x, label) {
  await expect.poll(async () => (await guideShown(page, title))?.label, { message: title }).toBe(label);
  expect(Math.abs((await guideShown(page, title)).x - x), `${title} at ${x}`).toBeLessThanOrEqual(1);
}
// The label lies whole inside the guide's layer, which clips what leaves it.
async function expectLabelWhole(page, title) {
  const [layer, label] = await guideOf(page, title).evaluate(node => [node, node.children[1]].map(part => (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(part.getBoundingClientRect())));
  for (const [side, sign] of [["left", 1], ["top", 1], ["right", -1], ["bottom", -1]]) expect(sign * (label[side] - layer[side]), `${title}: the label's ${side} edge`).toBeGreaterThanOrEqual(-0.5);
}
const expectNoGuide = (page, title) => expect.poll(() => guideShown(page, title), { message: title }).toBeNull();
// The mouse a little beside a day's point, with no button held: the guide goes to the plotted day, not to the pointer. A scroll
// moves the plot away from under the mouse, which is the pointer leaving it: expected places are read before the hover.
async function hoverDay(page, title, day, beside = 3) {
  const at = await dayPoint(page, title, day);
  await page.mouse.move(at.x + beside - 20, at.y + 20);
  await page.mouse.move(at.x + beside, at.y + 20, { steps: 3 });
}
async function guides(page, config = "guides") {
  const errors = await open(page, config);
  await shows(page, "Rows", "10");
  for (const title of ["Line days", "Scatter days", "Early points"]) await expect(tile(page, title).getByRole("img")).toBeVisible();
  await expect(tile(page, "Vega days").locator("g.mark-symbol path")).toHaveCount(10);
  await expect(guideOf(page, "Vega days")).toBeVisible();
  return errors;
}
// Nothing the reader looked at became state: no filter, no chip, no link, no zoom step.
async function expectUntouched(page, hash = "") {
  await shows(page, "Rows", "10");
  expect(new URL(page.url()).hash).toBe(hash);
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
}

for (const origin of ["Line days", "Scatter days", "Vega days"]) {
  test(`a guide from ${origin} marks 6 Dec on linked charts of another width and engine`, async ({ page }) => {
    await countWorkerMessages(page);
    const errors = await guides(page);
    // Acceptance 4: the last 7 days of a series that ends on 10 Dec are 4–10 Dec.
    const panel = await openZoom(tile(page, origin));
    await panel.getByRole("button", { name: "7 days", exact: true }).click();
    await expect.poll(() => zoomParam(page)).toBe("days:2026-12-04..2026-12-10");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    const messages = await page.evaluate(() => window.zoomWorkerMessages);
    const widths = await Promise.all(["Line days", "Scatter days"].map(async title => (await guideOf(page, title).boundingBox()).width));
    expect(widths[0]).toBeGreaterThan(widths[1] * 1.5); // the same pixel fraction would not be the same day
    const at = {};
    for (const title of ["Line days", "Scatter days", "Vega days"]) at[title] = (await dayPoint(page, title, 6)).x;
    await hoverDay(page, origin, 6);
    for (const title of ["Line days", "Scatter days", "Vega days"]) {
      // A line chart under the pointer keeps its library's own axis line and tooltip: the page adds no second line there.
      if (title === origin && origin === "Line days") await expectNoGuide(page, title);
      else await expectGuide(page, title, at[title], "12/06/2026");
      await expect(guideOf(page, title)).toHaveAttribute("aria-valuetext", "12/06/2026");
    }
    // The peer whose days end on 5 Dec has no place for 6 Dec inside its view.
    await expectNoGuide(page, "Early points");
    await expect(guideOf(page, "Early points")).toHaveAttribute("aria-valuetext", "No guide");
    // A chart outside the group shows none.
    await expectNoGuide(page, "Alone");
    await expectUntouched(page, "#zoom=days:2026-12-04..2026-12-10");
    expect(await page.evaluate(() => window.zoomWorkerMessages)).toBe(messages); // no query ran
    expect(errors).toEqual([]);
  });
}

test("a peer without the day's sample shows the guide at the day and no value, or none where its axis has no such day", async ({ page }) => {
  const errors = await guides(page);
  // A time axis has a place for 6 Dec between its samples of 5 and 7 Dec: halfway, as the axis is linear in time.
  const [five, seven] = [await chartPoint(page, "Sparse points", [DEC(5), 5]), await chartPoint(page, "Sparse points", [DEC(7), 7])];
  const peerSeven = (await dayPoint(page, "Scatter days", 7)).x;
  await hoverDay(page, "Scatter days", 6);
  await expectGuide(page, "Sparse points", (five.x + seven.x) / 2, "12/06/2026"); // the day only: no value is made up
  await expect(tile(page, "Sparse points").getByText(/^\D*6(\.\d+)?\D*$/)).toHaveCount(0);
  // A daily category axis without 6 Dec has no place for it, and the guide is not moved to a neighbouring day.
  await expectNoGuide(page, "Sparse line");
  // Pointed at on the chart without 6 Dec, the guide goes to a day that chart plots: 7 Dec just right of the middle, 5 Dec left of it.
  const { y } = await chartPoint(page, "Sparse points", [DEC(5), 5]); // scrolled to it
  await page.mouse.move((five.x + seven.x) / 2 + 3, y);
  await page.mouse.move((five.x + seven.x) / 2 + 4, y);
  await expectGuide(page, "Sparse points", seven.x, "12/07/2026");
  await expectGuide(page, "Scatter days", peerSeven, "12/07/2026");
  await page.mouse.move((five.x + seven.x) / 2 - 4, y);
  await expectGuide(page, "Sparse points", five.x, "12/05/2026");
  await expectUntouched(page);
  expect(errors).toEqual([]);
});

test("a guide hides on a peer where the day lies outside its view, and only charts of a zoom group share it", async ({ page }) => {
  const errors = await guides(page);
  const [early, vega] = [(await chartPoint(page, "Early points", [DEC(4), 4])).x, (await dayPoint(page, "Vega days", 8)).x];
  await hoverDay(page, "Scatter days", 4);
  await expectGuide(page, "Early points", early, "12/04/2026");
  await hoverDay(page, "Scatter days", 8);
  await expectGuide(page, "Vega days", vega, "12/08/2026");
  await expectNoGuide(page, "Early points"); // its days end on 5 Dec
  await expectNoGuide(page, "Alone");
  // A standalone chart shows its own guide only; pointed at with the mouse, its library's own line stays the only line.
  await hoverDay(page, "Alone", 6);
  await expect(guideOf(page, "Alone")).toHaveAttribute("aria-valuetext", "12/06/2026");
  for (const title of ["Line days", "Scatter days", "Vega days"]) await expectNoGuide(page, title);
  // Bars on plain categories and a chart with `zoom: false` have no guide.
  for (const title of ["Bars", "Off"]) {
    await expect(tile(page, title).getByRole("img")).toBeVisible();
    await expect(guideOf(page, title)).toHaveCount(0);
  }
  await expectUntouched(page);
  expect(errors).toEqual([]);
});

for (const origin of ["Line days", "Scatter days", "Vega days"]) {
  test(`the keyboard steps the guide of ${origin} through its plotted days`, async ({ page }) => {
    const errors = await guides(page);
    const guide = guideOf(page, origin);
    await expect(guide).toHaveAccessibleName(`${origin}: Guide`);
    // One tab stop after the tile's own controls.
    await tile(page, origin).getByRole("button", { name: /^Download/ }).or(tile(page, origin).getByRole("combobox")).last().focus();
    for (let i = 0; i < 10 && !(await guide.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(guide).toBeFocused();
    const peer = origin === "Scatter days" ? "Vega days" : "Scatter days";
    const step = async (key, day) => {
      await page.keyboard.press(key);
      const label = `12/${String(day).padStart(2, "0")}/2026`;
      await expect(guide).toHaveAttribute("aria-valuetext", label);
      // By keyboard the chart itself shows the page's line, as its peer does.
      for (const title of [origin, peer]) await expectGuide(page, title, (await dayPoint(page, title, day)).x, label);
    };
    await step("ArrowRight", 1); // the first key starts at the first day in view
    await step("ArrowRight", 2);
    await step("ArrowUp", 3);
    await step("ArrowDown", 2);
    await step("ArrowLeft", 1);
    await step("ArrowLeft", 1); // it stops at the edge of the view
    await step("End", 10);
    await step("ArrowRight", 10);
    await step("Home", 1);
    expect(zoomParam(page)).toBeNull(); // and never moves the view
    // Escape takes the guide away and leaves the focus where it is; the next key starts again, Left at the last day.
    await page.keyboard.press("Escape");
    for (const title of [origin, peer]) await expectNoGuide(page, title);
    await expect(guide).toHaveAttribute("aria-valuetext", "No guide");
    await expect(guide).toBeFocused();
    await step("ArrowLeft", 10);
    // Leaving with Tab takes it away too.
    await page.keyboard.press("Tab");
    await expect(guide).not.toBeFocused();
    for (const title of [origin, peer]) await expectNoGuide(page, title);
    await expectUntouched(page);
    expect(errors).toEqual([]);
  });
}

test("keyboard steps stay inside a zoomed window, and the guide keeps its day when the window changes", async ({ page }) => {
  const errors = await open(page, "guides", "#zoom=days:2026-12-04..2026-12-10");
  await shows(page, "Rows", "10");
  await expect(tile(page, "Vega days").locator("g.mark-symbol path")).toHaveCount(10);
  const guide = guideOf(page, "Scatter days");
  await guide.focus();
  await page.keyboard.press("Home");
  await expect(guide).toHaveAttribute("aria-valuetext", "12/04/2026"); // the first day in view, not the first day of the data
  await page.keyboard.press("ArrowLeft");
  await expect(guide).toHaveAttribute("aria-valuetext", "12/04/2026");
  await page.keyboard.press("End");
  await expect(guide).toHaveAttribute("aria-valuetext", "12/10/2026");
  expect(zoomParam(page)).toBe("days:2026-12-04..2026-12-10");
  // Ctrl + wheel over the peer zooms the group: the guide stays on 10 Dec, at that day's new place.
  const before = (await dayPoint(page, "Line days", 10)).x;
  const middle = await dayPoint(page, "Line days", 7);
  await tile(page, "Line days").getByRole("img").locator("canvas").first().evaluate((canvas, point) => {
    canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 120, clientX: point.x, clientY: point.y }));
  }, middle);
  await expect.poll(() => zoomParam(page)).not.toBe("days:2026-12-04..2026-12-10");
  await expect.poll(async () => (await dayPoint(page, "Line days", 10)).x).not.toBe(before);
  for (const title of ["Line days", "Scatter days", "Vega days"]) await expectGuide(page, title, (await dayPoint(page, title, 10)).x, "12/10/2026");
  await expect(guide).toBeFocused();
  expect(errors).toEqual([]);
});

for (const origin of ["Scatter days", "Vega days"]) {
  test(`leaving, a press, a lost window, Escape and page Reset take the guide of ${origin} away, and nothing becomes state`, async ({ page }) => {
    await countWorkerMessages(page);
    const errors = await guides(page);
    const messages = await page.evaluate(() => window.zoomWorkerMessages);
    const peer = origin === "Scatter days" ? "Vega days" : "Scatter days";
    const shown = async day => {
      const { x } = await dayPoint(page, peer, day);
      await hoverDay(page, origin, day);
      await expectGuide(page, peer, x, `12/0${day}/2026`);
    };
    const gone = async () => {
      for (const title of [origin, peer, "Line days"]) await expectNoGuide(page, title);
    };
    // The pointer leaves the plot.
    await shown(6);
    await page.mouse.move(...(box => [box.x + box.width / 2, box.y + box.height / 2])(await page.getByRole("heading", { name: "Guides" }).boundingBox()));
    await gone();
    // A press: the drag belongs to the chart's tools, and the guide is not drawn while a button is held.
    await shown(5);
    await page.mouse.down();
    await gone();
    await page.mouse.move((await dayPoint(page, origin, 5)).x + 2, (await dayPoint(page, origin, 5)).y + 20);
    await gone();
    await page.mouse.up();
    // The window loses the focus.
    await shown(7);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await gone();
    // Escape.
    await shown(6);
    await page.keyboard.press("Escape");
    await gone();
    await expectUntouched(page);
    expect(await page.evaluate(() => window.zoomWorkerMessages)).toBe(messages); // no query ran
    const panel = await openZoom(tile(page, origin));
    await expect(panel.getByRole("button", { name: "Undo zoom", exact: true })).toBeDisabled(); // and no zoom step was made
    await page.keyboard.press("Escape");
    // Page Reset, by keyboard so that no press comes first.
    await shown(6);
    await page.getByRole("button", { name: "Reset", exact: true }).focus();
    await page.keyboard.press("Enter");
    await gone();
    await expectUntouched(page);
    expect(errors).toEqual([]);
  });
}

test("a guide keeps an active filter, a selection and the zoom history as they are", async ({ page }) => {
  await open(page, "linked-controls", "#zoom=numbers:25..75");
  await shows(page, "Rows", "21");
  const chart = tile(page, "ECharts points");
  await expect(chart.getByRole("img")).toBeVisible();
  const panel = await openZoom(chart);
  await panel.getByRole("button", { name: "Move right", exact: true }).click();
  await expect.poll(() => zoomParam(page)).toBe("numbers:37.5..87.5");
  await page.keyboard.press("Escape");
  // The scatter plots 0, 5, ... 100: in the window 37.5–87.5 the first is 40 and the last 85.
  const guide = guideOf(page, "ECharts points");
  await guide.focus();
  await page.keyboard.press("Home");
  await expect(guide).toHaveAttribute("aria-valuetext", "40");
  await expect(guideOf(page, "Vega points")).toHaveAttribute("aria-valuetext", "40");
  await page.keyboard.press("End");
  await expect(guide).toHaveAttribute("aria-valuetext", "85");
  const at = await chartPoint(page, "ECharts points", [85, 85]);
  await expectGuide(page, "ECharts points", at.x, "85");
  expect(zoomParam(page)).toBe("numbers:37.5..87.5");
  await shows(page, "Rows", "21");
  // The step made before the guide is still the one Undo takes back.
  await (await openZoom(chart)).getByRole("button", { name: "Undo zoom", exact: true }).click();
  await expect.poll(() => zoomParam(page)).toBe("numbers:25..75");
});

test("an author's ECharts dataZoom keeps its gestures and gets the guide", async ({ page }) => {
  const errors = await open(page, "author-zoom");
  const chart = tile(page, "Author zoom");
  await expect(chart.getByRole("img")).toBeVisible();
  const guide = guideOf(page, "Author zoom");
  await guide.focus();
  // The author's window is 20% to 80% of 0–100: the first plotted coordinate in view is 20.
  await page.keyboard.press("Home");
  await expect(guide).toHaveAttribute("aria-valuetext", "20");
  await page.keyboard.press("ArrowRight");
  await expect(guide).toHaveAttribute("aria-valuetext", "21");
  await page.keyboard.press("End");
  await expect(guide).toHaveAttribute("aria-valuetext", "80");
  await expect(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0); // still no page Zoom panel
  expect(new URL(page.url()).hash).toBe("");
  expect(errors).toEqual([]);
});

test.describe("guide touch", () => {
  test.use({ hasTouch: true });
  test("a finger shows no guide and its tap keeps its meaning", async ({ page }) => {
    const errors = await guides(page);
    const at = await dayPoint(page, "Scatter days", 6);
    await page.touchscreen.tap(at.x + 3, at.y + 20);
    for (const title of ["Line days", "Scatter days", "Vega days"]) await expectNoGuide(page, title);
    await expect(guideOf(page, "Scatter days")).toHaveAttribute("aria-valuetext", "No guide");
    // A finger landing ends a guide the keyboard put there.
    await guideOf(page, "Scatter days").focus();
    await page.keyboard.press("Home");
    await expectGuide(page, "Vega days", (await dayPoint(page, "Vega days", 1)).x, "12/01/2026");
    await page.touchscreen.tap(at.x + 3, at.y + 20);
    for (const title of ["Line days", "Scatter days", "Vega days"]) await expectNoGuide(page, title);
    await expectUntouched(page);
    expect(errors).toEqual([]);
  });
});

// The actually painted x-axis labels, between the grid and its slider, as transformed CSS-pixel boxes on the canvas.
const paintedXLabels = (page, title) => tile(page, title).getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const candidates = new Set(chart.getModel().getComponent("xAxis").axis.getViewLabels().map(label => label.formattedLabel));
  const grid = chart.getModel().getComponent("grid").coordinateSystem.getRect();
  return chart.getZr().storage.getDisplayList().filter(text => !text.invisible && candidates.has(text.style?.text)).map(text => {
    const rect = text.getBoundingRect().clone();
    rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
    return { text: text.style.text, color: text.style.fill, x: rect.x, y: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height };
  }).filter(label => label.y >= grid.y + grid.height && label.y < node.clientHeight - 36).sort((a, b) => a.x - b.x);
});
for (const width of [1440, 320]) {
  test(`German numeric scatter ticks stay visible at ${width}px`, async ({ page }) => {
    await page.context().setOffline(true);
    await page.setViewportSize({ width, height: 900 });
    const errors = await open(page, "guides-de");
    const image = tile(page, "Numeric scatter").getByRole("img");
    await expect(image).toBeVisible();
    await expect.poll(async () => (await paintedXLabels(page, "Numeric scatter")).map(label => label.text)).toContain("10.000");
    const labels = await paintedXLabels(page, "Numeric scatter");
    const canvas = await image.evaluate(node => ({ width: node.clientWidth, height: node.clientHeight }));
    expect(labels.at(-1).text).toBe("10.000");
    for (const label of labels) {
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.right).toBeLessThanOrEqual(canvas.width);
      expect(label.y).toBeGreaterThanOrEqual(0);
      expect(label.bottom).toBeLessThanOrEqual(canvas.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

async function expectGermanScatterDates(page) {
  // Let the real chart finish its resize before reading its painted text.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(async () => (await paintedXLabels(page, "Scatter days")).every(label => /^\d\d\.12\.2026$/.test(label.text))).toBe(true);
  const labels = await paintedXLabels(page, "Scatter days");
  expect(labels.length).toBeGreaterThan(1);
  expect(new Set(labels.map(label => label.text)).size).toBe(labels.length);
  // WCAG 1.4.3 on the colours of the labels actually painted over the theme surface.
  const ratios = await page.evaluate(colors => {
    const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const pixel = color => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = rgb => rgb.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const background = luminance(pixel(getComputedStyle(document.documentElement).getPropertyValue("--color-base-100")));
    return colors.map(color => {
      const text = luminance(pixel(color));
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    });
  }, labels.map(label => label.color));
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
  const canvas = await tile(page, "Scatter days").getByRole("img").evaluate(node => ({ width: node.clientWidth, height: node.clientHeight }));
  for (const [index, label] of labels.entries()) {
    const day = Date.parse(`2026-12-${label.text.slice(0, 2)}T00:00:00Z`);
    expect(day).toBeGreaterThanOrEqual(Date.parse("2026-12-01T00:00:00Z"));
    expect(day).toBeLessThanOrEqual(Date.parse("2026-12-10T00:00:00Z"));
    expect(label.x).toBeGreaterThanOrEqual(0);
    expect(label.y).toBeGreaterThanOrEqual(0);
    expect(label.right).toBeLessThanOrEqual(canvas.width);
    expect(label.bottom).toBeLessThanOrEqual(canvas.height);
    if (index) expect(label.x).toBeGreaterThanOrEqual(labels[index - 1].right);
  }
}

for (const origin of ["Scatter days", "Vega days"]) {
  test(`German ${origin} guide works by keyboard at 320px and doubled text`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = await guides(page, "guides-de");
    if (origin === "Scatter days") await expectGermanScatterDates(page);
    const dark = page.getByRole("checkbox", { name: /dark theme|dunkles design/i });
    await dark.focus();
    await page.keyboard.press("Space");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    if (origin === "Scatter days") await expectGermanScatterDates(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    if (origin === "Scatter days") await expectGermanScatterDates(page);
    await dark.focus();
    await page.keyboard.press("Space");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "winter");
    if (origin === "Scatter days") await expectGermanScatterDates(page);
    const guide = guideOf(page, origin);
    await expect(guide).toHaveAccessibleName(`${origin}: Hilfslinie`);
    await expect(guide).toHaveAttribute("aria-valuetext", "Keine Hilfslinie");
    await guide.focus();
    for (const [key, label] of [["End", "10.12.2026"], ["Home", "01.12.2026"]]) {
      await page.keyboard.press(key);
      await expect(guide).toHaveAttribute("aria-valuetext", label);
      // The label stays whole inside the plot at either end of the axis, on the chart and on its peer of the other engine.
      for (const title of ["Scatter days", "Vega days"]) {
        const text = guideOf(page, title).getByText(label, { exact: true });
        await expect(text).toBeVisible();
        await expectLabelWhole(page, title);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
    // The focused guide shows a ring.
    expect(await guide.evaluate(node => getComputedStyle(node).outlineStyle !== "none" && parseFloat(getComputedStyle(node).outlineWidth) >= 2)).toBe(true);
    expect(errors).toEqual([]);
  });
}

// The less plain charts of the guide-edges fixture (#425).
async function edgeGuides(page, config = "guide-edges", hash = "") {
  const errors = await open(page, config, hash);
  await shows(page, "Rows", "10");
  for (const title of ["Sevenths", "Dense points", "Small points", "Holes", "Bare tooltip"]) await expect(tile(page, title).getByRole("img")).toBeVisible();
  for (const [title, marks] of [["Seconds", 10], ["Clamped", 11], ["Months", 3]]) await expect(tile(page, title).locator("g.mark-symbol path")).toHaveCount(marks);
  await expect(tile(page, "Dense line").locator("g.mark-line path")).toHaveCount(1);
  return errors;
}
// The x of each drawn Vega point of a tile, in viewport pixels, from left to right.
const markXs = (page, title) => tile(page, title).locator("g.mark-symbol path").evaluateAll(nodes => nodes.map(node => (box => box.x + box.width / 2)(node.getBoundingClientRect())).sort((a, b) => a - b));
async function stepTo(page, title, keys, label) {
  const guide = guideOf(page, title);
  await guide.focus();
  for (const key of keys) await page.keyboard.press(key);
  await expect(guide).toHaveAttribute("aria-valuetext", label);
}

for (const [title, home, end] of [["Sevenths", "0,14285714285714285", "1"], ["Seconds", "10.12.2026, 12:34:05", "10.12.2026, 12:34:50,250"]]) {
  test(`a long German guide label of ${title} stays whole inside its plot at 320px and doubled text`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const errors = await edgeGuides(page, "guide-edges-de");
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    for (const [key, label] of [["Home", home], ["End", end]]) {
      await stepTo(page, title, [key], label);
      await expect(guideOf(page, title).getByText(label, { exact: true })).toBeVisible();
      await expectLabelWhole(page, title);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}

test("a guide names the second and the part of a second of an instant", async ({ page }) => {
  const errors = await edgeGuides(page);
  const xs = await markXs(page, "Seconds");
  // Instants five seconds apart are different coordinates: each has its own text, shown and announced.
  for (const [keys, label, mark] of [[["Home"], "12/10/2026, 12:34:05 PM", 0], [["ArrowRight"], "12/10/2026, 12:34:10 PM", 1], [["End"], "12/10/2026, 12:34:50.250 PM", 9]]) {
    await stepTo(page, "Seconds", keys, label);
    await expectGuide(page, "Seconds", xs[mark], label);
  }
  expect(errors).toEqual([]);
});

for (const width of [1440, 320]) {
  test(`keyboard steps on an axis with several points to a pixel stay inside the window at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const errors = await edgeGuides(page, "guide-edges", "#zoom=dense:2500..7500");
    // 10 001 whole numbers: the window 2500–7500 holds 2500 and 7500, and no number beside them, however close on screen.
    for (const title of ["Dense points", "Dense line"]) {
      await stepTo(page, title, ["Home"], "2,500");
      await stepTo(page, title, ["ArrowLeft"], "2,500");
      await stepTo(page, title, ["ArrowRight"], "2,501");
      await stepTo(page, title, ["End"], "7,500");
      await stepTo(page, title, ["ArrowRight"], "7,500");
      await expect(guideOf(page, title === "Dense points" ? "Dense line" : "Dense points")).toHaveAttribute("aria-valuetext", "7,500");
    }
    expect(zoomParam(page)).toBe("dense:2500..7500");
    expect(errors).toEqual([]);
  });
}

test("a peer whose scale is clamped shows no guide for a number outside what it shows", async ({ page }) => {
  const errors = await edgeGuides(page);
  const xs = await markXs(page, "Clamped"); // 0–10 on a scale that shows 3–7: the marks outside are drawn at its ends
  await stepTo(page, "Small points", ["End"], "10");
  await expectNoGuide(page, "Clamped");
  await expect(guideOf(page, "Clamped")).toHaveAttribute("aria-valuetext", "No guide");
  await stepTo(page, "Small points", ["ArrowLeft", "ArrowLeft", "ArrowLeft"], "7");
  await expectGuide(page, "Clamped", xs[10], "7");
  await stepTo(page, "Small points", ["ArrowLeft", "ArrowLeft"], "5");
  await expectGuide(page, "Clamped", (xs[0] + xs[10]) / 2, "5");
  // Its own keys step through what it shows.
  await stepTo(page, "Clamped", ["Home"], "3");
  await stepTo(page, "Clamped", ["End"], "7");
  expect(errors).toEqual([]);
});

// A strip of dots whose author gave it no height keeps its ten dots, its axis and its PNG: only its width is fitted (#473).
async function expectStrip(page, download) {
  const strip = tile(page, "Dot strip");
  const dots = strip.locator("g.mark-symbol path");
  await expect(dots).toHaveCount(10);
  for (let i = 0; i < 10; i++) await expect(dots.nth(i)).toBeVisible();
  await expect(strip.locator("g.role-axis-title text")).toBeVisible();
  await expect(strip.getByRole("combobox", { name: download }).locator('option[value="png"]')).toBeEnabled();
}

test("filled strip points contrast with their background without overriding author paint", async ({ page }) => {
  const requests = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, "strip-contrast");
  for (const [width, height] of [[1440, 900], [320, 700]]) {
    await page.setViewportSize({ width, height });
    if (width === 320) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    for (const scheme of ["light", "dark"]) {
      await page.getByRole("checkbox", { name: "Dark theme", exact: true }).setChecked(scheme === "dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme === "dark" ? "night" : "winter");
      for (const title of ["Dot strip", "Vertical strip", "Styled strip", "Embed-styled strip"]) {
        const chart = tile(page, title);
        const marks = chart.locator("g.mark-symbol.role-mark path");
        if (width === 320 && title === "Dot strip") {
          await expect(chart.getByText("Not enough width for this chart. Use Download to get its data.")).toBeVisible();
          continue;
        }
        await expect(marks).toHaveCount(10);
        await chart.scrollIntoViewIfNeeded();
        const shot = (await chart.screenshot({ scale: "css", animations: "disabled" })).toString("base64");
        const box = await chart.boundingBox();
        const points = [];
        for (let i = 0; i < 10; i++) {
          await expect(marks.nth(i)).toBeVisible();
          const point = await marks.nth(i).boundingBox();
          points.push({ x: Math.floor(point.x + point.width / 2 - box.x), y: Math.floor(point.y + point.height / 2 - box.y) });
        }
        const samples = await page.evaluate(async ({ shot, points, horizontal }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${shot}`;
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0);
          const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
          return points.map(({ x, y }) => ({ mark: pixel(x, y), background: pixel(x + (horizontal ? 0 : 9), y + (horizontal ? -9 : 0)) }));
        }, { shot, points, horizontal: title === "Dot strip" });
        const luminance = rgb => rgb.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const label = `${title} ${scheme} ${width}px samples=${JSON.stringify(samples)}`;
        if (title.endsWith("tyled strip")) {
          const errors = samples.flatMap(({ mark, background }) => mark.map((channel, i) => Math.abs(channel - (0.4 * [160, 32, 32][i] + 0.6 * background[i]))));
          expect.soft(Math.max(...errors), label).toBeLessThanOrEqual(2);
        } else {
          const ratios = samples.map(({ mark, background }) => {
            const [a, b] = [luminance(mark), luminance(background)];
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          });
          expect.soft(Math.min(...ratios), label).toBeGreaterThanOrEqual(3);
        }
      }
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  }
  expect.soft(requests).toEqual([]);
  expect.soft(errors).toEqual([]);
});

test("a scale of a fixed pixel range has no guide where its narrowed plot clips the number", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await edgeGuides(page);
  await expect(tile(page, "Fixed range").locator("g.mark-symbol path")).toHaveCount(10);
  await expectStrip(page, "Download Dot strip");
  // 1…10 on a scale of 0–10 over 400 pixels, in a plot that clips: wide, all ten are drawn inside it.
  await stepTo(page, "Fixed range", ["End"], "10");
  await expectGuide(page, "Fixed range", (await markXs(page, "Fixed range"))[9], "10");
  // Narrow, the plot is about 200 pixels wide: 5 (at 200) is the last number it draws, and 10 is still inside the scale's domain.
  await page.setViewportSize({ width: 390, height: 844 });
  const plot = () => tile(page, "Fixed range").locator("svg.marks").evaluate(node => node.getBoundingClientRect().width);
  await expect.poll(plot).toBeLessThan(360);
  expect(await plot()).toBeGreaterThan(200);
  await expectNoGuide(page, "Fixed range"); // the 10 the keys left is no longer drawn
  const five = (await markXs(page, "Fixed range"))[4];
  await stepTo(page, "Fixed range", ["End"], "5");
  await expectGuide(page, "Fixed range", five, "5");
  await stepTo(page, "Fixed range", ["ArrowRight"], "5");
  await stepTo(page, "Fixed range", ["Home"], "1");
  // A peer's 10 has no place in it either, and its 5 has.
  await stepTo(page, "Small points", ["End"], "10");
  await expectNoGuide(page, "Fixed range");
  await expect(guideOf(page, "Fixed range")).toHaveAttribute("aria-valuetext", "No guide");
  await stepTo(page, "Small points", ["Home", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"], "5");
  await expectGuide(page, "Fixed range", five, "5");
  expect(errors).toEqual([]);

  // At doubled German text the fixed-range plot collapses; explain the loss rather than presenting a partial plot.
  await page.setViewportSize({ width: 320, height: 700 });
  const germanErrors = await edgeGuides(page, "guide-edges-de");
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const chart = tile(page, "Fixed range");
  const notice = chart.getByText(/^(?=[\s\S]*(?:breit|platz|raum|schmal|eng))(?=[\s\S]*(?:nicht|kein|wenig|unzureich|knapp|schmal|eng|reicht))(?=[\s\S]*(?:herunter|download|laden))[\s\S]+$/i);
  await expect(notice).toBeVisible();
  expect(await notice.evaluate(node => {
    const r = node.getBoundingClientRect();
    const tile = node.closest('[role="group"]').getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left >= tile.left && r.right <= tile.right &&
      node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const download = chart.getByRole("combobox", { name: "Fixed range herunterladen" });
  await expect(download).toBeVisible();
  await expect(download).toBeEnabled();
  const saved = page.waitForEvent("download");
  await download.selectOption("csv");
  const csv = fs.readFileSync(await (await saved).path(), "utf8");
  expect(csv).toMatch(/1,1/);
  expect(csv).toMatch(/10,10/);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(notice).toBeHidden();
  await stepTo(page, "Fixed range", ["End"], "10");
  await expectGuide(page, "Fixed range", (await markXs(page, "Fixed range"))[9], "10");
  await expectStrip(page, "Dot strip herunterladen");
  expect(germanErrors).toEqual([]);
});

test("a line of numbers over names keeps its library's line under the pointer, and the page's for peers and keys", async ({ page }) => {
  const errors = await edgeGuides(page);
  await expect(tile(page, "Letters").getByRole("img")).toBeVisible();
  // A–J against 1…10: the linked axis is the numbers', the library's own line stands on the letter. Pointed at C, at the height of 8.
  const peer = (await chartPoint(page, "Small points", [8, 8])).x; // read first: reading a place scrolls its plot into view
  const [c, eight] = [await chartPoint(page, "Letters", ["C", 3]), await chartPoint(page, "Letters", ["H", 8])];
  await page.mouse.move(c.x - 10, eight.y + 2);
  await page.mouse.move(c.x, eight.y + 2, { steps: 3 });
  await expect(tile(page, "Letters").getByRole("img").getByText("C", { exact: true })).toBeVisible(); // the library's tooltip
  await expectGuide(page, "Small points", peer, "8");
  await expect(guideOf(page, "Letters")).toHaveAttribute("aria-valuetext", "8");
  await expectNoGuide(page, "Letters"); // no second line on the hovered plot
  // The keys put the page's line on it, across the plot at the number.
  await stepTo(page, "Letters", ["Home"], "1");
  await expect.poll(async () => (await guideShown(page, "Letters"))?.label).toBe("1");
  expect(Math.abs((await guideShown(page, "Letters")).y - (await chartPoint(page, "Letters", ["A", 1])).y)).toBeLessThanOrEqual(1);
  await expect(tile(page, "Letters").getByRole("img").getByText("C", { exact: true })).toBeHidden();
  // As a peer it shows the line too.
  await stepTo(page, "Small points", ["End"], "10");
  await expect.poll(async () => (await guideShown(page, "Letters"))?.label).toBe("10");
  // A tooltip that opens on a click draws nothing under a moving pointer: the hovered plot has the page's line, across it at 8.
  const clicked = tile(page, "Click letters").getByRole("img").getByText("C", { exact: true });
  const there = (await chartPoint(page, "Small points", [8, 8])).x;
  const [letter, height] = [await chartPoint(page, "Click letters", ["C", 3]), await chartPoint(page, "Click letters", ["H", 8])];
  const pageLine = async () => {
    await expect.poll(async () => (await guideShown(page, "Click letters"))?.label).toBe("8");
    const { y, width } = await guideOf(page, "Click letters").evaluate(node => (box => ({ y: box.y + box.height / 2, width: box.width }))(node.firstElementChild.getBoundingClientRect()));
    expect(Math.abs(y - height.y)).toBeLessThanOrEqual(1);
    expect(width).toBeGreaterThan(100); // drawn across the plot
  };
  await page.mouse.move(letter.x - 10, height.y + 2);
  await page.mouse.move(letter.x, height.y + 2, { steps: 3 });
  await pageLine();
  await expect(clicked).toBeHidden();
  await expectGuide(page, "Small points", there, "8");
  // The author's click opens the library's tooltip and line, and the press took the guide away. The pointer moves on: that one
  // line is left on the plot, the peer follows.
  await page.mouse.click(letter.x, height.y + 2);
  await expect(clicked).toBeVisible();
  await expectNoGuide(page, "Click letters");
  await page.mouse.move(letter.x + 3, height.y + 2, { steps: 3 });
  await expectGuide(page, "Small points", there, "8");
  await expect(clicked).toBeVisible();
  await expectNoGuide(page, "Click letters");
  // The pointer left and came back: the library's line went, the page's is there again.
  await page.mouse.move(letter.x, height.y + 2 - 2000);
  await expect(clicked).toBeHidden();
  await page.mouse.move(letter.x - 10, height.y + 2);
  await page.mouse.move(letter.x, height.y + 2, { steps: 3 });
  await pageLine();
  expect(errors).toEqual([]);
});

test("a guide's line is painted over the plot, also on a grid line", async ({ page }) => {
  const errors = await edgeGuides(page);
  // The axis 0–10 has a tick and a grid line at 4: the guide's line lies on it.
  await stepTo(page, "Small points", ["Home", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"], "4");
  await expectGuide(page, "Small points", (await chartPoint(page, "Small points", [4, 4])).x, "4");
  const strip = await guideOf(page, "Small points").evaluate(node => (box => ({ x: Math.round(box.x) - 1, y: Math.round(box.y + box.height / 2), width: 3, height: Math.floor(box.height / 3) }))(node.children[0].getBoundingClientRect()));
  const shot = () => page.screenshot({ clip: strip });
  const guided = await shot();
  await page.keyboard.press("Escape");
  await expectNoGuide(page, "Small points");
  expect(guided.equals(await shot()), "the plot looks the same with and without the guide").toBe(false);
  expect(errors).toEqual([]);
});

test("a guide skips a row that draws no point", async ({ page }) => {
  const errors = await edgeGuides(page);
  // x = 1…10 with no y at 4: the fourth point is 5.
  await stepTo(page, "Holes", ["Home", "ArrowRight", "ArrowRight"], "3");
  await stepTo(page, "Holes", ["ArrowRight"], "5");
  await stepTo(page, "Holes", ["ArrowLeft"], "3");
  // Pointed at just right of 4, the guide goes to a drawn point: 5 is the nearer one.
  const [four, five] = [await chartPoint(page, "Holes", [4, 4]), await chartPoint(page, "Holes", [5, 5])];
  await page.mouse.move(four.x + 2, four.y);
  await page.mouse.move((four.x + five.x) / 2 + 3, four.y, { steps: 3 });
  await expect(guideOf(page, "Holes")).toHaveAttribute("aria-valuetext", "5");
  await expect(guideOf(page, "Small points")).toHaveAttribute("aria-valuetext", "5");
  expect(errors).toEqual([]);
});

test("a guide follows the marks Vega draws from an aggregate and from a time unit", async ({ page }) => {
  const errors = await edgeGuides(page);
  // The means of the odd and of the even numbers of 1…10 are 5 and 6: two points, against the names of the two groups.
  await expect(tile(page, "Means").locator("g.mark-symbol path")).toHaveCount(2);
  let xs = await markXs(page, "Means");
  await stepTo(page, "Means", ["Home"], "5");
  await expectGuide(page, "Means", xs[0], "5");
  await stepTo(page, "Means", ["End"], "6");
  await expectGuide(page, "Means", xs[1], "6");
  await expect(guideOf(page, "Small points")).toHaveAttribute("aria-valuetext", "6");
  // 15 Sep, 15 Oct and 15 Nov drawn by month: the marks are at the first of each.
  xs = await markXs(page, "Months");
  for (const [key, label, mark] of [["Home", "09/01/2026", 0], ["ArrowRight", "10/01/2026", 1], ["End", "11/01/2026", 2]]) {
    await stepTo(page, "Months", [key], label);
    await expectGuide(page, "Months", xs[mark], label);
  }
  expect(errors).toEqual([]);
});

test("points on a number axis against names have the guide", async ({ page }) => {
  const errors = await edgeGuides(page);
  await expect(tile(page, "Departments").getByRole("img")).toBeVisible();
  // 5 is one of Research's numbers.
  const at = (await chartPoint(page, "Departments", [5, "Research"])).x;
  await stepTo(page, "Small points", ["Home", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"], "5");
  await expectGuide(page, "Departments", at, "5");
  await expectGuide(page, "Means", (await markXs(page, "Means"))[0], "5");
  await stepTo(page, "Departments", ["Home"], "1");
  await stepTo(page, "Departments", ["End"], "10");
  await expect(guideOf(page, "Small points")).toHaveAttribute("aria-valuetext", "10");
  expect(errors).toEqual([]);
});

test("the keyboard takes the guide over from the pointer, and a chart whose tooltip draws no line gets the page's", async ({ page }) => {
  const errors = await guides(page);
  // The mouse rests on 6 Dec of a line chart, whose library shows its own line and tooltip there.
  const guide = guideOf(page, "Line days");
  await guide.focus();
  await hoverDay(page, "Line days", 6);
  const tooltip = tile(page, "Line days").getByRole("img").getByText("2026-12-06", { exact: true });
  await expect(tooltip).toBeVisible();
  await expectNoGuide(page, "Line days");
  // End: one coordinate is left, the page's line on 10 Dec.
  const ten = (await dayPoint(page, "Line days", 10)).x;
  await page.keyboard.press("End");
  await expectGuide(page, "Line days", ten, "12/10/2026");
  await expect(tooltip).toBeHidden();
  // The same from another chart's stop: the mouse rests on 6 Dec of the line chart, and the keys of the Vega view take over.
  await hoverDay(page, "Line days", 6);
  await expect(tooltip).toBeVisible();
  await expectNoGuide(page, "Line days");
  await guideOf(page, "Vega days").focus();
  await hoverDay(page, "Line days", 6); // the focus scrolled the page: the mouse is on the day again
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("End");
  await expectGuide(page, "Line days", (await dayPoint(page, "Line days", 10)).x, "12/10/2026");
  await expect(tooltip).toBeHidden();
  // The mouse moves again: the line chart has its library's line and tooltip back, and no second line.
  await hoverDay(page, "Line days", 7);
  await expect(tile(page, "Line days").getByRole("img").getByText("2026-12-07", { exact: true })).toBeVisible();
  await expectNoGuide(page, "Line days");
  await expect(guideOf(page, "Vega days")).toHaveAttribute("aria-valuetext", "12/07/2026");
  expect(errors).toEqual([]);
  // A tooltip by axis that draws no line of its own: the hovered chart shows the page's line.
  const more = await edgeGuides(page);
  const [six, seven] = [await chartPoint(page, "Bare tooltip", [6, 6]), await chartPoint(page, "Bare tooltip", [7, 7])];
  await page.mouse.move(six.x - 10, (six.y + seven.y) / 2);
  await page.mouse.move(six.x + 3, (six.y + seven.y) / 2, { steps: 3 });
  await expectGuide(page, "Bare tooltip", six.x, "6");
  expect(more).toEqual([]);
});

test("a chart that failed has no guide stop", async ({ page }) => {
  // The query fails from the first paint on.
  await open(page, "guide-edges", "#p.growth=50");
  await shows(page, "Rows", "10");
  await expect(tile(page, "Small points").getByRole("img")).toBeVisible();
  for (const title of ["Failing points", "Failing view"]) {
    await expect(tile(page, title).getByRole("alert")).toBeVisible();
    await expect(guideOf(page, title)).toHaveCount(0);
  }
  // It is drawn, and fails after a change: the stop leaves with the failure and comes back with the next plot.
  await edgeGuides(page);
  for (const title of ["Failing points", "Failing view"]) await expect(guideOf(page, title)).toBeVisible();
  const growth = page.getByRole("spinbutton", { name: "Growth" });
  await growth.fill("50");
  await growth.press("Enter");
  for (const title of ["Failing points", "Failing view"]) {
    await expect(tile(page, title).getByRole("alert")).toBeVisible();
    await expect(guideOf(page, title)).toHaveCount(0);
  }
  await stepTo(page, "Small points", ["Home"], "0");
  await growth.fill("10");
  await growth.press("Enter");
  for (const title of ["Failing points", "Failing view"]) await expect(guideOf(page, title)).toBeVisible();
});
