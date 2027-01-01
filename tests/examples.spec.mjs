// Domain examples (spec 0004 acceptance 3). Each examples/<domain>/ has a deterministic make.sql, a dashboard.yaml and a README whose
// "Figures" table lists hand-derived values: | Tile | Shown | Derivation |. The page must show every one over file://, with 0 console errors.
// The playbook references/domains/<domain>.md must have its five sections, an index row, and SQL recipes that run on the example's data.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { parse } from "./vendor/yaml/index.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const refs = path.join(root, "skill/featherbi/references");
const duckdb = (cwd, input) => execFileSync("duckdb", ["-no-agent"], { cwd, input, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8" });
// examples/acme-theme is the theme example of spec 0003 (built in tests/theme.test.mjs), not a domain.
// The feature examples (custom tiles, a shell) have no playbook; the test at the end of this file builds them.
const FEATURES = ["custom-tile", "custom-tile-assets", "shell-v7", "room-sensors", "free-echarts", "vega-lite", "query-panel", "selection", "open-data"];
const domains = fs.readdirSync(path.join(root, "examples"), { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== "acme-theme" && !FEATURES.includes(d.name)).map(d => d.name).sort();

for (const d of domains) {
  test(`${d}: the playbook's SQL recipes run, the example builds and its README figures show on the page`, async ({ page }, testInfo) => {
    const dir = path.join(root, "examples", d);
    const started = Date.now();
    duckdb(dir, fs.readFileSync(path.join(dir, "make.sql"), "utf8"));

    // Every ```sql recipe of the playbook runs on the example's tables (the config's source names).
    const config = parse(fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8"));
    const views = Object.entries(config.sources).map(([name, s]) => `CREATE VIEW ${name} AS SELECT * FROM ${s.read};`).join("\n");
    const recipes = [...fs.readFileSync(path.join(refs, "domains", `${d}.md`), "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].map(m => m[1]);
    expect(recipes.length, "recipes").toBeGreaterThan(0);
    for (const sql of recipes) expect(() => duckdb(dir, `${views}\n${sql}`), sql).not.toThrow();

    const out = fs.mkdtempSync(path.join(os.tmpdir(), "example-"));
    try {
      const file = path.join(out, `${d}.html`);
      execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", file]), { cwd: dir, stdio: "pipe" });
      const built = Date.now();
      const errors = [];
      page.on("console", m => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", e => errors.push(String(e)));
      await page.goto(pathToFileURL(file).href);

      const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
      const figures = [...readme.matchAll(/^\| ([^|]+?) \| `([^`]+)` \|/gm)].map(m => [m[1], m[2]]).filter(([t]) => t !== "Tile");
      expect(figures.length, "README figures").toBeGreaterThanOrEqual(3);
      expect(figures.length, "README figures").toBeLessThanOrEqual(5);
      for (const [title, shown] of figures) await expect(page.getByRole("group", { name: title, exact: true }).getByText(shown, { exact: true }), title).toBeVisible();
      for (const t of await page.getByRole("group").all()) await expect(t).not.toHaveAttribute("aria-busy", "true");
      expect(errors).toEqual([]);
      const note = `${d}: make+recipes+build ${((built - started) / 1000).toFixed(1)} s, page check ${((Date.now() - built) / 1000).toFixed(1)} s (${testInfo.project.name})`;
      console.log(note);
      testInfo.annotations.push({ type: "ci-time", description: note });
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
}


test("sensor and SPC charts: a line click filters nothing, the SPC centre series is 10.001 and distinct from the mean", async ({ page }) => {
  const build = async d => {
    const dir = path.join(root, "examples", d);
    duckdb(dir, fs.readFileSync(path.join(dir, "make.sql"), "utf8"));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "example-"));
    const file = path.join(out, `${d}.html`);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", file]), { cwd: dir, stdio: "pipe" });
    return { out, url: pathToFileURL(file).href };
  };
  const sensor = await build("sensor-time-series");
  const spc = await build("spc-quality");
  try {
    await page.emulateMedia({ reducedMotion: "reduce" }); // the renderer then skips the draw-in animation, which would move the point while we click
    await page.goto(sensor.url);
    const line = page.getByRole("group", { name: "Hourly average by sensor", exact: true });
    await expect(line.getByRole("img")).toBeVisible();
    await expect(line).not.toHaveAttribute("aria-busy", "true");
    await expect.poll(() => line.evaluate(n => [...n.querySelectorAll("canvas")].some(c => c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v)))).toBe(true);
    // Click S1's point at 2025-03-01 12:00, whose hourly mean is 20 + 2.95 = 22.95 (offset 0; minutes 0..59 add 0.0..5.9); no dimension may be set.
    await line.scrollIntoViewIfNeeded(); // the mouse clicks at viewport coordinates, so scroll before measuring
    const at = await line.getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const box = node.getBoundingClientRect();
      const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, ["2025-03-01 12:00", 22.95]);
      return { x: box.x + x, y: box.y + y };
    });
    // Register a probe after the page's own click handler, so its flag proves that handler has run before we assert.
    await line.getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      (await import(charts.url)).getInstanceByDom(node).on("click", () => (window.__clicked = true));
    });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.__clicked === true);
    await expect(page.getByLabel("Active filters")).toBeEmpty();
    await expect(page.getByRole("group", { name: "Readings", exact: true }).getByText("5,760", { exact: true })).toBeVisible();

    // SPC: centre = mean of the subgroup means = 10 + 0.1 / 100 = 10.001 (the shift only moves one of 100 subgroups); subgroup 1's mean is 10 - 0.004 = 9.996.
    await page.goto(spc.url);
    const xbar = page.getByRole("group", { name: "X-bar chart", exact: true }).getByRole("img");
    await expect(xbar).toHaveAttribute("aria-label", /representing centre\..*for 2 is 1, 10\.001/s);
    await expect(xbar).toHaveAttribute("aria-label", /representing mean\..*for 2 is 1, 9\.996/s);
  } finally {
    fs.rmSync(sensor.out, { recursive: true, force: true });
    fs.rmSync(spc.out, { recursive: true, force: true });
  }
});


// The feature examples (ADR 0008): each builds, and the two custom tiles work in the page. The figures come from the
// examples' make.sql rules: revenue 20 + 10 · (i mod 10) over i mod 4 + 1 channels gives 250 orders and 17,500 or 15,000 per channel.
test("the feature examples build, and the custom tiles filter the dashboard both ways", async ({ page }) => {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  for (const [d, args, config = "dashboard.yaml"] of [["room-sensors", []], ["custom-tile", []], ["custom-tile-assets", []], ["shell-v7", ["--shell", "shell.js"]], ["open-data", []], ["open-data", [], "dashboard-excel.yaml"]]) {
    const dir = path.join(root, "examples", d);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "feature-"));
    try {
      duckdb(dir, fs.readFileSync(path.join(dir, "make.sql"), "utf8"));
      const file = path.join(out, `${d}.html`);
      execFileSync(cliCommand, cliArgs(["build", config, "--out", file, ...args]), { cwd: dir, stdio: "pipe" });
      for (const f of fs.readdirSync(dir)) if (f.endsWith(".parquet")) fs.rmSync(path.join(dir, f)); // the page must not need the sources
      await page.goto(pathToFileURL(file).href);
      for (const t of await page.getByRole("group").all()) await expect(t).not.toHaveAttribute("aria-busy", "true");
      if (d === "room-sensors") {
        for (const [title, shown] of [["Average temperature", "22.8"], ["Lowest reading", "15.2"], ["Highest reading", "28.2"]]) {
          await expect(page.getByRole("group", { name: title, exact: true }), title).toContainText(shown); // as in the README
        }
      } else if (d === "custom-tile") {
        {
          const first = page.getByRole("button", { name: "Web: 15000", exact: true });
          await first.waitFor();
          const kpi = page.getByRole("group", { name: "Revenue", exact: true });
          await expect(kpi).toContainText("65,000");
          await first.click();
          await expect(kpi).toContainText("15,000"); // the click filtered the dashboard
          await expect(page).toHaveURL(/#channel=Web$/);
          await first.click();
          await expect(kpi).toContainText("65,000"); // and the second click cleared it
        }
      } else if (d === "custom-tile-assets") {
        // No action in this one: it shows the import, the stylesheet and the image.
        await expect(page.getByRole("listitem")).toHaveText(["App €175.00", "Store €175.00", "Web €150.00", "Marketplace €150.00"]);
        await expect(page.locator("ul.mix li img").first()).toHaveAttribute("src", /^data:image\/svg\+xml/);
        await expect(page.locator("ul.mix")).toHaveCSS("list-style-type", "none"); // from the embedded stylesheet
      } else if (d === "open-data") {
        // README: the sample shows 630 (weekly CSV) or 900 (July workbook) over 6 rows; the Open data button is there.
        await expect(page.getByRole("group", { name: "Gas gesamt", exact: true })).toContainText(config === "dashboard.yaml" ? "630" : "900");
        await expect(page.getByRole("group", { name: "Meldungen", exact: true })).toContainText("6");
        await expect(page.getByRole("button", { name: /Open data/ })).toBeVisible();
        if (config === "dashboard.yaml") {
          // README journey, steps 2 and 3 (#496): weeks 31 and 32 replace the sample (750 in 6 rows, the repeated row once);
          // the report without gas_m3 changes nothing and the alert names the file and the column.
          const gas = page.getByRole("group", { name: "Gas gesamt", exact: true });
          const chooser = page.locator("input[type=file]");
          await chooser.setInputFiles(["week_2026_31.csv", "week_2026_32.csv"].map(f => path.join(dir, f)));
          await expect(gas).toContainText("750");
          await expect(page.getByRole("group", { name: "Gas je Meldung", exact: true })).toContainText("125.00");
          await chooser.setInputFiles(path.join(dir, "week_2026_33_ohne_gas.csv"));
          await expect(page.getByRole("alert").filter({ hasText: "week_2026_33_ohne_gas.csv" })).toContainText("gas_m3");
          await expect(gas).toContainText("750");
          expect(errors.splice(0)).toEqual([expect.stringContaining("week_2026_33_ohne_gas.csv")]); // the refusal is also logged; nothing else is
        }
      } else {
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sales and e-commerce"); // the example shell rendered the page
        await expect(page.getByText("Plain shell")).toBeVisible();
      }
      expect(errors).toEqual([]);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
      for (const f of fs.readdirSync(path.join(root, "examples", d))) if (f.endsWith(".parquet")) fs.rmSync(path.join(root, "examples", d, f));
    }
  }
});

// The two config variants reuse the data of their example and build with it.
// Spec 0012 acceptance 7 and 9: one --offline page with a Vega tile, a table, a map and the query panel, opened with the
// network blocked. Nothing leaves the file, and every part draws.
test("one --offline page with a Vega tile, a table, a map and the query panel draws with the network blocked", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "all-offline-"));
  try {
    duckdb(dir, fs.readFileSync(path.join(root, "examples/free-echarts/make.sql"), "utf8"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Everything offline
name: everything
sources:
  orders: {read: "read_parquet('sales.parquet')"}
  states: {read: "(VALUES ('Bayern', 120.0), ('Nordrhein-Westfalen', 310.5)) v(state, revenue)"}
dims:
  region: {col: region}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM orders WHERE {{filters:orders}}"}
  - {type: table, title: Orders, source: orders, columns: [order_date, region, channel, revenue]}
  - type: vega
    title: Revenue by channel
    sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1"
    spec: {mark: bar, encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}}
  - type: echarts
    title: Revenue by state
    sql: "SELECT state, revenue FROM states"
    option: {series: [{type: map, map: germany}]}
    bind: {name: state, value: revenue}
`);
    const file = path.join(dir, "all.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    const requests = [], errors = [];
    await page.route(t => !/^(file|data|blob):/.test(t.href), route => (requests.push(route.request().url()), route.abort()));
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href);

    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50")).toBeVisible();
    await expect(page.getByRole("group", { name: /^Orders/ }).locator("table tbody tr")).toHaveCount(12);
    await expect(page.getByRole("group", { name: "Revenue by channel", exact: true }).locator("svg rect, svg path").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Revenue by state", exact: true }).getByRole("img")).toHaveAttribute("aria-label", /Bayern is 120/);
    await page.getByRole("button", { name: "Query" }).click();
    await expect(page.getByRole("region", { name: "Query", exact: true }).locator("tbody tr")).toHaveCount(12);
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
