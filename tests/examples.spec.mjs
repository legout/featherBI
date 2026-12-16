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
const SECTIONS = ["Detection signals", "Interview questions", "Figures", "Tile ideas", "Traps"];
// Waves add their domains to the examples folder, never to this file; BR3 (industry) is the first wave.
const INDUSTRY = ["sensor-time-series", "end-of-line-test", "spc-quality", "oee-downtime", "energy-smart-meter"];
// examples/acme-theme is the theme example of spec 0003 (built in tests/theme.test.mjs), not a domain.
// The feature examples (custom tiles, a shell) have no playbook; the test at the end of this file builds them.
const FEATURES = ["custom-tile", "custom-tile-assets", "shell-v7", "room-sensors", "free-echarts", "vega-lite", "query-panel", "selection", "open-data"];
const domains = fs.readdirSync(path.join(root, "examples"), { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== "acme-theme" && !FEATURES.includes(d.name)).map(d => d.name).sort();

test("the industry domains each have an example and a playbook with an index row", () => {
  for (const d of INDUSTRY) expect(domains, d).toContain(d);
  const index = fs.readFileSync(path.join(refs, "domains.md"), "utf8");
  for (const d of domains) {
    const dir = path.join(root, "examples", d);
    for (const f of ["make.sql", "dashboard.yaml", "README.md"]) expect(fs.existsSync(path.join(dir, f)), `${d}/${f}`).toBe(true);
    const playbook = fs.readFileSync(path.join(refs, "domains", `${d}.md`), "utf8");
    expect([...playbook.matchAll(/^## (.+)$/gm)].map(m => m[1]), d).toEqual(SECTIONS);
    expect(index, d).toContain(`](domains/${d}.md)`);
  }
});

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

// Named scenarios from the PR #134 review, each with a hand-worked expectation.
// One entry per SQL statement of the playbook (statements end in ";" at a line end).
const recipes = d => [...fs.readFileSync(path.join(refs, "domains", `${d}.md`), "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].flatMap(m => m[1].split(/;\n/)).map(r => r.trim()).filter(Boolean);
const csv = (cwd, sql) => execFileSync("duckdb", ["-no-agent", "-csv", "-noheader", "-c", sql], { cwd, encoding: "utf8" }).trim().split("\n");

test("sensor: the same hour on two dates stays two rows in the hourly recipe", () => {
  const recipe = recipes("sensor-time-series").find(r => r.includes("%H:00"));
  // Hand data: S1 reads 10.0 at 10:05 on 03-01 and 20.0 at 10:05 on 03-02, so the hourly averages are 10 and 20, not one 15.
  const sql = `CREATE VIEW readings AS SELECT * FROM (VALUES (TIMESTAMP '2025-03-01 10:05', 'S1', 10.0), (TIMESTAMP '2025-03-02 10:05', 'S1', 20.0)) t(ts, sensor, temp_c); ${recipe}`;
  expect(csv(root, sql)).toEqual(["2025-03-01 10:00,10.0,S1", "2025-03-02 10:00,20.0,S1"]);
});

test("OEE: mixed ideal rates break the product of the three ratios, and grouping by rate restores it", () => {
  const dir = path.join(root, "examples/oee-downtime");
  const [avail, perf, qual, oee, byRate] = recipes("oee-downtime");
  // Hand data (reviewer): M1 480 planned, 240 run at 2/min, 480 produced; M2 480 planned, 480 run at 1/min, 480 produced; no scrap.
  const shifts = `CREATE VIEW shifts AS SELECT * FROM (VALUES ('M1', 480, 240, 2, 480, 0), ('M2', 480, 480, 1, 480, 0)) t(machine, planned_min, run_min, ideal_per_min, produced, scrap);`;
  const [a, p, q, o] = [avail, perf, qual, oee].map(r => Number(csv(dir, `${shifts} ${r}`)[0]));
  expect([a, p, q]).toEqual([75, 100, 100]);
  expect(o).toBeCloseTo(66.667, 2); // 960 good / (480*2 + 480*1) ideal
  expect(o).not.toBeCloseTo((a * p * q) / 10000, 0); // 75 would be wrong
  expect(csv(dir, `${shifts} ${byRate}`)).toEqual(["1,100.0", "2,50.0"]); // 480/480 and 480/960
});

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

// Named scenarios from the PR #135 review. Hand data replaces the example's table; the recipe or the dashboard tile runs on it.
const tile = (d, title) => parse(fs.readFileSync(path.join(root, "examples", d, "dashboard.yaml"), "utf8")).tiles.find(t => t.title === title).sql.replace(/\{\{filters:\w+\}\}/g, "TRUE");
const dir = d => path.join(root, "examples", d);

test("sales: two lines of one order are one order, and the average order value divides by orders", () => {
  // Order 1 has lines of 20 and 30: one order worth 50, not two orders averaging 25.
  const orders = "CREATE VIEW orders AS SELECT * FROM (VALUES (1, 20, 0), (1, 30, 0)) t(order_id, revenue, returned);";
  const [count, aov] = recipes("sales-ecommerce");
  for (const sql of [count, tile("sales-ecommerce", "Orders")]) expect(csv(dir("sales-ecommerce"), `${orders} ${sql}`), sql).toEqual(["1"]);
  for (const sql of [aov, tile("sales-ecommerce", "Average order value")]) expect(Number(csv(dir("sales-ecommerce"), `${orders} ${sql}`)[0]), sql).toBe(50);
});

test("SaaS: ARPA is per active customer, so two active plans of one customer count once", () => {
  // C1 has Basic (10) and Pro (30) active: ARPA 40, not 20.
  const subs = "CREATE VIEW subscriptions AS SELECT * FROM (VALUES ('C1', 10, 'active'), ('C1', 30, 'active')) t(customer, mrr, status);";
  const arpa = recipes("saas-subscriptions").find(r => r.includes("arpa"));
  expect(Number(csv(dir("saas-subscriptions"), `${subs} ${arpa}`)[0])).toBe(40);
});

test("web: the funnel's last step is converted sessions that also viewed 3+ pages", () => {
  // One single-page conversion and one five-page non-conversion: 2 sessions, 1 deep, 0 deep conversions.
  const sessions = "CREATE VIEW sessions AS SELECT * FROM (VALUES (1, 'Search', 1, 1), (2, 'Search', 5, 0)) t(session_id, source, pages, converted);";
  const steps = sql => csv(dir("web-product-analytics"), `${sessions} ${sql}`).map(r => Number(r.split(",").pop()));
  expect(steps(recipes("web-product-analytics").find(r => r.includes("Viewed 3+ pages")))).toEqual([2, 1, 0]);
  expect(steps(tile("web-product-analytics", "Session funnel"))).toEqual([2, 1, 0]);
});

// Named scenarios from the PR #136 review.
test("accounting: an unbudgeted line has no variance percentage (NULL, not infinity)", () => {
  // Plan 0, actual 100: the variance is 100, its percentage is undefined.
  const ledger = "CREATE VIEW ledger AS SELECT * FROM (VALUES (0, 100)) t(plan, actual);";
  const pct = recipes("accounting-plan-actual").find(r => r.includes("variance_pct"));
  for (const sql of [pct, tile("accounting-plan-actual", "Variance %")]) expect(csv(dir("accounting-plan-actual"), `${ledger} ${sql}`), sql).toEqual(["NULL"]);
});

test("air quality: the overall count is station-hours, two stations above 35 in one hour are two", () => {
  // Hand data: one hour, two stations at 40 and 50: 2 station-hours, 1 distinct hour.
  const readings = "CREATE VIEW readings AS SELECT * FROM (VALUES ('A', TIMESTAMP '2025-03-03 08:00', 40), ('B', TIMESTAMP '2025-03-03 08:00', 50)) t(station, read_at, pm25);";
  const recipe = recipes("air-quality").find(r => r.includes("station_hours_above"));
  for (const sql of [recipe, tile("air-quality", "Station-hours above 35")]) expect(csv(dir("air-quality"), `${readings} ${sql}`), sql).toEqual(["2"]);
});

test("weather: two wet readings on one date are one wet day", () => {
  // Hand data: hourly rows, two wet at 01:00 and 02:00 on 03-01, one dry on 03-02: 1 wet day.
  const observations = "CREATE VIEW observations AS SELECT * FROM (VALUES ('A', TIMESTAMP '2025-03-01 01:00', 1.0), ('A', TIMESTAMP '2025-03-01 02:00', 2.0), ('A', TIMESTAMP '2025-03-02 01:00', 0.0)) t(station, day, precip_mm);";
  const recipe = recipes("weather").find(r => r.includes("wet_days"));
  expect(csv(dir("weather"), `${observations} ${recipe}`)).toEqual(["A,1"]);
});

// Named scenarios from the PR #138 review, each with the reviewer's hand-worked expectation.
const one = (d, view, sql) => csv(dir(d), `${view} ${sql}`);

test("support: a Pending ticket is open (the documented default: not resolved or closed)", () => {
  const tickets = "CREATE VIEW tickets AS SELECT * FROM (VALUES ('Pending'), ('Resolved')) t(status);";
  const recipe = recipes("support-tickets").find(r => r.includes("open_tickets"));
  for (const sql of [recipe, tile("support-tickets", "Open tickets")]) expect(one("support-tickets", tickets, sql), sql).toEqual(["1"]);
});

test("issues: a Closed issue is done and not 'not done' (the documented default: Done and Closed are terminal)", () => {
  const issues = "CREATE VIEW issues AS SELECT * FROM (VALUES ('Closed')) t(status);";
  const rs = recipes("issue-tracking");
  const [notDone, done] = ["not_done", "AS done "].map(k => rs.find(r => r.includes(k)));
  for (const sql of [notDone, tile("issue-tracking", "Not done")]) expect(one("issue-tracking", issues, sql), sql).toEqual(["0"]);
  for (const sql of [done, tile("issue-tracking", "Done")]) expect(one("issue-tracking", issues, sql), sql).toEqual(["1"]);
});

test("logistics: an in-transit shipment (on_time NULL) is neither on time nor late, and is out of the denominators", () => {
  // One delivered on time, one still in transit: 100 % of known outcomes on time, 0 known late.
  const shipments = "CREATE VIEW shipments AS SELECT * FROM (VALUES ('Alpha', 1), ('Alpha', NULL::INTEGER)) t(carrier, on_time);";
  const rs = recipes("logistics");
  const pct = rs.find(r => r.includes("AS on_time_pct") && !r.includes("carrier"));
  const late = rs.find(r => r.includes("late_shipments"));
  const byCarrier = rs.find(r => r.includes("carrier,"));
  expect(Number(one("logistics", shipments, pct)[0])).toBe(100);
  expect(Number(one("logistics", shipments, tile("logistics", "On-time %"))[0])).toBe(100);
  expect(one("logistics", shipments, late)).toEqual(["0"]);
  expect(one("logistics", shipments, tile("logistics", "Late shipments"))).toEqual(["0"]);
  expect(Number(one("logistics", shipments, byCarrier)[0].split(",")[1])).toBe(100);
  expect(Number(one("logistics", shipments, tile("logistics", "On-time % by carrier").replace(/AS x/, "AS carrier"))[0].split(",")[1])).toBe(100);
});

test("undefined rates are NULL, not NaN: error rate of no events, brakes per 100 km of a zero-distance trip", () => {
  const logs = "CREATE VIEW logs AS SELECT * FROM (VALUES ('x', 'ERROR', 1)) t(service, level, latency_ms) WHERE FALSE;";
  const rate = recipes("it-operations-logs").find(r => r.includes("error_rate_pct"));
  for (const sql of [rate, tile("it-operations-logs", "Error rate %")]) expect(one("it-operations-logs", logs, sql), sql).toEqual(["NULL"]);
  const trips = "CREATE VIEW trips AS SELECT * FROM (VALUES (0, 0, 5)) t(distance_km, harsh_brakes, idle_min);";
  const brakes = recipes("vehicle-telematics").find(r => r.includes("brakes_per_100_km"));
  expect(one("vehicle-telematics", trips, brakes)).toEqual(["NULL"]);
});

test("tournament: every game is mirrored, so goals for equal goals against and wins equal losses", () => {
  duckdb(dir("sports-tournament-results"), fs.readFileSync(path.join(dir("sports-tournament-results"), "make.sql"), "utf8"));
  const sql = "SELECT SUM(goals_for) = SUM(goals_against), COUNT(*) FILTER (WHERE result = 'Win') = COUNT(*) FILTER (WHERE result = 'Loss') FROM read_parquet('results.parquet')";
  expect(csv(dir("sports-tournament-results"), sql)).toEqual(["true,true"]);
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
test("the config variants build next to their example", () => {
  for (const [d, config] of [["weather", "dashboard-timetable.yaml"], ["sales-ecommerce", "dashboard-minimal.yaml"], ["stock-ohlcv", "dashboard-market-desk.yaml"], ["accounting-plan-actual", "dashboard-report.yaml"], ["sales-ecommerce", "dashboard-visible-grid.yaml"], ["support-tickets", "dashboard-explorer.yaml"], ["weather", "dashboard-timetable-minimal.yaml"]]) {
    const dir = path.join(root, "examples", d);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "variant-"));
    try {
      duckdb(dir, fs.readFileSync(path.join(dir, "make.sql"), "utf8"));
      execFileSync(cliCommand, cliArgs(["build", config, "--out", path.join(out, "v.html")]), { cwd: dir, stdio: "pipe" });
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
      for (const f of fs.readdirSync(dir)) if (f.endsWith(".parquet")) fs.rmSync(path.join(dir, f));
    }
  }
});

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
    await expect(page.getByRole("group", { name: /^Orders/ }).locator(".tabulator-row")).toHaveCount(12);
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
