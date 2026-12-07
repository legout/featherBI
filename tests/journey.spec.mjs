// Journey harness: build a fixture with the real CLI, open the output over file://, assert what the page shows.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, filterOptions, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function build(config) {
  execFileSync(cliCommand, cliArgs(["build", config]), { cwd: root, stdio: "pipe" });
}

async function open(page, html) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(root + html).href);
  return errors;
}

const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
// True once any canvas of the tile holds a painted pixel.
const painted = chart =>
  chart.evaluate(node =>
    [...node.querySelectorAll("canvas")].some(c => {
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
      return false;
    }),
  );
// A real mouse click on the chart at the pixel the chart library reports for a data point.
async function chartPoint(page, title, point, dx = 0) {
  const chart = tile(page, title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await expect.poll(() => painted(chart)).toBe(true);
  await chart.scrollIntoViewIfNeeded();
  const at = await chart.getByRole("img").evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
    return { x: box.x + x, y: box.y + y };
  }, point);
  return { x: at.x + dx, y: at.y };
}
async function clickChart(page, title, point, dx = 0) {
  const at = await chartPoint(page, title, point, dx);
  await page.mouse.click(at.x, at.y);
}

// Expected values are the hand-computed ones in fixtures/hand/README.md.
for (const [engine, config, html] of [
  ["default, upstream duckdb-wasm", "fixtures/hand/dashboard.yaml", "fixtures/hand/dist/hand.html"],
  ["Haybarn-Wasm", "fixtures/hand/haybarn.yaml", "fixtures/hand/dist/hand-haybarn.html"],
]) {
  test(`hand dashboard shows the hand total as Revenue (${engine})`, async ({ page }) => {
    build(config);
    const errors = await open(page, html);
    await expect(page.getByRole("group", { name: "Revenue" }).getByText("$2,260.50", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

// A default dashboard must not depend on Haybarn or on its extension CDN.
test("a default build makes no request to Haybarn", async ({ page }) => {
  build("fixtures/hand/dashboard.yaml");
  const blocked = [];
  await page.route(target => /haybarn|query\.farm/i.test(target.href), route => {
    blocked.push(route.request().url());
    return route.abort();
  });
  const errors = await open(page, "fixtures/hand/dist/hand.html");
  await expect(page.getByRole("group", { name: "Revenue" }).getByText("$2,260.50", { exact: true })).toBeVisible();
  expect(blocked).toEqual([]); // after the first query: the engine asks for its Parquet extension then, not at load
  expect(errors).toEqual([]);
});

test("the theme toggle switches between light and dark", async ({ page }) => {
  build("fixtures/hand/dashboard.yaml");
  await open(page, "fixtures/hand/dist/hand.html");
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.getByRole("checkbox", { name: "Dark theme" }).check();
  await expect.poll(background).not.toBe(light);
  await page.getByRole("checkbox", { name: "Dark theme" }).uncheck();
  await expect.poll(background).toBe(light);
});

test("selects narrow the KPI, chips appear and clear, Reset restores totals and the default range", async ({ page }) => {
  build("fixtures/hand/dashboard.yaml");
  const errors = await open(page, "fixtures/hand/dist/hand.html");
  const revenue = amount => expect(page.getByRole("group", { name: "Revenue" }).getByText(amount, { exact: true })).toBeVisible();
  const chips = page.getByLabel("Active filters");
  await revenue("$2,260.50");
  // Default range: 12 months ending at the latest date (2025-03-25).
  await expect(page.getByLabel("From")).toHaveValue("2024-04-01");
  await expect(page.getByLabel("To")).toHaveValue("2025-03-25");

  await setFilter(page, "region", "EU");
  await revenue("$850.00");
  await expect(chips).toContainText("region: EU");
  await setFilter(page, "channel", "Online");
  await revenue("$360.00"); // EU + Online: 100 + 120 + 140
  await page.getByRole("button", { name: "Remove region: EU" }).click();
  await revenue("$1,020.00");
  await expect(chips).not.toContainText("region: EU");

  await page.getByLabel("From").fill("2025-03-01");
  await revenue("$380.00"); // Online since March: 140 + 240
  await page.getByRole("button", { name: "Reset" }).click();
  await revenue("$2,260.50");
  await expect(page.getByLabel("From")).toHaveValue("2024-04-01");
  await expect(chips).toBeEmpty();
  expect(errors).toEqual([]);
});

test("latest state wins: EU then US before the first result paints only US; the hash mirrors the filters; a bad hash is ignored", async ({ page, context }) => {
  build("fixtures/hand/dashboard.yaml");
  const url = pathToFileURL(root + "fixtures/hand/dist/hand.html").href;
  // Raise the engine's latency after load: every message to the query worker is delayed (order is kept).
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      if (window.__lag) setTimeout(() => post.apply(this, args), window.__lag);
      else post.apply(this, args);
    };
  });
  const errors = await open(page, "fixtures/hand/dist/hand.html");
  const kpi = page.getByRole("group", { name: "Revenue" }).locator(".stat-value");
  await expect(kpi).toHaveText("$2,260.50");
  await kpi.evaluate(node => {
    window.__painted = [];
    new MutationObserver(() => window.__painted.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true });
  });
  await page.evaluate(() => (window.__lag = 1500));
  await setFilter(page, "region", "EU");
  await setFilter(page, "region", "US");
  await expect(kpi).toHaveText("$1,410.50"); // hand total of US
  expect(await page.evaluate(() => window.__painted)).not.toContain("$850.00"); // EU's hand total is never painted
  await page.evaluate(() => (window.__lag = 0));

  await setFilter(page, "region", "EU");
  await expect(kpi).toHaveText("$850.00");
  expect(page.url()).toMatch(/#region=EU$/);
  const history = await page.evaluate(() => history.length);
  await setFilter(page, "channel", "Online");
  await expect(kpi).toHaveText("$360.00");
  expect(await page.evaluate(() => history.length)).toBe(history); // replaceState: no entry per click

  const fresh = await context.newPage();
  await fresh.goto(url + "#region=EU");
  await expect(fresh.getByRole("group", { name: "Revenue" }).getByText("$850.00", { exact: true })).toBeVisible();

  const bad = await context.newPage();
  const badErrors = [];
  bad.on("console", m => m.type() === "error" && badErrors.push(m.text()));
  bad.on("pageerror", e => badErrors.push(String(e)));
  await bad.goto(url + "#country=FR&region=Mars&channel=Retail&date=2025-03-01..2025-01-01");
  await expect(bad.getByRole("group", { name: "Revenue" }).getByText("$1,240.50", { exact: true })).toBeVisible(); // only channel=Retail applies
  await expect(bad.getByLabel("From")).toHaveValue("2024-04-01");
  expect(badErrors).toEqual([]);

  await page.getByRole("button", { name: "Reset" }).click();
  await expect(kpi).toHaveText("$2,260.50");
  expect(page.url()).not.toContain("#");
  expect(errors).toEqual([]);
});

// Spec 0001 acceptance 1 and 3, in full, on fixtures/hand/acceptance.yaml. Every value is from fixtures/hand/README.md.
test("acceptance 1 and 3: every tile renders; EU click, channel Online and Reset give the README values; Explore shows only EU rows", async ({ page }) => {
  build("fixtures/hand/acceptance.yaml");
  const errors = await open(page, "fixtures/hand/dist/hand-acceptance.html");
  const kpi = amount => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
  const bars = tile(page, "Revenue vs target by region").getByRole("img");
  const pivot = tile(page, "Region × month");
  const rows = page.getByRole("group", { name: "Sales rows" });
  const labelOf = (revenue, target) => new RegExp(`representing revenue\\..*${revenue}.*representing target\\..*${target}`, "s");

  // Before any filter: every tile renders, the bar shows each region's revenue and target, the KPI is the hand total.
  await kpi("$2,260.50");
  for (const title of ["Revenue vs target by region", "Revenue by channel"]) await expect.poll(() => painted(tile(page, title))).toBe(true);
  await expect(bars).toHaveAttribute("aria-label", labelOf("for EU is 0, 850,.*for US is 1, 1410\\.5\\.", "for EU is 0, 800,.*for US is 1, 1500\\."));
  await expect(pivot.getByRole("row", { name: /^US/ })).toHaveCount(1);
  await expect(rows).toContainText("12 rows (filtered)");
  await expect(tile(page, "Note").locator("strong")).toHaveText("rows");

  // Click EU in the bar tile (the revenue bar is 20 px left of the pair's middle).
  await clickChart(page, "Revenue vs target by region", ["EU", 400], -20);
  await kpi("$850.00");
  await expect(pivot.getByRole("row", { name: /^EU/ }).getByRole("cell").nth(1)).toHaveText("$300.00"); // EU × 2025-02
  await expect(pivot.getByRole("row", { name: /^US/ })).toHaveCount(0);
  await expect(rows).toContainText("6 rows (filtered)");
  await expect(bars).toHaveAttribute("aria-label", labelOf("for EU is 0, 850", "for EU is 0, 800")); // the target bar stays

  // Channel Online: revenue narrows (EU Online 360, US Online 660), the targets do not.
  await setFilter(page, "channel", "Online");
  await kpi("$360.00");
  await expect(bars).toHaveAttribute("aria-label", labelOf("for EU is 0, 360,.*for US is 1, 660\\.", "for EU is 0, 800,.*for US is 1, 1500\\."));

  // Explore with region = EU: six rows (README).
  await setFilter(page, "channel");
  await kpi("$850.00");
  await page.getByRole("button", { name: "Explore" }).click();
  const viewer = page.locator("perspective-viewer");
  await expect(viewer).toBeVisible();
  await expect.poll(() => viewer.evaluate(async el => (await el.getView()).num_rows())).toBe(6);
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Reset" }).click();
  await kpi("$2,260.50");
  await expect(bars).toHaveAttribute("aria-label", labelOf("for EU is 0, 850,.*for US is 1, 1410\\.5\\.", "for EU is 0, 800,.*for US is 1, 1500\\."));
  await expect(pivot.getByRole("row", { name: /^US/ })).toHaveCount(1);
  await expect(rows).toContainText("12 rows (filtered)");
  expect(errors).toEqual([]);
});

// Spec 0005 acceptance 2 on fixtures/hand/acceptance.yaml. Values: fixtures/hand/README.md (cells: the column's DECIMAL(…,2) scale, spec 0005 §2).
test("SQL table: region totals in SQL order, channel Online narrows them, a click on the EU row filters region and a second click clears it", async ({ page }) => {
  build("fixtures/hand/acceptance.yaml");
  const errors = await open(page, "fixtures/hand/dist/hand-acceptance.html");
  const table = page.getByRole("group", { name: "Revenue by region (SQL)" }); // the title also carries the row count
  const kpi = amount => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
  const cells = n => table.locator(".tabulator-row").nth(n - 1).getByRole("gridcell");
  const shows = async (...rows) => {
    await expect(table.getByRole("heading")).toHaveText(`Revenue by region (SQL) · ${rows.length} rows`);
    for (const [i, row] of rows.entries()) await expect(cells(i + 1)).toHaveText(row);
  };

  await expect(table.getByRole("columnheader")).toHaveText(["region", "revenue"]); // the result's columns, in SQL order
  await shows(["EU", "850.00"], ["US", "1,410.50"]);
  await setFilter(page, "channel", "Online");
  await shows(["EU", "360.00"], ["US", "660.00"]);
  await setFilter(page, "channel");
  await shows(["EU", "850.00"], ["US", "1,410.50"]);

  await cells(1).first().click();
  await kpi("$850.00");
  await expect(page.getByLabel("Active filters")).toContainText("region: EU");
  await shows(["EU", "850.00"]);
  await cells(1).first().click(); // the same value again clears it
  await kpi("$2,260.50");
  await shows(["EU", "850.00"], ["US", "1,410.50"]);
  expect(errors).toEqual([]);
});

// A config generated in the test, built next to a copy of the hand fixture's sales rows; `check` gets the opened page.
async function generated(page, config, check) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "journey-sql-table-"));
  try {
    fs.copyFileSync(root + "fixtures/hand/sales.parquet", path.join(tmp, "sales.parquet"));
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({ name: "generated", sources: { sales: { read: "read_parquet('sales.parquet')" } }, ...config }));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: tmp, stdio: "pipe" });
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(tmp, "dist/generated.html")).href);
    await check();
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const firstRow = table => table.locator(".tabulator-row").nth(0).getByRole("gridcell");

