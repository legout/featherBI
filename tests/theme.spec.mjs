// Theme journeys (spec 0003 acceptance 3 and 4): a theme file with both schemes, palette, font and logo in an --offline
// build with the network blocked, and a light-only theme under a dark system setting.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));


const DASHBOARD = `title: Themed
theme: ./theme.yaml
sources:
  sales:
    read: "read_parquet('sales.parquet')"
tiles:
  - { type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales" }
  - { type: echarts, preset: bar, title: Revenue by region, sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1 ORDER BY 1" }
`;
const THEME = `name: Acme
light: { primary: "#0b5fff", primary-content: "#ffffff", secondary: "#7a00cc", base-100: "#ffffff", base-content: "#1a1a1a" }
dark: { primary: "#6ea0ff", primary-content: "#111418", base-100: "#111418", base-content: "#e8eaed" }
palette: ["#0b5fff", "#ff7a00", "#00a37a"]
radius: 0.25rem
font: { family: "Test Sans, sans-serif", file: ./TestSans.woff2 }
logo: ./logo.svg
`;
// A one-glyph font ("A", family "Test Sans") made for this test with fontTools; 296 bytes.
const FONT = "d09GMgABAAAAAAEoAAoAAAAAApQAAADiAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAANAo4QAE2AiQDBgsGAAQgBWYHJhvfAQCOxDgm8UpcUOLh+/3aufc9VKZrJpI8VLEkIo0StpOqRlKD6bv5F87f0+MWQYAt1zDxpEAo8Lx51wOe8LrDGWMdEanj6uhFJXejpUtlCsBKiTVrZQqS/wI4JRMFk93ApGoKVRVYaxrsND8CQIKKRC/6ARWEqHWga4h58tH6oDEIBG/ve2V/ZLHTW8o//M3vxJkTop0fKBIEZapB7jpxEm0BAIjpRQKpCpAAAKgWBAh9CJB69Cmi9gnjRvtIw2ZuVL5xePf8PuoHbDr17MWUDYfuPFt36tyrG4eepKI7Ngc=";
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 24"><rect width="48" height="24" fill="#0b5fff"/></svg>';

// Builds DASHBOARD with `theme` in a new folder -> the page's file URL.
function build(dir, theme, args = []) {
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), DASHBOARD);
  fs.writeFileSync(path.join(dir, "theme.yaml"), theme);
  fs.writeFileSync(path.join(dir, "TestSans.woff2"), Buffer.from(FONT, "base64"));
  fs.writeFileSync(path.join(dir, "logo.svg"), LOGO);
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "page.html"), ...args]), { cwd: dir, stdio: "pipe" });
  return pathToFileURL(path.join(dir, "page.html")).href;
}
const token = (page, name) => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);

