// Spec 0008 §2, §4 and acceptance 1–4 (brush selection): pages built with the real CLI and opened over file://, brushed with
// real mouse drags. Expected figures are worked on paper in fixtures/hand/README.md ("Brush") and examples/weather/README.md
// ("Temperature band", "Brush"): February is 790.00 over 4 orders, 10–20 °C has 171 observations.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = `${root}skill/featherbi/scripts/featherbi.mjs`;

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
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync("node", [cli, "build", `${config}.yaml`, "--out", out], { cwd: tmp, stdio: "pipe" });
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
async function drag(page, title, from, to, { pad = 0, release = true } = {}) {
  const a = await chartPoint(page, title, from);
  const b = await chartPoint(page, title, to);
  await page.mouse.move(a.x - pad, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x + pad, b.y, { steps: 8 });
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
  await expect(clear(page, line)).toBeFocused();
  await page.keyboard.press("Enter");
  await shows(page, "Revenue", "$2,260.50");
  expect(hash(page)).toBe("");
  // The keyboard is not left on a button that has just been switched off.
  await expect(select(page, line)).toBeFocused();
  // A chart without `brush` has no brush buttons.
  await expect(tile(page, "Revenue").getByRole("button")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Acceptance 4. Nine sales days; the drag covers 2025-01-15, 2025-01-25 and 2025-02-05: 150 + 250 + 340 = 740.00.
test("category brush: a drag across three days selects exactly those three as the dimension's set", async ({ page }) => {
  const errors = await open(page, "hand");
  const area = "Revenue by sales day";
  await shows(page, "Revenue", "$2,260.50");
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
  await expect(chips(page)).toHaveText(["amount: 110 – 230×"]);
  expect(hash(page)).toBe("#amount=110..230&date=2025-01-10..2025-02-10");
  // The scatter keeps the orders outside the rectangle: 230.50 on 2025-03-25.
  await marked(page, scatter, [Date.parse("2025-03-25"), 230.5]).toBe(true);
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