// Spec 0005 acceptance 3: `n` descends so the kept rows show the SQL's own order.
for (const [size, title, first] of [
  [1001, "Numbers · first 1 000 rows", "1,000"],
  [1000, "Numbers · 1000 rows", "999"],
]) {
  test(`SQL table row cap: a ${size}-row result shows 1 000 rows ${size > 1000 ? "and the note" : "without a note"}`, async ({ page }) => {
    const tiles = [{ type: "table", title: "Numbers", sql: `SELECT range AS n FROM range(${size}) ORDER BY 1 DESC` }];
    await generated(page, { title: "Cap", tiles }, async () => {
      const table = page.getByRole("group", { name: "Numbers" });
      await expect(table.getByRole("heading")).toHaveText(title);
      await expect(firstRow(table)).toHaveText([first]);
      // The grid draws what is in view: scrolled to the end, its last row is the cap, not the 1 001st the query fetched.
      await table.locator(".tabulator-tableholder").evaluate(node => (node.scrollTop = node.scrollHeight));
      await expect(table.locator(".tabulator-row").last().getByRole("gridcell")).toHaveText([size > 1000 ? "1" : "0"]);
    });
  });
}

// Spec 0005 §1 on column types no hand fixture config combines with a SQL table: a DATE first column and BIGINT identifiers.
test("SQL table: a click on a DATE row sets the day it shows; BIGINT identifiers above 2^53 stay exact", async ({ page }) => {
  const config = {
    title: "Types",
    // Two neighbouring order ids above 2^53: a double holds only the first. The third, 2^60, fits a double exactly, but
    // JavaScript prints that number as 1152921504606847000. ...995 and ...996 both round to ...996, which a double holds.
    sources: { sales: { read: "read_parquet('sales.parquet')" }, orders: { read: "(VALUES (9007199254740992::BIGINT, 10), (9007199254740993::BIGINT, 20), (9007199254740995::BIGINT, 100), (9007199254740996::BIGINT, 200), (1152921504606846976::BIGINT, 40)) t(order_id, amount)" },
      // A small id next to the two neighbours above 2^53: 1 + 10 + 20 = 31; the first and the third are 1 + 20 = 21.
      mixed: { read: "(VALUES (7::BIGINT, 1), (9007199254740992::BIGINT, 10), (9007199254740993::BIGINT, 20)) t(id, amount)" } },
    dims: { day: { col: "order_date" }, order: { col: "order_id" }, id: { col: "id" } },
    tiles: [
      { type: "kpi", title: "Mixed amount", sql: "SELECT SUM(amount) AS value FROM mixed WHERE {{filters:mixed}}" },
      { type: "kpi", title: "Amount", sql: "SELECT SUM(amount) AS value FROM orders WHERE {{filters:orders}}" },
      { type: "kpi", title: "Revenue", format: "currency", sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" },
      { type: "table", title: "Days", click: "day", exclude: ["day"], sql: "SELECT order_date, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
      { type: "table", title: "Orders", click: "order", exclude: ["order"], sql: "SELECT order_id, amount FROM orders WHERE {{filters:orders}} ORDER BY 1" },
      { type: "pivot", title: "By order", click: "order", exclude: ["order"], sql: "SELECT order_id AS r, 'amount' AS c, SUM(amount) AS v FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1" },
      { type: "pivot", title: "Largest", click: "order", exclude: ["order"], sql: "SELECT order_id AS r, 'amount' AS c, SUM(amount) AS v FROM orders WHERE amount = 200 AND {{filters:orders}} GROUP BY 1" },
    ],
  };
  await generated(page, config, async () => {
    const kpi = amount => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
    const days = page.getByRole("group", { name: "Days" });
    const second = days.locator(".tabulator-row").nth(1).getByRole("gridcell");
    await kpi("$2,260.50");
    await expect(second).toHaveText(["2025-01-15", "150.00"]); // README: the one order of that day
    await second.first().click();
    await kpi("$150.00");
    expect(page.url()).toMatch(/#day=2025-01-15$/);
    await expect(filterButton(page, "day")).toHaveText("2025-01-15");
    const fresh = await page.context().newPage(); // the hash round trip
    await fresh.goto(page.url());
    await expect(tile(fresh, "Revenue").getByText("$150.00", { exact: true })).toBeVisible();
    await second.first().click(); // the same day again clears it
    await kpi("$2,260.50");

    const orders = page.getByRole("group", { name: "Orders" }).getByRole("gridcell");
    await expect(orders).toHaveText(["9,007,199,254,740,992", "10", "9,007,199,254,740,993", "20", "9,007,199,254,740,995", "100", "9,007,199,254,740,996", "200", "1,152,921,504,606,846,976", "40"]);
    // The second id is a filter value of its own: the select lists both, a click on its row leaves its amount (20, not 10
    // or the total 370), and the copied URL opens the same selection.
    const amount = (p, text) => expect(tile(p, "Amount").getByText(text, { exact: true })).toBeVisible();
    const select = p => filterButton(p, "order");
    await expect(filterOptions(page, "order")).toHaveText(["9007199254740992", "9007199254740993", "9007199254740995", "9007199254740996", "1152921504606846976"]);
    await amount(page, "370");
    await orders.nth(2).click();
    await amount(page, "20");
    expect(page.url()).toMatch(/#order=9007199254740993$/);
    await expect(select(page)).toHaveText("9007199254740993");
    const copied = await page.context().newPage();
    await copied.goto(page.url());
    await amount(copied, "20");
    await expect(select(copied)).toHaveText("9007199254740993");
    await expect(copied.getByLabel("Active filters")).toContainText("order: 9007199254740993");

    // A pivot click on the 2^60 order (its last row) sets the same exact value as the option, so its link restores it too.
    await tile(page, "By order").getByRole("button").last().click();
    await amount(page, "40");
    expect(page.url()).toMatch(/#order=1152921504606846976$/);
    await expect(select(page)).toHaveText("1152921504606846976");
    const pivoted = await page.context().newPage();
    await pivoted.goto(page.url());
    await amount(pivoted, "40");
    await expect(select(pivoted)).toHaveText("1152921504606846976");

    // A pivot whose only row is ...996, an id a double holds exactly: its click selects that order (200), not ...995 (100),
    // the earlier option that rounds to the same number.
    await tile(page, "Largest").getByRole("button").last().click();
    await amount(page, "200");
    expect(page.url()).toMatch(/#order=9007199254740996$/);
    await expect(select(page)).toHaveText("9007199254740996");
    const largest = await page.context().newPage();
    await largest.goto(page.url());
    await amount(largest, "200");
    await expect(select(largest)).toHaveText("9007199254740996");

    // A set of a small id and a large one keeps the large one exact: its neighbour ...992 (10) is not selected.
    const mixed = text => expect(tile(page, "Mixed amount").getByText(text, { exact: true })).toBeVisible();
    await mixed("31");
    await setFilter(page, "id", "7", "9007199254740993");
    expect(page.url()).toMatch(/#order=9007199254740996&id=7&id=9007199254740993$/);
    await mixed("21");
    await setFilter(page, "id", "9007199254740992", "9007199254740993");
    await mixed("30");
  });
});

// Spec 0001 acceptance 8a on every tile: EU then US while the engine lags; no tile ever paints an EU-only value, all end on US.
test("latest state wins on every tile: EU then US before the first result paints only US values in all tiles", async ({ page }) => {
  build("fixtures/hand/acceptance.yaml");
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      if (window.__lag) setTimeout(() => post.apply(this, args), window.__lag);
      else post.apply(this, args);
    };
  });
  const errors = await open(page, "fixtures/hand/dist/hand-acceptance.html");
  const titles = ["Revenue", "Revenue vs target by region", "Revenue by channel", "Region × month", "Sales rows", "Note"];
  await expect(tile(page, "Revenue").locator(".stat-value")).toHaveText("$2,260.50");
  for (const title of titles.slice(1, 5)) await expect(page.getByRole("group", { name: title })).not.toHaveAttribute("aria-busy", "true");
  // Every mutation inside a tile (text, or the chart's aria-label) records what the tile shows then.
  await page.evaluate(titles => {
    window.__seen = {};
    const text = n => n.innerText + " " + [...n.querySelectorAll("[aria-label]")].map(e => e.getAttribute("aria-label")).join(" ");
    for (const title of titles) {
      const node = [...document.querySelectorAll('[role="group"]')].find(g => g.getAttribute("aria-labelledby") && document.getElementById(g.getAttribute("aria-labelledby")).textContent.trim().startsWith(title));
      window.__seen[title] = [];
      new MutationObserver(() => window.__seen[title].push(text(node))).observe(node, { childList: true, characterData: true, subtree: true, attributes: true });
    }
  }, titles);
  const euBar = await chartPoint(page, "Revenue vs target by region", ["EU", 400], -20);
  const usBar = await chartPoint(page, "Revenue vs target by region", ["US", 400], -20);
  await page.evaluate(() => {
    window.__lag = 1500;
    for (const title in window.__seen) window.__seen[title].length = 0; // only what paints after the clicks counts
  });
  // Click the EU bar, then the US bar (revenue bar is 20 px left of the pair's middle), without waiting for any result.
  await page.mouse.click(euBar.x, euBar.y);
  await page.mouse.click(usBar.x, usBar.y);
  const kpi = tile(page, "Revenue").locator(".stat-value");
  await expect(kpi).toHaveText("$1,410.50"); // README: US total
  const pivot = tile(page, "Region × month");
  await expect(pivot.getByRole("row", { name: /^US/ }).getByRole("cell").nth(1)).toHaveText("$490.00"); // US × 2025-02
  await expect(pivot.getByRole("row", { name: /^EU/ })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Sales rows" })).toContainText("6 rows (filtered)");
  // By content: the first US row of the README (2025-01-05, US), not just six rows.
  const firstRow = page.getByRole("group", { name: "Sales rows" }).locator(".tabulator-row").nth(0).getByRole("gridcell");
  await expect(firstRow.nth(0)).toHaveText("2025-01-05");
  await expect(firstRow.nth(1)).toHaveText("US");
  await expect(tile(page, "Revenue by channel").getByRole("img")).toHaveAttribute("aria-label", /for Online is 0, 660,.*for Retail is 1, 750\.5\./s);
  await expect(tile(page, "Revenue vs target by region").getByRole("img")).toHaveAttribute("aria-label", /for EU is 0, 850,.*for US is 1, 1410\.5\./s); // region is excluded from its own bar
  const seen = await page.evaluate(() => window.__seen);
  const eu = {
    Revenue: /\$850\.00/,
    "Revenue by channel": /\b(360|490)\b/, // README: EU Online, EU Retail
    "Region × month": /\$300\.00/, // README: EU × 2025-02 and 2025-03; no US cell is 300
  };
  for (const [title, pattern] of Object.entries(eu)) for (const shown of seen[title]) expect(shown, title).not.toMatch(pattern);
  // The table keeps showing the unfiltered grid (EU and US) until US arrives; an EU result would show EU cells without US ones.
  for (const shown of seen["Sales rows"]) expect(/\bEU\b/.test(shown) && !/\bUS\b/.test(shown), shown).toBe(false);
  await page.evaluate(() => (window.__lag = 0));

  // Hash: selecting EU sets #region=EU; a fresh tab on that URL shows the README EU values on every value-bearing tile.
  await setFilter(page, "region", "EU");
  await expect(kpi).toHaveText("$850.00");
  expect(page.url()).toMatch(/#region=EU$/);
  const fresh = await page.context().newPage();
  await fresh.goto(page.url());
  await expect(tile(fresh, "Revenue").getByText("$850.00", { exact: true })).toBeVisible();
  await expect(tile(fresh, "Revenue vs target by region").getByRole("img")).toHaveAttribute("aria-label", /representing revenue\..*for EU is 0, 850.*representing target\..*for EU is 0, 800/s);
  await expect(tile(fresh, "Region × month").getByRole("row", { name: /^EU/ }).getByRole("cell").nth(1)).toHaveText("$300.00");
  await expect(fresh.getByRole("group", { name: "Sales rows" })).toContainText("6 rows (filtered)");
  const freshRow = fresh.getByRole("group", { name: "Sales rows" }).locator(".tabulator-row").nth(0).getByRole("gridcell");
  await expect(freshRow.nth(0)).toHaveText("2025-01-05");
  await expect(freshRow.nth(1)).toHaveText("EU");
  expect(errors).toEqual([]);
});