test("--offline with a theme file: colours in light and dark, palette, logo and font, with every non-file: request blocked", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-file-"));
  try {
    const url = build(dir, THEME, ["--offline"]);
    const network = [];
    const errors = [];
    await page.route(
      target => !target.href.startsWith("file:"),
      route => {
        network.push(route.request().url());
        return route.abort();
      },
    );
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(url);
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50", { exact: true })).toBeVisible();

    // The logo is drawn, left of the title.
    const logo = page.locator("header img");
    await expect(logo).toBeVisible();
    expect(await logo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    expect((await logo.boundingBox()).x).toBeLessThan((await page.getByRole("heading", { name: "Themed" }).boundingBox()).x);

    // Body text is set in the theme's family, and its embedded file is the font that loaded.
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain("Test Sans");
    await expect.poll(() => page.evaluate(() => document.fonts.load('16px "Test Sans"', "A").then(faces => faces.length))).toBe(1);

    // The first chart series (the EU bar, 850) is palette[0] = #0b5fff = rgb(11, 95, 255), in both schemes.
    const bar = () =>
      page
        .getByRole("group", { name: "Revenue by region", exact: true })
        .getByRole("img")
        .evaluate(async node => {
          const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
          const echarts = await import(charts.url);
          const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, ["EU", 400]);
          const canvas = node.querySelector("canvas");
          const scale = canvas.width / canvas.clientWidth;
          return [...canvas.getContext("2d", { willReadFrequently: true }).getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data].join();
        });
    await expect.poll(bar).toBe("11,95,255,255");

    expect(await token(page, "--color-primary")).toBe("#0b5fff");
    expect(await token(page, "--color-secondary")).toBe("#7a00cc");
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    expect(await token(page, "--color-primary")).toBe("#6ea0ff");
    expect(await token(page, "--color-base-100")).toBe("#111418");
    // `secondary` is set for light only: dark falls back to the default theme's dark value (DaisyUI night), not to light's.
    expect(await token(page, "--color-secondary")).toBe("oklch(68.011% .158 276.934)");
    await expect.poll(bar).toBe("11,95,255,255");

    expect(network).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The example the repository ships (examples/acme-theme): its own theme file, logo and font file, as they are.
test("--offline with the shipped Acme example: its font file and logo are embedded, with every non-file: request blocked", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-acme-"));
  try {
    execFileSync(cliCommand, cliArgs(["build", "examples/acme-theme/dashboard.yaml", "--offline", "--out", path.join(dir, "acme.html")]), { cwd: root, stdio: "pipe" });
    const network = [];
    const errors = [];
    await page.route(
      target => !target.href.startsWith("file:"),
      route => {
        network.push(route.request().url());
        return route.abort();
      },
    );
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(dir, "acme.html")).href);
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50", { exact: true })).toBeVisible();

    // Body text is set in the theme's family. document.fonts.load() resolves with the @font-face faces it loaded, never
    // with a font installed on the machine: one face means the embedded file is the font.
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^"?Inter"?,/);
    await expect.poll(() => page.evaluate(() => document.fonts.load('16px "Inter"', "Acme sales").then(faces => faces.map(face => face.status)))).toEqual(["loaded"]);
    const logo = page.locator("header img");
    await expect(logo).toBeVisible();
    expect(await logo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);

    expect(network).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0003 r4: with a palette per scheme, the first chart series takes that scheme's palette[0] and follows the toggle.
// light #0b5fff = rgb(11, 95, 255); dark #ffaa00 = rgb(255, 170, 0).
test("a palette per scheme colours the first series per scheme and switches with the toggle", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-split-"));
  try {
    const url = build(dir, THEME.replace('palette: ["#0b5fff", "#ff7a00", "#00a37a"]', 'palette: { light: ["#0b5fff"], dark: ["#ffaa00"] }'));
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(url);
    const first = () =>
      page
        .getByRole("group", { name: "Revenue by region", exact: true })
        .getByRole("img")
        .evaluate(async node => {
          const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
          const echarts = await import(charts.url);
          return echarts.getInstanceByDom(node).getOption().color[0];
        });
    await expect.poll(first).toBe("#0b5fff");
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    await expect.poll(first).toBe("#ffaa00");
    await page.getByRole("checkbox", { name: "Dark theme" }).uncheck();
    await expect.poll(first).toBe("#0b5fff");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0003 r5: `shadow: false` flattens cards and KPIs; `charts` sets every legend's side and marker and turns zoom off,
// and a tile's own `option.legend` and `zoom` still win. The second tile is the first with those two keys added.
test("theme shadow and chart defaults apply to every tile, and a tile's own legend and zoom win", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-flat-"));
  try {
    const own = '  - { type: echarts, preset: bar, title: Own, zoom: true, option: { legend: { left: center, icon: rect } }, sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1 ORDER BY 1" }\n';
    const url = build(dir, `${THEME}shadow: false\ncharts: { legend: { position: right, icon: circle }, zoom: false }\n`);
    fs.appendFileSync(path.join(dir, "dashboard.yaml"), own);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "page.html")]), { cwd: dir, stdio: "pipe" });
    await page.goto(url);
    const chart = name =>
      page
        .getByRole("group", { name, exact: true })
        .getByRole("img")
        .evaluate(async node => {
          const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
          const option = (await import(charts.url)).getInstanceByDom(node).getOption();
          return { left: option.legend[0].left, icon: option.legend[0].icon, zoom: (option.dataZoom ?? []).length > 0 };
        });
    await expect.poll(() => chart("Revenue by region")).toEqual({ left: "right", icon: "circle", zoom: false });
    await expect.poll(() => chart("Own")).toEqual({ left: "center", icon: "rect", zoom: true });
    for (const name of ["Revenue", "Revenue by region"]) expect(await page.getByRole("group", { name, exact: true }).evaluate(n => getComputedStyle(n).boxShadow)).toBe("none");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0003 r6, acceptance 7 and 8: `charts.option` per scheme lies over the derived chart theme and under the tile's
// option, and switches with the toggle. Line tiles: the first takes the theme, the second sets its own tooltip.
test("theme chart option per scheme styles line charts, follows the toggle, and a tile's option wins", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-chart-option-"));
  try {
    const lines = [
      '  - { type: echarts, preset: line, title: Trend, sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1 ORDER BY 1" }\n',
      '  - { type: echarts, preset: line, title: Own, option: { tooltip: { backgroundColor: "#ff0000" } }, sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1 ORDER BY 1" }\n',
      '  - { type: echarts, preset: scatter, title: Points, sql: "SELECT SUM(revenue) AS x, COUNT(*) AS y FROM sales GROUP BY region" }\n',
      '  - { type: echarts, preset: scatter, title: German days, size: wide, sql: "SELECT DATE \'2026-12-01\' + CAST(i AS INTEGER) AS x, i AS y FROM range(0, 10) t(i)" }\n',
      "locale: de-DE\n",
    ].join("");
    const option = 'charts: { option: { light: { tooltip: { backgroundColor: "#ffffff" }, timeAxis: { axisLabel: { color: "#673399" } } }, dark: { tooltip: { backgroundColor: "#2d2d45" }, timeAxis: { axisLabel: { color: "#673399" } }, line: { symbol: emptyCircle, symbolSize: 4, lineStyle: { width: 2 } } } } }\n';
    const url = build(dir, `${THEME}${option}`);
    fs.appendFileSync(path.join(dir, "dashboard.yaml"), lines);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", path.join(dir, "page.html")]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url);
    // The style a series is drawn with: its own option, else the chart's theme for its type (echarts' resolved model).
    const chart = name =>
      page.getByRole("group", { name, exact: true }).getByRole("img").evaluate(async node => {
        const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
        const instance = (await import(charts.url)).getInstanceByDom(node);
        const model = instance.getModel();
        const series = model.getSeriesByIndex(0);
        return { tooltip: model.getComponent("tooltip").get("backgroundColor"), symbol: series.get("symbol"), size: series.get("symbolSize"), width: series.get(["lineStyle", "width"]) ?? null };
      });
    await expect.poll(() => chart("Trend")).toEqual({ tooltip: "#2d2d45", symbol: "emptyCircle", size: 4, width: 2 });
    await expect.poll(() => chart("Own")).toMatchObject({ tooltip: "#ff0000" });
    await page.getByRole("checkbox", { name: /dark theme|dunkles design/i }).uncheck();
    await expect.poll(() => chart("Trend")).toMatchObject({ tooltip: "#ffffff", size: 7 });
    await expect.poll(() => chart("Own")).toMatchObject({ tooltip: "#ff0000" });
    // Acceptance 8: the derived sizes stand without charts.option for line (7) and scatter (10).
    await expect.poll(() => chart("Points")).toMatchObject({ size: 10 });
    // The wide inferred time axis keeps its last localized glyph inside the canvas under the theme's tick-colour override.
    const lastDay = () => page.getByRole("group", { name: "German days", exact: true }).getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const candidates = new Set(instance.getModel().getComponent("xAxis").axis.getViewLabels().map(label => label.formattedLabel));
      const grid = instance.getModel().getComponent("grid").coordinateSystem.getRect();
      const label = instance.getZr().storage.getDisplayList().filter(text => !text.invisible && text.style?.text === "10.12.2026" && candidates.has(text.style.text)).map(text => {
        const rect = text.getBoundingRect().clone();
        rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
        return { text: text.style.text, color: text.style.fill, x: rect.x, right: rect.x + rect.width, y: rect.y, width: node.clientWidth };
      }).find(label => label.y >= grid.y + grid.height && label.y < node.clientHeight - 36);
      return label ?? null;
    });
    await expect.poll(async () => (await lastDay())?.text).toBe("10.12.2026");
    const label = await lastDay();
    expect(label.color).toBe("#673399");
    expect(label.x).toBeGreaterThanOrEqual(0);
    expect(label.right).toBeLessThanOrEqual(label.width);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a light-only theme hides the toggle and stays light when the viewer prefers dark", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-light-"));
  try {
    const url = build(dir, 'light: { primary: "#0b5fff", base-100: "#ffffff", base-content: "#1a1a1a" }\n');
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Themed" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Dark theme" })).toBeHidden();
    await expect(page.locator("#theme")).toBeHidden();
    expect(await token(page, "--color-base-100")).toBe("#ffffff");
    expect(await token(page, "--color-primary")).toBe("#0b5fff");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
