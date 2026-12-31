// Issue #392: example variants that show every design, theme and the presets the domain examples lacked. Each config is built with the
// real CLI over its example's deterministic data and opened over file://. Expected figures are worked on paper from the make.sql rules
// (see each example's README, "Coverage variants").
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
// A table tile's group name carries a suffix, so match its start.
const grid = (page, title) => page.getByRole("group", { name: new RegExp("^" + title.replace(/[()]/g, "\\$&")) });
// The data the page's own chart library holds for a chart tile.
const seriesData = chart => chart.getByRole("img").evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  return (await import(charts.url)).getInstanceByDom(node).getOption().series[0].data;
});
const painted = chart => chart.evaluate(node => [...node.querySelectorAll("canvas")].some(c => c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v)));

async function open(page, example, config, offline = false) {
  const dir = path.join(root, "examples", example);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-"));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-data-"));
  for (const f of ["make.sql", config]) fs.copyFileSync(path.join(dir, f), path.join(data, f));
  execFileSync("duckdb", ["-no-agent"], { cwd: data, input: fs.readFileSync(path.join(data, "make.sql"), "utf8"), stdio: "pipe" });
  const file = path.join(out, "page.html");
  execFileSync(cliCommand, cliArgs(["build", config, "--out", file, ...(offline ? ["--offline"] : [])]), { cwd: data, stdio: "pipe" });
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(file).href);
  return errors;
}
const chart = async (p, title) => { await expect(tile(p, title)).not.toHaveAttribute("aria-busy", "true"); await expect.poll(() => painted(tile(p, title))).toBe(true); };
// The design the page carries and the theme's light primary colour (themes/*.yaml) as the page's CSS token.
const PRIMARY = { corporate: "#1d4f91", "high-contrast": "#0037a6", minimal: "#111111" };
const design = p => p.evaluate(() => document.documentElement.dataset.design);
const primary = p => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim());

test("stock-ohlcv market-desk: Volume 240,000, Highest high 251, Lowest low 99, candles painted, summary table by ticker", async ({ page: p }) => {
  const errors = await open(p, "stock-ohlcv", "dashboard-market-desk.yaml");
  expect(await design(p)).toBe("market-desk");
  await expect(tile(p, "Volume").getByText("240,000", { exact: true })).toBeVisible();
  await expect(tile(p, "Highest high").getByText("251", { exact: true })).toBeVisible();
  await expect(tile(p, "Lowest low").getByText("99", { exact: true })).toBeVisible();
  await chart(p, "AAA daily candles");
  await expect(grid(p, "Ticker summary").getByText("120,000")).toHaveCount(2); // 20 cycles of 6 000 per ticker
  expect(errors).toEqual([]);
});

test("accounting report with corporate: Plan 204,000, Actual 210,800, Variance 6,800; sunburst has a 12-row table (Sales Payroll 12,400)", async ({ page: p }) => {
  const errors = await open(p, "accounting-plan-actual", "dashboard-report.yaml");
  expect(await design(p)).toBe("report");
  expect(await primary(p)).toBe(PRIMARY.corporate);
  for (const [t, v] of [["Plan", "204,000"], ["Actual", "210,800"], ["Variance", "6,800"]]) await expect(tile(p, t).getByText(v, { exact: true })).toBeVisible();
  await chart(p, "Actual by department and account");
  const table = grid(p, "Actual by department and account (table)");
  await expect(table.locator("table tbody tr")).toHaveCount(12);
  await expect(table.locator("table tbody tr", { hasText: "Sales Payroll" })).toContainText("12,400"); // 4 months x 1 200 + 8 x 950
  // reading order is config order
  const boxes = await Promise.all([tile(p, "Variance by account"), tile(p, "Actual by department and account"), grid(p, "Actual by department and account (table)")].map(t => t.boundingBox()));
  expect(boxes[0].y).toBeLessThan(boxes[1].y); // one column, config order
  expect(boxes[1].y).toBeLessThan(boxes[2].y);
  expect(errors).toEqual([]);
});

test("sales visible-grid: Orders 1,000, Revenue 65,000, stacked bar and treemap painted, treemap table has 20 rows (Books Web 1,000)", async ({ page: p }) => {
  const errors = await open(p, "sales-ecommerce", "dashboard-visible-grid.yaml");
  expect(await design(p)).toBe("visible-grid");
  await expect(tile(p, "Orders").getByText("1,000", { exact: true })).toBeVisible();
  await expect(tile(p, "Revenue").getByText("65,000", { exact: true })).toBeVisible();
  await chart(p, "Revenue by channel and category");
  await chart(p, "Revenue by category and channel");
  const table = grid(p, "Revenue by category and channel (table)");
  await expect(table.locator("table tbody tr")).toHaveCount(20);
  await expect(table.locator("table tbody tr", { hasText: "Books Web" })).toContainText("1,000"); // i mod 20 = 0: 50 orders of 20
  expect(errors).toEqual([]);
});

