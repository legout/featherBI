// Spec 0005 §2 and acceptance 4: `locale` and the richer `format` on KPIs, a chart tooltip, the pivot, table cells and dates.
// Expected strings are hand-derived from the spec and fixtures/hand/README.md; \u00a0 is the non-breaking space Intl writes.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const revenue = "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}";

// A config generated in the test, built next to a copy of the hand fixture's sales rows; `check` runs on the opened page and gets the built HTML.
async function generated(page, config, check, offline = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "locale-"));
  try {
    fs.copyFileSync(root + "fixtures/hand/sales.parquet", path.join(tmp, "sales.parquet"));
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({ title: "Locale", name: "generated", sources: { sales: { read: "read_parquet('sales.parquet')" } }, date: { col: "order_date", default: "all" }, ...config }));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", ...(offline ? ["--offline"] : [])]), { cwd: tmp, stdio: "pipe" });
    const html = fs.readFileSync(path.join(tmp, "dist/generated.html"), "utf8");
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(tmp, "dist/generated.html")).href);
    await check(html);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}`) }); // a table title also carries its row count
// The exact characters, non-breaking spaces included (toHaveText would normalize them).
const exactly = (locator, text) => expect.poll(() => locator.textContent()).toBe(text);
const kpi = (page, title, text) => exactly(tile(page, title).locator(".stat-value"), text);
// Drawn on canvas, so read from the chart itself: the tooltip the library shows for the first item, and an axis's label format.
const chartOf = (page, title, read) =>
  tile(page, title).getByRole("img").evaluate(async (node, read) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const instance = (await import(charts.url)).getInstanceByDom(node);
    if (read === "tip") return instance.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: 0 });
    const { formatter } = instance.getOption().yAxis[read].axisLabel;
    return typeof formatter === "function" ? formatter(100) : formatter;
  }, read);
const drawn = (page, title) => expect(tile(page, title)).not.toHaveAttribute("aria-busy", "true");
// Labels actually painted on the x axis, rather than every candidate the axis model retains.
const paintedXAxis = (page, title) => tile(page, title).getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const candidates = new Set(chart.getModel().getComponent("xAxis").axis.getViewLabels().map(label => label.formattedLabel));
  const grid = chart.getModel().getComponent("grid").coordinateSystem.getRect();
  return chart.getZr().storage.getDisplayList().filter(text => !text.invisible && candidates.has(text.style?.text)).map(text => {
    const rect = text.getBoundingRect().clone();
    rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
    return { text: text.style.text, x: rect.x, right: rect.x + rect.width, y: rect.y, bottom: rect.y + rect.height };
  }).filter(label => label.y >= grid.y + grid.height && label.y < node.clientHeight - (chart.getModel().getComponent("dataZoom") ? 36 : 0)).sort((a, b) => a.x - b.x); // above a slider, where there is one
});
// The top of a painted text such as a legend's series name, in the canvas's CSS pixels.
const paintedTop = (page, title, text) => tile(page, title).getByRole("img").evaluate(async (node, text) => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const painted = (await import(charts.url)).getInstanceByDom(node).getZr().storage.getDisplayList().find(item => !item.invisible && item.style?.text === text);
  const rect = painted.getBoundingRect().clone();
  rect.applyTransform(painted.transform ?? [1, 0, 0, 1, 0, 0]);
  return rect.y;
}, text);
// The plot's painted width and the painted centres of the first and last marks: an axis must still run left to right.
const paintedPlot = (page, title) => tile(page, title).getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const chart = (await import(charts.url)).getInstanceByDom(node);
  const data = chart.getModel().getSeriesByIndex(0).getData();
  const centre = index => {
    const mark = data.getItemGraphicEl(index);
    const rect = mark.getBoundingRect().clone();
    rect.applyTransform(mark.getComputedTransform() ?? [1, 0, 0, 1, 0, 0]);
    return rect.x + rect.width / 2;
  };
  return { width: chart.getModel().getComponent("grid").coordinateSystem.getRect().width, first: centre(0), last: centre(data.count() - 1) };
});
async function expectPaintedXAxis(page, title, pattern, minimum = 1, edges = false, above = null, reversed = false) {
  // Let the real chart finish its resize before reading its painted text and glyph bounds.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(async () => (await paintedXAxis(page, title)).length).toBeGreaterThanOrEqual(minimum);
  const labels = await paintedXAxis(page, title);
  expect({ distinct: new Set(labels.map(label => label.text)).size === labels.length, formatted: labels.every(label => pattern.test(label.text)) }, labels.map(label => label.text).join(" | ")).toEqual({ distinct: true, formatted: true });
  if (edges) {
    const { width, height } = await tile(page, title).getByRole("img").evaluate(node => ({ width: node.clientWidth, height: node.clientHeight }));
    const floor = above === null ? height : await paintedTop(page, title, above);
    const plot = await paintedPlot(page, title);
    expect(plot.width, "plot width").toBeGreaterThan(0);
    expect(reversed ? plot.last : plot.first, `the first mark paints ${reversed ? "right" : "left"} of the last`).toBeLessThan(reversed ? plot.first : plot.last);
    for (const [index, label] of labels.entries()) {
      expect(label.x, `${label.text} left edge`).toBeGreaterThanOrEqual(0);
      expect(label.right, `${label.text} right edge`).toBeLessThanOrEqual(width);
      expect(label.bottom, `${label.text} bottom edge${above === null ? "" : `, above ${above}`}`).toBeLessThanOrEqual(floor);
      if (index) expect(label.x, `${label.text} separation`).toBeGreaterThanOrEqual(labels[index - 1].right);
    }
  }
}
const BINS = "SELECT floor(revenue / 50) * 50 AS lo, floor(revenue / 50) * 50 + 50 AS hi, COUNT(*) AS count FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1";
const PARETO = "SELECT region || ' ' || channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1";
const firstRow = table => table.locator("table tbody tr").nth(0).getByRole("cell");

test("locale de-DE: currency, decimals with a unit, percent, pivot cells, a chart tooltip, table numbers and dates", async ({ page }) => {
  const euro = { style: "currency", currency: "EUR" };
  const tiles = [
    { type: "kpi", title: "Revenue", format: euro, sql: revenue },
    { type: "kpi", title: "Tonnes", format: { decimals: 1, unit: "t" }, sql: "SELECT 1234.5 AS value" },
    { type: "kpi", title: "Share", format: "percent", sql: "SELECT 0.25 AS value" },
    { type: "kpi", title: "Growth", sql: "SELECT 1.25 AS value", compare: "SELECT 1 AS value" },
    { type: "echarts", preset: "bar", title: "By region", format: euro, sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
    { type: "pivot", title: "Region × channel", format: euro, sql: "SELECT region AS r, channel AS c, SUM(revenue) AS v FROM sales WHERE {{filters:sales}} GROUP BY 1, 2 ORDER BY 1, 2" },
    { type: "table", title: "Rows", source: "sales", columns: ["order_date", "region", "revenue"] },
    { type: "echarts", preset: "histogram", title: "Order values", format: { decimals: 3 }, sql: BINS },
    { type: "echarts", preset: "pareto", title: "Pareto", sql: PARETO },
    { type: "echarts", preset: "pareto", title: "Own-axis Pareto", option: { yAxis: [{}, { axisLabel: { formatter: "{value} pct" } }] }, sql: PARETO },
    { type: "echarts", preset: "scatter", title: "Epoch days", size: "wide", option: { xAxis: { axisLabel: { formatter: "{value} ms" } } }, sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, i AS y FROM range(0, 10) t(i)" },
    { type: "echarts", preset: "scatter", title: "Epoch totals", size: "wide", option: { xAxis: { axisLabel: { formatter: "{value} ms" } } }, sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, 10000000 + 100000 * i AS y FROM range(0, 10) t(i)" },
    // An author's own clearance for a bottom legend, without the slider; and ordinary days beside the same eight-digit totals.
    { type: "echarts", preset: "scatter", title: "Epoch legend", size: "wide", zoom: false, option: { xAxis: { axisLabel: { formatter: "{value} ms" } }, grid: { bottom: 28 }, legend: { bottom: 0 }, series: [{ name: "Tageswerte" }] }, sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, i AS y FROM range(0, 10) t(i)" },
    { type: "echarts", preset: "scatter", title: "German totals", size: "wide", sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, 10000000 + 100000 * i AS y FROM range(0, 10) t(i)" },
    // The same totals with an author's larger labels on both axes: the y labels count toward the date margin, not on top of it.
    { type: "echarts", preset: "scatter", title: "Large totals", size: "wide", option: { xAxis: { axisLabel: { fontSize: 18 } }, yAxis: { axisLabel: { fontSize: 18 } } }, sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, 10000000 + 100000 * i AS y FROM range(0, 10) t(i)" },
    // Sevenths beside the same totals and larger labels: the margin for the last number is a drawn tick's, not a long unrounded x's (#484).
    { type: "echarts", preset: "scatter", title: "Large sevenths", size: "wide", option: { xAxis: { axisLabel: { fontSize: 18 } }, yAxis: { axisLabel: { fontSize: 18 } } }, sql: "SELECT i / 7 AS x, 10000000 + 100000 * i AS y FROM range(1, 11) t(i)" },
    // An axis the author ends at the largest x paints that x itself: all of it, inside the chart, and a long unrounded one never cut off (#484).
    ...[["Ended sevenths", "round(i / 7, 3)"], ["Ended unrounded", "i / 7"]].map(([title, x]) => ({ type: "echarts", preset: "scatter", title, size: "wide", option: { xAxis: { max: "dataMax", axisLabel: { fontSize: 18 } }, yAxis: { axisLabel: { fontSize: 18 } } }, sql: `SELECT ${x} AS x, 10000000 + 100000 * i AS y FROM range(1, 11) t(i)` })),
    // The author's reversed axis puts that x on the left, marks right to left: it is painted whole there or left out, as without `max` (#484).
    ...[["Reversed unrounded", { showMaxLabel: true }], ["Reversed automatic", {}]].map(([title, label]) => ({ type: "echarts", preset: "scatter", title, size: "wide", option: { xAxis: { max: "dataMax", inverse: true, axisLabel: { fontSize: 18, ...label } }, yAxis: { axisLabel: { fontSize: 18 } } }, sql: "SELECT i / 7 AS x, 10000000 + 100000 * i AS y FROM range(1, 11) t(i)" })),
    { type: "echarts", preset: "scatter", title: "Authored time", size: "wide", option: { xAxis: { type: "time", axisLabel: { formatter: "{dd}.{MM}." } } }, sql: "SELECT DATE '2026-12-01' + CAST(i AS INTEGER) AS x, i AS y FROM range(0, 10) t(i)" },
    { type: "table", title: "Days", sql: "SELECT order_date, SUM(revenue) AS revenue, COUNT(*) * 1000 AS n, AVG(revenue)::DOUBLE / 3 AS third FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
  ];
  await generated(page, { locale: "de-DE", tiles }, async () => {
    await kpi(page, "Revenue", "2.260,50\u00a0€"); // README: the hand total
    await kpi(page, "Tonnes", "1.234,5\u00a0t");
    await kpi(page, "Share", "25\u00a0%");
    await exactly(tile(page, "Growth").locator(".stat-desc"), "+25\u00a0%"); // Δ %: (1.25 − 1) / 1
    await exactly(tile(page, "Region × channel").getByRole("row", { name: /^EU/ }).getByRole("cell").first(), "360,00\u00a0€"); // README: EU Online
    await expect(firstRow(tile(page, "Rows"))).toHaveText(["05.01.2025", "EU", "100,00"]); // README row 1, DECIMAL(10,2)
    // 2025-01-05: 100 + 200 = 300.00 in two rows; a BIGINT gets the locale's grouping, a DOUBLE at most 2 digits (150 / 3 = 50).
    await expect(firstRow(tile(page, "Days"))).toHaveText(["05.01.2025", "300,00", "2.000", "50"]);
    // The tooltip of the first bar (EU, README total 850.00), shown by the chart library itself.
    const chart = tile(page, "By region");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    const axisLabel = await chart.getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      instance.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: 0 });
      return instance.getOption().yAxis[0].axisLabel.formatter(1500); // the value axis writes its ticks with this
    });
    expect(axisLabel).toBe("1.500");
    // README: the first bin is 100..150 with 3 orders; the edges take the tile's `format`, the count is a count.
    await drawn(page, "Order values");
    await chartOf(page, "Order values", "tip");
    await expect.poll(() => tile(page, "Order values").textContent()).toContain("100,000 – 150,000: 3");
    // The Pareto preset's own percentage axis (0–100) follows the locale; an author's axis label format stays as written.
    await drawn(page, "Own-axis Pareto");
    expect(await chartOf(page, "Pareto", 1)).toBe("100\u00a0%");
    expect(await chartOf(page, "Own-axis Pareto", 1)).toBe("{value} pct");
    await expect.poll(() => chart.textContent()).toContain("850,00\u00a0€");
    // An inferred time axis still expands an author's value template, whole and left to right beside eight-digit totals too and clear of an
    // author's bottom legend; ordinary days stay whole beside such totals; an explicit time format stays as authored.
    await page.setViewportSize({ width: 1440, height: 900 });
    await drawn(page, "Epoch days");
    await drawn(page, "Epoch totals");
    await drawn(page, "Authored time");
    await drawn(page, "Epoch legend");
    await drawn(page, "German totals");
    await drawn(page, "Large totals");
    await expectPaintedXAxis(page, "Epoch days", /^\d{1,3}(,\d{3})+ ms$/, 2, true);
    await expectPaintedXAxis(page, "Epoch totals", /^\d{1,3}(,\d{3})+ ms$/, 2, true);
    await expectPaintedXAxis(page, "Epoch legend", /^\d{1,3}(,\d{3})+ ms$/, 2, true, "Tageswerte");
    await expectPaintedXAxis(page, "German totals", /^\d\d\.12\.2026$/, 2, true);
    await expectPaintedXAxis(page, "Large totals", /^\d\d\.12\.2026$/, 2, true);
    await expectPaintedXAxis(page, "Authored time", /^\d\d\.\d\d\.$/, 2);
    const endsAt = async (title, text) => {
      await expectPaintedXAxis(page, title, /^\d(,\d+)?$/, 2, true);
      expect((await paintedXAxis(page, title)).at(-1).text, `${title}: last painted label`).toBe(text);
    };
    const reversed = title => expectPaintedXAxis(page, title, /^\d(,\d+)?$/, 1, true, null, true);
    await endsAt("Ended sevenths", "1,429"); // round(10 / 7, 3)
    await expectPaintedXAxis(page, "Ended unrounded", /^\d(,\d+)?$/, 2, true); // 10 / 7 is eighteen characters: painted whole or left out
    await page.setViewportSize({ width: 320, height: 700 });
    await expectPaintedXAxis(page, "Epoch days", /^\d{1,3}(,\d{3})+ ms$/, 1, true);
    await expectPaintedXAxis(page, "Epoch totals", /^\d{1,3}(,\d{3})+ ms$/, 1, true);
    await expectPaintedXAxis(page, "Epoch legend", /^\d{1,3}(,\d{3})+ ms$/, 1, true, "Tageswerte");
    await expectPaintedXAxis(page, "German totals", /^\d\d\.12\.2026$/, 1, true);
    await expectPaintedXAxis(page, "Large totals", /^\d\d\.12\.2026$/, 1, true);
    await expectPaintedXAxis(page, "Authored time", /^\d\d\.\d\d\.$/);
    await reversed("Reversed unrounded");
    await reversed("Reversed automatic");
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    await expectPaintedXAxis(page, "Epoch days", /^\d{1,3}(,\d{3})+ ms$/, 1, true);
    await expectPaintedXAxis(page, "Epoch totals", /^\d{1,3}(,\d{3})+ ms$/, 1, true);
    await expectPaintedXAxis(page, "Epoch legend", /^\d{1,3}(,\d{3})+ ms$/, 1, true, "Tageswerte");
    await expectPaintedXAxis(page, "German totals", /^\d\d\.12\.2026$/, 1, true);
    await expectPaintedXAxis(page, "Large totals", /^\d\d\.12\.2026$/, 1, true);
    await expectPaintedXAxis(page, "Large sevenths", /^\d(,\d+)?$/, 1, true);
    await expectPaintedXAxis(page, "Ended sevenths", /^\d(,\d+)?$/, 1, true);
    await reversed("Reversed unrounded");
    await reversed("Reversed automatic");
    await expectPaintedXAxis(page, "Authored time", /^\d\d\.\d\d\.$/);
    await page.setViewportSize({ width: 1440, height: 900 }); // doubled text on the desktop
    await endsAt("Ended sevenths", "1,429");
    await reversed("Reversed unrounded");
    expect((await paintedXAxis(page, "Reversed unrounded"))[0].text, "Reversed unrounded: leftmost painted label").toBe("1,4285714285714286"); // 10 / 7, asked for by `showMaxLabel`
  }, true);
});

test("locale en-US: the table date column takes the numeric short form; numbers stay as without a locale", async ({ page }) => {
  const tiles = [
    { type: "kpi", title: "Revenue", format: "currency", sql: revenue },
    { type: "table", title: "Rows", source: "sales", columns: ["order_date", "revenue"] },
  ];
  await generated(page, { locale: "en-US", tiles }, async () => {
    await kpi(page, "Revenue", "$2,260.50");
    await expect(firstRow(tile(page, "Rows"))).toHaveText(["01/05/2025", "100.00"]);
  });
});

test("without a locale a `format` object still applies: currency other than dollars, fixed decimals, a unit", async ({ page }) => {
  const tiles = [
    { type: "kpi", title: "Revenue", format: { style: "currency", currency: "EUR" }, sql: revenue },
    { type: "kpi", title: "Intensity", format: { decimals: 2, unit: "m³/t" }, sql: "SELECT 88.656 AS value" },
    { type: "echarts", preset: "histogram", title: "Order values", sql: BINS },
    { type: "echarts", preset: "pareto", title: "Pareto", sql: PARETO },
    // A text column whose name every object inherits is not a number column.
    { type: "table", title: "Regions", sql: 'SELECT region AS "constructor", SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1' },
  ];
  await generated(page, { tiles }, async () => {
    await kpi(page, "Revenue", "€2,260.50");
    await kpi(page, "Intensity", "88.66\u00a0m³/t"); // the spec's own example
    await expect(firstRow(tile(page, "Regions")).nth(1)).toHaveText("850.00"); // README: the EU total; the row renders
    // Without `format` and `locale` the histogram tooltip and the Pareto percentage axis are as before.
    await drawn(page, "Pareto");
    await chartOf(page, "Order values", "tip");
    await expect.poll(() => tile(page, "Order values").textContent()).toContain("100 – 150: 3");
    expect(await chartOf(page, "Pareto", 1)).toBe("{value} %");
  });
});

// Spec 0005 §3, §4 and acceptance 5, 6. The dates are the first and last order date of the hand fixture (README).
const hand = { sales: { read: `read_parquet('${root}fixtures/hand/sales.parquet')` } }; // the source SQL names the fixture's path
// Spec 0016 §1: the data status as label-value pairs; `header: {status: line}` keeps the single line of spec 0005 §4.
const pairs = page => page.locator("header dl > div");
const statusOf = page => pairs(page).evaluateAll(nodes => nodes.map(n => `${n.querySelector("dt").textContent} ${n.querySelector("dd").textContent}`).join(" · "));
const headerLine = page => ({ textContent: () => statusOf(page) });

test("header line without a locale: data status, period and source label in en-US; a KPI note under the value; no source path in the page", async ({ page }) => {
  const tiles = [
    { type: "kpi", title: "Revenue", format: "currency", note: "Sum of revenue, net", sql: revenue },
    { type: "kpi", title: "Plain", format: "currency", sql: revenue },
  ];
  await generated(page, { sources: hand, source_label: "Sales export", tiles }, async html => {
    await exactly(headerLine(page), "Data as of 03/25/2025 · Period 01/05/2025 – 03/25/2025 · Source Sales export");
    await expect(page.locator("header p")).toHaveCount(0); // no subtitle, no line: the status is a list of pairs
    await expect(pairs(page)).toHaveCount(3);
    expect(html).not.toContain("fixtures/hand");
    expect(html).not.toContain("sales.parquet");
    await kpi(page, "Revenue", "$2,260.50");
    const note = tile(page, "Revenue").getByText("Sum of revenue, net", { exact: true });
    await expect(note).toBeVisible();
    const below = async locator => (await locator.boundingBox()).y;
    expect(await below(note)).toBeGreaterThan(await below(tile(page, "Revenue").locator(".stat-value")));
    // Without `note`: the title and the value, nothing else.
    await kpi(page, "Plain", "$2,260.50");
    await exactly(tile(page, "Plain"), "Plain$2,260.50");
  });
});

test("header line with locale de-DE: the dates in the locale; the subtitle before the line", async ({ page }) => {
  const tiles = [{ type: "kpi", title: "Revenue", sql: revenue }];
  await generated(page, { locale: "de-DE", subtitle: "Weekly sales review", source_label: "Sales export", tiles }, async () => {
    await exactly(headerLine(page), "Stand 25.03.2025 · Zeitraum 05.01.2025 – 25.03.2025 · Quelle Sales export"); // spec 0018 §5: German words too
    await expect(page.locator("header p")).toHaveText(["Weekly sales review"]);
    expect((await page.locator("header p").boundingBox()).y).toBeLessThan((await pairs(page).first().boundingBox()).y); // the subtitle before the status
  });
});

// Spec 0016 §1 and acceptance 1: three header tiers. The title is 24px (text-2xl) by default, the subtitle its own line,
// the status three pairs without a middle dot, the header at least 96px high; at 320px and at doubled text no pair splits
// a label from its value and the page does not scroll sideways. `header: {title: medium, status: line}` is the old header.
test("header tiers: a larger title, the subtitle, the data status as pairs; the old header on request", async ({ page }) => {
  const tiles = [{ type: "kpi", title: "Revenue", sql: revenue }];
  await generated(page, { subtitle: "Weekly sales review", source_label: "Sales export", tiles }, async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(pairs(page)).toHaveCount(3);
    expect(await page.locator("header h1").evaluate(n => parseFloat(getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(24);
    expect((await page.locator("header").boundingBox()).height).toBeGreaterThanOrEqual(96);
    expect(await page.locator("header").textContent()).not.toContain("·");
    // Floor (WCAG 1.4.3): each status label and value at 4.5:1 or more on the header, as the browser paints it (light).
    const ratios = await pairs(page).locator("dt, dd").evaluateAll(nodes => {
      const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const rgba = css => { pixel.clearRect(0, 0, 1, 1); pixel.fillStyle = css; pixel.fillRect(0, 0, 1, 1); return [...pixel.getImageData(0, 0, 1, 1).data]; };
      const lum = ([r, g, b]) => [r, g, b].map(c => c / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = rgba(getComputedStyle(document.querySelector("header")).backgroundColor);
      return nodes.map(n => {
        const [r, g, b, a] = rgba(getComputedStyle(n).color);
        const fg = [r, g, b].map((c, i) => c * (a / 255) + bg[i] * (1 - a / 255));
        const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      });
    });
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    const together = () => pairs(page).evaluateAll(nodes => nodes.every(n => Math.abs(n.querySelector("dt").getBoundingClientRect().top - n.querySelector("dd").getBoundingClientRect().top) < n.querySelector("dd").getBoundingClientRect().height));
    for (const [width, size] of [[320, null], [1280, "32px"]]) {
      await page.setViewportSize({ width, height: 800 });
      if (size) await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await together(), `${width}px`).toBe(true);
    }
  });
  await generated(page, { subtitle: "Weekly sales review", source_label: "Sales export", header: { title: "medium", status: "line" }, tiles }, async () => {
    await exactly(page.locator("header p").last(), "Data as of 03/25/2025 · Period 01/05/2025 – 03/25/2025 · Source Sales export");
    await expect(pairs(page)).toHaveCount(0);
    expect(await page.locator("header h1").evaluate(n => getComputedStyle(n).fontSize)).toBe("18px");
  });
  // market-desk shows the status in its context rail: `status: none` removes it there too.
  await generated(page, { design: "market-desk", source_label: "Sales export", header: { status: "none" }, tiles }, async () => {
    await expect(page.getByRole("complementary", { name: "Context" }).getByText("Active filters")).toBeVisible();
    await expect(page.getByText(/Data as of/)).toHaveCount(0);
  });
});

// An open-ended contract: DuckDB's DATE 'infinity' as the last date. The header line takes the last real date, and the
// tiles and filters mount (the hand fixture's rows plus one open-ended row of 0 revenue).
test("header line over a date column with DATE 'infinity': the last real date; the tiles still mount", async ({ page }) => {
  const sources = { sales: { read: `(SELECT order_date AS valid_to, revenue FROM read_parquet('sales.parquet') UNION ALL SELECT DATE 'infinity', 0)` } };
  const tiles = [{ type: "kpi", title: "Revenue", format: "currency", sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }];
  await generated(page, { sources, date: { col: "valid_to", default: { from: "2025-01-01", to: "2025-03-31" } }, tiles }, async () => {
    await exactly(headerLine(page), "Data as of 03/25/2025 · Period 01/05/2025 – 03/25/2025");
    await kpi(page, "Revenue", "$2,260.50");
    await expect(page.getByLabel("From")).toHaveValue("2025-01-01");
  });
});