test("support explorer with high-contrast: Tickets 800, Open tickets 80, lookup table is the main surface", async ({ page: p }) => {
  const errors = await open(p, "support-tickets", "dashboard-explorer.yaml");
  expect(await design(p)).toBe("explorer");
  expect(await primary(p)).toBe(PRIMARY["high-contrast"]);
  await expect(tile(p, "Tickets").getByText("800", { exact: true })).toBeVisible();
  await expect(tile(p, "Open tickets").getByText("80", { exact: true })).toBeVisible();
  await expect(grid(p, "Ticket lookup").locator("table tbody tr").first()).toBeVisible();
  const holder = grid(p, "Ticket lookup").locator('[tabindex="0"]').filter({ has: p.locator("table") });
  await holder.focus();
  await expect(holder).toBeFocused();
  expect(await holder.evaluate(n => getComputedStyle(n).outlineStyle)).not.toBe("none");
  await chart(p, "Tickets by priority");
  expect(errors).toEqual([]);
});

test("weather timetable-board with minimal: area, calendar, 13.2 °C average, 210 mm", async ({ page: p }) => {
  const errors = await open(p, "weather", "dashboard-timetable-minimal.yaml", true);
  expect(await design(p)).toBe("timetable-board");
  expect(await primary(p)).toBe(PRIMARY.minimal);
  await p.setViewportSize({ width: 320, height: 700 });
  await p.addStyleTag({ content: "html { font-size: 32px !important; }" });
  await expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(tile(p, "Mean °C")).toContainText(/13\.2\s°C/); // 26/3 + 4.5 = 13.17
  await chart(p, "Average temperature by day (°C)");
  await p.getByRole("tab", { name: "Rainfall" }).click();
  await expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(tile(p, "Rainfall")).toContainText(/210\smm/); // 15 wet days x (4 + 2 + 8)
  await chart(p, "Precipitation by day (mm)");
  await p.setViewportSize({ width: 1440, height: 900 });
  await chart(p, "Precipitation by day (mm)");
  await expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  expect(errors).toEqual([]);
});

test("oee-downtime gauge: OEE 46 960 / 57 600 against the illustrative 85 % target reads 95.9", async ({ page: p }) => {
  const errors = await open(p, "oee-downtime", "dashboard.yaml");
  await chart(p, "OEE as % of an illustrative 85 % target");
  expect((await seriesData(tile(p, "OEE as % of an illustrative 85 % target")))[0].value).toBeCloseTo(95.9, 1);
  await expect(tile(p, "OEE %").getByText("81.53", { exact: true })).toBeVisible(); // unchanged
  // README journey: M3 makes 727 good parts of 960 per shift; a stop reason narrows the stops (10 Jam days x 90 min), never the shifts.
  await setFilter(p, "machine", "M3");
  await setFilter(p, "reason", "Jam");
  await expect(tile(p, "Downtime minutes").getByText("900", { exact: true })).toBeVisible();
  await expect(tile(p, "OEE %").getByText("75.73", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("end-of-line-test pie: 9,600 PASS and 400 FAIL", async ({ page: p }) => {
  const errors = await open(p, "end-of-line-test", "dashboard.yaml");
  await chart(p, "Pass and fail");
  const data = await seriesData(tile(p, "Pass and fail"));
  expect(Object.fromEntries(data.map(d => [d.name, d.value]))).toEqual({ FAIL: 400, PASS: 9600 });
  expect(errors).toEqual([]);
});

test("logistics sankey: 12 carrier-to-region links of 100 shipments, same rows in the table", async ({ page: p }) => {
  const errors = await open(p, "logistics", "dashboard.yaml");
  await chart(p, "Shipments allocated from carrier to region");
  const table = grid(p, "Shipments by carrier and region (table)");
  await expect(table.locator("table tbody tr")).toHaveCount(12); // 3 carriers x 4 regions: i mod 12 is unique, 1 200 / 12
  await expect(table.locator("table tbody tr", { hasText: "Alpha" }).first()).toContainText("100");
  expect(errors).toEqual([]);
});
