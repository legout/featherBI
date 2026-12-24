// Spec 0007 acceptance 1–8, and the search field of §5, with the default shell: the hand acceptance
// fixture built with the real CLI and opened over file://. Values: fixtures/hand/README.md (EU 850.00, US 1,410.50, total
// 2,260.50, Online 1,020.00). The plain shell's turn at examples 1 and 2 (acceptance 9) is in shell.spec.mjs.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid"];

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "filters-multi-"));
  for (const file of ["sales.parquet", "targets.xlsx"]) fs.copyFileSync(`${root}fixtures/hand/${file}`, path.join(tmp, file));
  const yaml = fs.readFileSync(`${root}fixtures/hand/acceptance.yaml`, "utf8");
  for (const design of DESIGNS) fs.writeFileSync(path.join(tmp, `${design}.yaml`), `design: ${design}\n${yaml}`);
  // The hand sections as tabs, with a KPI that fails for EU over all channels; build's sample also selects one channel.
  const sections = fs.readFileSync(`${root}fixtures/hand/sections.yaml`, "utf8");
  expect(sections).toContain("\nlayout: tabs\n");
  fs.writeFileSync(path.join(tmp, "rounds.yaml"), `${sections.trimEnd()}\n      - { type: kpi, title: Breaks, sql: "SELECT (CASE WHEN COUNT(DISTINCT region) = 1 AND COUNT(DISTINCT channel) > 1 THEN 'x' ELSE '1' END)::INTEGER AS value FROM sales WHERE {{filters:sales}}" }\n`);
  fs.writeFileSync(path.join(tmp, "colons.yaml"), `title: Colon names
name: colon-names
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  "Sales: Region": {col: region}
  "Sales: Channel": {col: channel}
tiles:
  - { type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
`);
  fs.copyFileSync(`${root}examples/sensor-time-series/dashboard.yaml`, path.join(tmp, "sensor.yaml"));
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/sensor-time-series/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  fs.writeFileSync(path.join(tmp, "heatmap.yaml"), `title: Heatmap pairs
name: heatmap-pairs
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
  channel: {col: channel}
tiles:
  - { type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
  - type: echarts
    preset: heatmap
    title: Region × channel
    click: [region, channel]
    exclude: [region, channel]
    sql: "SELECT region AS x, channel AS y, SUM(revenue) AS value FROM sales WHERE {{filters:sales}} GROUP BY 1, 2 ORDER BY 1, 2"
`);
  fs.writeFileSync(path.join(tmp, "highlight.yaml"), `title: Highlight variants
name: highlight-variants
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
  channel: {col: channel}
tiles:
  - type: echarts
    preset: sankey
    title: Region to channel
    click: [region, channel]
    exclude: [region, channel]
    sql: "SELECT region AS source, channel AS target, SUM(revenue) AS value FROM sales WHERE {{filters:sales}} GROUP BY 1, 2 ORDER BY 1, 2"
  - { type: echarts, preset: line, title: Lines, click: region, exclude: [region], sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" }
  - { type: echarts, preset: area, title: Areas, click: region, exclude: [region], sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" }
`);
  fs.writeFileSync(path.join(tmp, "rows.yaml"), `title: Row clicks
name: row-clicks
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
tiles:
  - { type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
  - type: pivot
    title: Pivot regions
    click: region
    exclude: [region]
    sql: "SELECT region AS r, 'revenue' AS c, SUM(revenue) AS v FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: table
    title: SQL regions
    click: region
    exclude: [region]
    sql: "SELECT region, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
`);
  // Twelve codes, one row each, amount = its number: all 1 + 2 + … + 12 = 78; c10 + c11 + c12 = 33; c10 + c11 = 21.
  fs.writeFileSync(path.join(tmp, "codes.yaml"), `title: Codes
name: codes
sources:
  t:
    read: "(SELECT 'c' || lpad(i::VARCHAR, 2, '0') AS code, i AS amount FROM range(1, 13) r(i))"
dims:
  code: {col: code}
tiles:
  - { type: kpi, title: Amount, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}" }
`);
  // A numeric dimension whose chart writes its categories as text, and a dimension named like a member of every object.
  // Two rows: id 7 has 10, id 8 has 20, together 30.
  fs.writeFileSync(path.join(tmp, "teams.yaml"), `title: Teams
name: teams
sources:
  t:
    read: "(VALUES (7, 10, 'Ferrari'), (8, 20, 'McLaren')) v(id, points, constructor)"
dims:
  id: {col: id}
  constructor: {col: constructor}
tiles:
  - { type: kpi, title: Points, sql: "SELECT SUM(points) AS value FROM t WHERE {{filters:t}}" }
  - { type: echarts, preset: bar, title: Points by id, click: id, exclude: [id], sql: "SELECT id::VARCHAR AS x, points AS y FROM t WHERE {{filters:t}} ORDER BY 1" }
`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const revenueIs = (page, amount) => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
const chips = page => page.getByLabel("Active filters").locator(":scope > *");
const hash = page => new URL(page.url()).hash;
const status = page => page.getByRole("status"); // the status region (spec 0011 §3)

// A real mouse click on the revenue bar of a region (20 px left of the pair's middle), with the modifier key held.
async function clickRevenueBar(page, region, modifier) {
  const chart = tile(page, "Revenue vs target by region");
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  const img = chart.getByRole("img");
  await expect(img).toHaveAttribute("aria-label", /for US is 1, 1,?410\.5/); // the chart excludes `region`: both bars stay
  await img.scrollIntoViewIfNeeded();
  const at = await img.evaluate(async (node, region) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [region, 400]);
    return { x: box.x + x - 20, y: box.y + y };
  }, region);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.click(at.x, at.y);
  if (modifier) await page.keyboard.up(modifier);
}

// The control is one piece of shell code; design.spec checks it in every design, at desktop width and at 320 px.
test(`control: EU and US checked, their chips, the US chip removed`, async ({ page }) => {
  const design = "classic-bi";
    const errors = watch(page);
    await page.goto(built(design));
    await revenueIs(page, "$2,260.50");
    const region = filterButton(page, "region");
    await expect(region).toHaveText("All");
    await expect(status(page)).toHaveText(""); // empty after the first load
    await region.click();
    await expect(region).toHaveAttribute("aria-expanded", "true");
    const list = page.getByRole("listbox", { name: "region", exact: true });
    await expect(list.getByRole("option")).toHaveText(["EU", "US"]);
    await expect(page.getByRole("searchbox", { name: "Search region" })).toHaveCount(0); // two options: no search field (a table has its own)
    await list.getByRole("option", { name: "EU" }).click();
    await revenueIs(page, "$850.00");
    await expect(status(page)).toHaveText("Filters applied: region EU.");
    await expect(list).toBeVisible(); // the popover stays open for the next value
    await list.getByRole("option", { name: "US" }).click();
    await revenueIs(page, "$2,260.50");
    await expect(status(page)).toHaveText("Filters applied: region EU, US.");
    await expect(list.getByRole("option", { selected: true })).toHaveText(["EU", "US"]);
    await expect(region).toHaveText("EU, US");
    await expect(chips(page)).toHaveText(["region: EU×", "region: US×"]);
    expect(hash(page)).toBe("#region=EU&region=US");
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "Remove region: US" }).click();
    await revenueIs(page, "$850.00");
    await expect(region).toHaveText("EU");
    await expect(chips(page)).toHaveText(["region: EU×"]);
    expect(hash(page)).toBe("#region=EU");
    await expect(status(page)).toHaveText("Filters applied: region EU.");
    // Reset clears every set.
    await setFilter(page, "channel", "Online", "Retail");
    await expect(chips(page)).toHaveCount(3);
    await expect(status(page)).toHaveText("Filters applied: region EU; channel Online, Retail.");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await revenueIs(page, "$2,260.50");
    await expect(chips(page)).toHaveCount(0);
    await expect(region).toHaveText("All");
    expect(hash(page)).toBe("");
    await expect(status(page)).toHaveText("Filters reset.");
    // The last chip removed by its own button reads as Reset does.
    await setFilter(page, "region", "EU");
    await expect(status(page)).toHaveText("Filters applied: region EU.");
    await page.getByRole("button", { name: "Remove region: EU" }).click();
    await revenueIs(page, "$2,260.50");
    await expect(status(page)).toHaveText("Filters reset.");
    expect(errors).toEqual([]);
  });

test("status region: a tab opened with unchanged filters adds no sentence, and a failing tile still shows an alert", async ({ page }) => {
  await page.goto(built("rounds"));
  await revenueIs(page, "$2,260.50");
  await expect(status(page)).toHaveText("");
  // Every sentence the region is given from here on, in order.
  await status(page).evaluate(region => {
    window.__said = [];
    new MutationObserver(() => window.__said.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
  });
  const tab = name => page.getByRole("tab", { name, exact: true });
  await tab("Detail").click();
  await expect(tile(page, "Orders").getByText("12", { exact: true })).toBeVisible(); // README: 12 rows
  await expect(page.getByRole("alert")).toHaveCount(0);
  await setFilter(page, "region", "EU");
  await expect(tile(page, "Orders").getByText("6", { exact: true })).toBeVisible(); // README: EU, 6 rows
  await expect(status(page)).toHaveText("Filters applied: region EU.");
  // In the tile, with the engine's first line (#437).
  await expect(tile(page, "Breaks").getByRole("alert")).toHaveText("Tile “Breaks” could not be computed. Change the filters or reload the page. If that does not help, send this message to the dashboard's author: Conversion Error: Could not convert string 'x' to INT32");
  await expect(page.getByRole("alert")).toHaveCount(1);
  await tab("Overview").click();
  await revenueIs(page, "$850.00");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  await expect(status(page)).toHaveText("Filters reset.");
  expect(await page.evaluate(() => window.__said)).toEqual(["Filters applied: region EU.", "Filters reset."]);

  // Authored names stay structured: a colon in a name is not the separator before its value.
  await page.goto(built("colons"));
  await setFilter(page, "Sales: Region", "EU");
  await setFilter(page, "Sales: Channel", "Online");
  await revenueIs(page, "$360.00");
  await expect(status(page)).toHaveText("Filters applied: Sales: Region EU; Sales: Channel Online.");
});

// #437: a statement that passes the build and fails in the browser. The tile says so itself, where the reader looks for
// its figures: what happened, what the reader can do, and the engine's first line. Every tile type, on the first run and
// after a change, announced once, and gone when the next run succeeds. `growth` 50 is the failing state.
test("a tile whose statement fails in the browser says so inside the tile, once, and recovers", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(tmp, "failing-"));
  fs.copyFileSync(path.join(tmp, "sales.parquet"), path.join(dir, "sales.parquet"));
  const n = "CASE WHEN {{param:growth}} = 50 THEN error('boom') ELSE 1 END";
  fs.writeFileSync(path.join(dir, "tile.mjs"), "export const manifest = {customTile: 1};\nexport function mount(host) { const p = host.appendChild(document.createElement('p')); return {update({results}) { p.textContent = 'own ' + results.q.rows.length; }}; }\n");
  fs.writeFileSync(path.join(dir, "failing.yaml"), `title: Failing
name: failing
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: kpi, title: Figure, sql: "SELECT ${n} AS value"}
  - {type: table, title: Rows, sql: "SELECT region, ${n} AS n FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"}
  - {type: pivot, title: Cross, sql: "SELECT region AS r, 'all' AS c, ${n} AS v FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"}
  - {type: echarts, preset: bar, title: Bars, sql: "SELECT region AS x, ${n} AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"}
  - {type: text, title: Words, values: {n: {sql: "SELECT ${n} AS value"}}, markdown: "Count {{value:n}}."}
  - type: vega
    title: Marks
    sql: "SELECT region, ${n} AS n FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
    spec: {mark: bar, encoding: {x: {field: region, type: nominal}, y: {field: n, type: quantitative}}}
  - {type: custom, title: Own, entry: ./tile.mjs, queries: {q: "SELECT ${n} AS n"}}
`);
  // The issue's statement: the page's engine has no TIMESTAMPTZ arithmetic, the build's has.
  const zoned = "SELECT TIMESTAMPTZ '2025-01-05 09:00:00+02' + i * INTERVAL '1 hour' AS v FROM range(3) t(i)";
  // Its author wrote these two texts before the engine's line was shown: they have no place for it, and need none.
  fs.writeFileSync(path.join(dir, "zoned.yaml"), `title: Zoned
name: zoned
labels:
  tileFailed: "{name} is broken, ask Ada."
  tileQueryFailed: "{name} is broken at {query}, ask Ada."
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales"}
  - {type: kpi, title: Figure, sql: "SELECT max(v) AS value FROM (${zoned})"}
  - {type: table, title: Rows, sql: "${zoned}"}
  - {type: custom, title: Own, entry: ./tile.mjs, queries: {q: "${zoned}"}}
`);
  for (const name of ["failing", "zoned"]) execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--offline", "--out", `${name}.html`]), { cwd: dir, stdio: "pipe" });
  const url = name => pathToFileURL(path.join(dir, `${name}.html`)).href;
  const titles = ["Figure", "Rows", "Cross", "Bars", "Words", "Marks", "Own"];
  const any = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}(?: ·|$)`) }); // a table's title carries its row count
  const advice = " could not be computed. Change the filters or reload the page. If that does not help, send this message to the dashboard's author: ";
  const said = title => `Tile “${title}”${title === "Own" ? ", query “q”" : ""}${advice}Invalid Input Error: boom`;
  const failed = async () => {
    for (const title of titles) await expect(any(page, title).getByRole("alert"), title).toHaveText(said(title));
    await expect(page.getByRole("alert")).toHaveCount(titles.length); // each in its tile, none at the top of the page
  };
  const works = async (regions = 2) => {
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(any(page, "Figure").getByText("1", { exact: true })).toBeVisible();
    await expect(any(page, "Rows").locator("tbody tr")).toHaveCount(regions);
    await expect(any(page, "Cross").getByRole("row", { name: /^EU/ })).toBeVisible();
    await expect(any(page, "Words")).toContainText("Count 1.");
    await expect(any(page, "Own")).toContainText("own 1");
  };
  const growth = page.getByRole("spinbutton", { name: "Growth", exact: true });
  const set = async value => {
    await growth.fill(value);
    await growth.press("Tab");
  };

  // After a change: all seven fail, then recover.
  await page.goto(url("failing"));
  await revenueIs(page, "$2,260.50");
  await works();
  await set("50");
  await failed();
  // The message stays in view of its tile: inside the tile's box, with room to read it.
  for (const title of titles) {
    const [box, alert] = [await any(page, title).boundingBox(), await any(page, title).getByRole("alert").boundingBox()];
    expect(alert.x >= box.x && alert.y >= box.y && alert.x + alert.width <= box.x + box.width + 0.5 && alert.y + alert.height <= box.y + box.height + 0.5, `${title} alert inside its tile`).toBe(true);
  }
  // Announced once: another failing run under other filters leaves every alert node and its text untouched.
  await page.evaluate(() => {
    window.__alerts = 0;
    new MutationObserver(records => (window.__alerts += records.filter(r => [r.target, ...r.addedNodes, ...r.removedNodes].some(node => (node.nodeType === 1 ? node : node.parentElement)?.closest("[role=alert]"))).length)).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  for (const title of titles) await expect(any(page, title)).not.toHaveAttribute("aria-busy", "true");
  await failed();
  expect(await page.evaluate(() => window.__alerts)).toBe(0);
  await set("20");
  await works(1); // EU alone is still selected

  // On the first run, and a later good run clears it.
  await page.goto(`${url("failing")}#p.growth=50`);
  await page.reload();
  await revenueIs(page, "$2,260.50");
  await failed();
  await set("20");
  await works();

  // The issue's statement on the first run: the table, the KPI and the custom tile each carry the engine's line, after
  // the author's own words.
  await page.goto(url("zoned"));
  await revenueIs(page, "$2,260.50");
  for (const [title, own] of [["Figure", "Figure is broken, ask Ada."], ["Rows", "Rows is broken, ask Ada."], ["Own", "Own is broken at q, ask Ada."]]) {
    await expect(any(page, title).getByRole("alert")).toHaveText(new RegExp(`^${own.replace(/[.]/g, "\\.")} Binder Error: No function matches .*TIMESTAMP WITH TIME ZONE, INTERVAL.*$`));
  }
});

test("chart clicks: a plain click replaces or clears, Ctrl+click and Cmd+click toggle", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("classic-bi"));
  await revenueIs(page, "$2,260.50");
  await clickRevenueBar(page, "EU");
  await revenueIs(page, "$850.00");
  await clickRevenueBar(page, "US", "ControlOrMeta"); // Ctrl; on macOS Ctrl+click opens the context menu, so Cmd there
  await revenueIs(page, "$2,260.50");
  await expect(chips(page)).toHaveText(["region: EU×", "region: US×"]);
  expect(hash(page)).toBe("#region=EU&region=US");
  await clickRevenueBar(page, "EU", "Meta"); // Cmd
  await revenueIs(page, "$1,410.50");
  await expect(chips(page)).toHaveText(["region: US×"]);
  await clickRevenueBar(page, "US"); // the only selection: All
  await revenueIs(page, "$2,260.50");
  await expect(chips(page)).toHaveCount(0);
  expect(hash(page)).toBe("");
  // A plain click replaces a set of several values with the clicked one.
  await setFilter(page, "region", "EU", "US");
  await expect(chips(page)).toHaveCount(2);
  await clickRevenueBar(page, "US");
  await revenueIs(page, "$1,410.50");
  await expect(chips(page)).toHaveText(["region: US×"]);
  expect(errors).toEqual([]);
});

// examples/selection: x = channel, color = region (the series). Legend entries are canvas text, so a click lands on the entry's pixels.
test("bound legend: plain click filters, Ctrl toggles, Alt only hides; Shift on a bar adds; Reset clears the marks", async ({ page }) => {
  const errors = watch(page);
  const dir = path.join(tmp, "selection");
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["make.sql", "dashboard.yaml"]) fs.copyFileSync(`${root}examples/selection/${file}`, path.join(dir, file));
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql"), "utf8"), stdio: "pipe" });
  const out = path.join(dir, "selection.html");
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", out]), { cwd: dir, stdio: "pipe" });
  await page.goto(pathToFileURL(out).href);
  const img = tile(page, "Revenue by channel").getByRole("img");
  await expect(page.getByText("$2,260.50", { exact: true })).toBeVisible();
  const at = (kind, name) =>
    img.evaluate(async (node, [kind, name]) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const chart = (await import(charts.url)).getInstanceByDom(node);
      const box = node.getBoundingClientRect();
      if (kind === "bar") {
        const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [name, 100]);
        return { x: box.x + x - 20, y: box.y + y };
      }
      const text = chart.getZr().storage.getDisplayList().find(e => e.style?.text === name);
      const r = text.getBoundingRect().clone();
      r.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
      return { x: box.x + r.x + r.width / 2, y: box.y + r.y + r.height / 2 };
    }, [kind, name]);
  const click = async (kind, name, modifier) => {
    const p = await at(kind, name);
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.click(p.x, p.y);
    if (modifier) await page.keyboard.up(modifier);
  };
  const shown = () => img.evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().legend[0].selected;
  });
  await click("bar", "Online");
  await revenueIs(page, "$1,020.00");
  expect(hash(page)).toBe("#channel=Online");
  await click("legend", "EU");
  await revenueIs(page, "$360.00");
  expect(hash(page)).toBe("#channel=Online&region=EU");
  await click("legend", "EU"); // a repeated plain legend click keeps the singleton (replace, not clear)
  await revenueIs(page, "$360.00");
  expect(hash(page)).toBe("#channel=Online&region=EU");
  await click("legend", "US", "Alt");
  await expect.poll(shown).toEqual({ EU: true, US: false });
  await revenueIs(page, "$360.00");
  expect(hash(page)).toBe("#channel=Online&region=EU");
  await click("bar", "Retail", "Shift"); // adds
  await revenueIs(page, "$850.00");
  expect(hash(page)).toBe("#channel=Online&channel=Retail&region=EU");
  expect(await shown()).toEqual({ EU: true, US: false }); // the local hide survives the refresh
  await click("legend", "US", "ControlOrMeta"); // toggles US into the set (still hidden here)
  expect(hash(page)).toBe("#channel=Online&channel=Retail&region=EU&region=US");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});

// Spec 0013 acceptance 1 and 2 (span part): real drags over examples/selection's bar and daily line.
test("axis span: a drag across both channel bars keeps $2,260.50; February on the daily line gives $790.00 and dims the other days", async ({ page }) => {
  const errors = watch(page);
  const dir = path.join(tmp, "selection-span");
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["make.sql", "dashboard.yaml"]) fs.copyFileSync(`${root}examples/selection/${file}`, path.join(dir, file));
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql"), "utf8"), stdio: "pipe" });
  const out = path.join(dir, "selection.html");
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", out]), { cwd: dir, stdio: "pipe" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(pathToFileURL(out).href);
  await expect(page.getByText("$2,260.50", { exact: true })).toBeVisible();
  const drag = async (title, from, to, pad) => {
    const chart = tile(page, title);
    await chart.scrollIntoViewIfNeeded();
    const [a, b] = await chart.getByRole("img").evaluate(async (node, points) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const box = node.getBoundingClientRect();
      return points.map(point => echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point)).map(([x, y]) => ({ x: box.x + x, y: box.y + y }));
    }, [from, to]);
    await page.mouse.move(a.x - pad, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x + pad, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await drag("Revenue by channel", ["Online", 100], ["Retail", 100], 10);
  await revenueIs(page, "$2,260.50");
  await expect(chips(page)).toHaveText(["channel: Online×", "channel: Retail×"]);
  expect(hash(page)).toBe("#channel=Online&channel=Retail");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  // Noon on 1 and 28 February: the time axis rounds the drag to whole days (inclusive dates).
  await drag("Daily revenue", [Date.UTC(2025, 1, 1, 12), 100], [Date.UTC(2025, 1, 28, 12), 100], 0);
  await revenueIs(page, "$790.00");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
  expect(hash(page)).toBe("#date=2025-02-01..2025-02-28");
  // The line keeps all six days; the four outside February are dimmed.
  const opacities = await tile(page, "Daily revenue").getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    return (await import(charts.url)).getInstanceByDom(node).getOption().series[0].data.map(d => d.itemStyle?.opacity ?? 1);
  });
  expect(opacities).toEqual([0.25, 0.25, 1, 1, 0.25, 0.25]);
  expect(errors).toEqual([]);
});

test("selection highlight: a chart excluding its own dimension dims only unselected elements, and clearing restores all", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("classic-bi"));
  const barAlpha = async region => {
    const chart = tile(page, "Revenue vs target by region");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    return chart.getByRole("img").evaluate(async (node, region) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [region, 400]);
      const canvas = node.querySelector("canvas");
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      return canvas.getContext("2d").getImageData(Math.round((x - 20) * scale), Math.round(y * scale), 1, 1).data[3];
    }, region);
  };
  await expect.poll(() => barAlpha("EU")).toBe(255);
  await expect.poll(() => barAlpha("US")).toBe(255);
  await setFilter(page, "region", "EU");
  await expect.poll(() => barAlpha("EU")).toBe(255);
  await expect.poll(() => barAlpha("US")).toBeLessThan(255);
  await page.getByRole("button", { name: "Remove region: EU" }).click();
  await expect.poll(() => barAlpha("EU")).toBe(255);
  await expect.poll(() => barAlpha("US")).toBe(255);

  await page.goto(built("highlight"));
  const pointAlpha = async (title, region, value) => {
    const chart = tile(page, title);
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    return chart.getByRole("img").evaluate(async (node, point) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
      const canvas = node.querySelector("canvas");
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      return canvas.getContext("2d").getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3];
    }, [region, value]);
  };
  const linkAt = async index => {
    const chart = tile(page, "Region to channel");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    return chart.getByRole("img").evaluate(async (node, index) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const chart = echarts.getInstanceByDom(node);
      const edge = chart.getModel().getSeriesByIndex(0).getGraph().getEdgeByIndex(index);
      const source = edge.node1.getLayout();
      const target = edge.node2.getLayout();
      const { dy, sy, ty } = edge.getLayout();
      const x = (source.x + source.dx + target.x) / 2; // default curvature puts both control points here
      const y = (source.y + sy + target.y + ty + dy) / 2;
      const canvas = node.querySelector("canvas");
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      const alpha = canvas.getContext("2d").getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3];
      const box = node.getBoundingClientRect();
      return { x: box.x + x, y: box.y + y, alpha };
    }, index);
  };
  await expect.poll(async () => (await linkAt(0)).alpha).toBeGreaterThan(0); // SQL order: EU→Online
  await expect.poll(async () => (await linkAt(1)).alpha).toBeGreaterThan(0); // EU→Retail
  const selectedLink = await linkAt(0);
  const otherLink = await linkAt(1);
  await tile(page, "Region to channel").getByRole("img").scrollIntoViewIfNeeded();
  await page.mouse.click(selectedLink.x, selectedLink.y);
  await expect(chips(page)).toHaveText(["region: EU×", "channel: Online×"]);
  expect(hash(page)).toBe("#region=EU&channel=Online");
  await expect.poll(async () => (await linkAt(0)).alpha).toBe(selectedLink.alpha);
  for (const title of ["Lines", "Areas"]) {
    await expect.poll(() => pointAlpha(title, "EU", 360)).toBe(255);
    await expect.poll(() => pointAlpha(title, "US", 660)).toBeLessThan(255);
  }
  await expect.poll(async () => (await linkAt(1)).alpha).toBeLessThan(otherLink.alpha);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(async () => (await linkAt(0)).alpha).toBe(selectedLink.alpha);
  await expect.poll(async () => (await linkAt(1)).alpha).toBe(otherLink.alpha);
  for (const title of ["Lines", "Areas"]) {
    await expect.poll(() => pointAlpha(title, "EU", 850)).toBe(255);
    await expect.poll(() => pointAlpha(title, "US", 1410.5)).toBe(255);
  }
  expect(errors).toEqual([]);
});

test("heatmap: a plain click sets a pair and Ctrl+click on another cell adds its values to both sets", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("heatmap"));
  const clickCell = async (x, y, modifier) => {
    const chart = tile(page, "Region × channel");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    const at = await chart.getByRole("img").evaluate(async (node, point) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const box = node.getBoundingClientRect();
      const [px, py] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
      return { x: box.x + px, y: box.y + py };
    }, [x, y]);
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.click(at.x, at.y);
    if (modifier) await page.keyboard.up(modifier);
  };
  await clickCell("EU", "Online");
  await revenueIs(page, "$360.00"); // hand README: EU Online = 100 + 120 + 140
  await expect(chips(page)).toHaveText(["region: EU×", "channel: Online×"]);
  await clickCell("US", "Retail", "ControlOrMeta");
  await revenueIs(page, "$2,260.50"); // both values of each dimension are now selected
  await expect(chips(page)).toHaveText(["region: EU×", "region: US×", "channel: Online×", "channel: Retail×"]);
  expect(hash(page)).toBe("#region=EU&region=US&channel=Online&channel=Retail");
  expect(errors).toEqual([]);
});

test("a chart key written as text selects the dimension's own option, which its chip removes; a dimension may be named constructor", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("teams"));
  const pointsAre = text => expect(tile(page, "Points").getByText(text, { exact: true })).toBeVisible();
  await pointsAre("30");
  const chart = tile(page, "Points by id");
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await expect(chart.getByRole("img")).toHaveAttribute("aria-label", /for 8 is 1, 20/);
  // The bar of id 7 at half its height, clicked once it is drawn there.
  const bar = () => chart.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, ["7", 5]);
    const canvas = node.querySelector("canvas");
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    return { x: box.x + x, y: box.y + y, alpha: canvas.getContext("2d").getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3] };
  });
  await expect.poll(async () => (await bar()).alpha).toBe(255);
  const at = await bar();
  await page.mouse.click(at.x, at.y);
  await pointsAre("10");
  await expect(filterButton(page, "id")).toHaveText("7");
  expect(hash(page)).toBe("#id=7");
  await page.getByRole("button", { name: "Remove id: 7" }).click();
  await pointsAre("30");
  await expect(chips(page)).toHaveCount(0);
  await expect(filterButton(page, "id")).toHaveText("All");
  expect(hash(page)).toBe("");
  // A dimension named like a member of every object: no selection reads All, and a link from before sets applies.
  await expect(filterButton(page, "constructor")).toHaveText("All");
  await page.goto(`${built("teams")}#constructor=McLaren`);
  await pointsAre("20");
  await expect(filterButton(page, "constructor")).toHaveText("McLaren");
  await page.getByRole("button", { name: "Remove constructor: McLaren" }).click();
  await pointsAre("30");
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});

// A link with a set and an unknown value: the rule is parseHash's (filters.test); this proves the page applies it on open.
test("link: a set applies value by value and an unknown value is ignored", async ({ page }) => {
  const errors = watch(page);
  await page.goto(`${built("classic-bi")}#region=EU&region=US&region=XX&channel=Online`);
  await revenueIs(page, "$1,020.00"); // README: Online, both regions
  await expect(filterButton(page, "region")).toHaveText("EU, US");
  await expect(filterButton(page, "channel")).toHaveText("Online");
  await expect(chips(page)).toHaveText(["region: EU×", "region: US×", "channel: Online×"]);
  expect(errors).toEqual([]);
});

test("pivot rows: modified clicks and Enter toggle without touching the other value", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("rows"));
  const pivot = tile(page, "Pivot regions");
  const pivotRow = region => pivot.getByRole("button", { name: region, exact: true });
  await pivotRow("EU").press("Enter");
  await revenueIs(page, "$850.00");
  await pivotRow("US").click({ modifiers: ["ControlOrMeta"] });
  await revenueIs(page, "$2,260.50");
  await pivotRow("EU").press("Meta+Enter");
  await revenueIs(page, "$1,410.50");
  await pivotRow("EU").press("Control+Enter");
  await revenueIs(page, "$2,260.50");
  await expect(chips(page)).toHaveText(["region: EU×", "region: US×"]);
  expect(hash(page)).toBe("#region=EU&region=US");
  expect(errors).toEqual([]);
});

test("SQL-table rows: modified clicks and Enter toggle without touching the other value", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("rows"));
  const table = page.getByRole("group", { name: /^SQL regions/ }); // the grid appends its row count to the title
  const cell = region => table.locator("table tbody tr").filter({ has: page.getByRole("cell", { name: region, exact: true }) });
  await cell("EU").press("Enter");
  await revenueIs(page, "$850.00");
  await cell("US").click({ modifiers: ["ControlOrMeta"] });
  await revenueIs(page, "$2,260.50");
  await cell("EU").press("Meta+Enter");
  await revenueIs(page, "$1,410.50");
  await cell("EU").press("Control+Enter");
  await revenueIs(page, "$2,260.50");
  await expect(chips(page)).toHaveText(["region: EU×", "region: US×"]);
  expect(hash(page)).toBe("#region=EU&region=US");
  expect(errors).toEqual([]);
});

test("sensor S1 and S2: the reading count and average hand-derived from the generator", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("sensor"));
  await setFilter(page, "sensor", "S1", "S2");
  await expect(tile(page, "Readings").getByText("2,880", { exact: true })).toBeVisible();
  await expect(tile(page, "Average °C").getByText("23.45", { exact: true })).toBeVisible();
  expect(hash(page)).toBe("#sensor=S1&sensor=S2");
  expect(errors).toEqual([]);
});

test("keyboard: the control opens, moves, toggles and closes by keys, and focus returns to its button", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("classic-bi"));
  await revenueIs(page, "$2,260.50");
  const region = filterButton(page, "region");
  const list = page.getByRole("listbox", { name: "region", exact: true });
  const option = name => list.getByRole("option", { name, exact: true });
  await region.focus();
  await page.keyboard.press("Enter");
  await expect(option("EU")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option("US")).toBeFocused();
  await page.keyboard.press("Space");
  await revenueIs(page, "$1,410.50");
  await expect(option("US")).toHaveAttribute("aria-selected", "true");
  await expect(option("US")).toBeFocused(); // a toggle keeps the place in the list
  await page.keyboard.press("ArrowUp");
  await expect(option("EU")).toBeFocused();
  await page.keyboard.press("Space");
  await revenueIs(page, "$2,260.50");
  await page.keyboard.press("Space"); // and off again
  await revenueIs(page, "$1,410.50");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(region).toBeFocused();
  await expect(region).toHaveAttribute("aria-expanded", "false");
  await expect(region).toHaveText("US");
  // The value's chip is a button in the Tab order.
  const remove = page.getByRole("button", { name: "Remove region: US" });
  await remove.focus();
  await page.keyboard.press("Enter");
  await revenueIs(page, "$2,260.50");
  expect(errors).toEqual([]);
});

test("more than 10 options: search narrows the list, Select all and Clear, three values read as a count", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("codes"));
  const amountIs = text => expect(tile(page, "Amount").getByText(text, { exact: true })).toBeVisible();
  await amountIs("78");
  const code = filterButton(page, "code");
  await code.click();
  const list = page.getByRole("listbox", { name: "code", exact: true });
  const search = page.getByRole("searchbox", { name: "Search code" });
  await expect(search).toBeFocused();
  await expect(list.getByRole("option")).toHaveCount(12);
  await search.fill("C1"); // any case
  await expect(list.getByRole("option")).toHaveText(["c10", "c11", "c12"]);
  await page.keyboard.press("ArrowDown"); // from the search field into the list
  await expect(list.getByRole("option", { name: "c10" })).toBeFocused();
  await page.getByRole("button", { name: "Select all", exact: true }).click(); // the options shown
  await amountIs("33");
  await expect(code).toHaveText("3 selected");
  expect(hash(page)).toBe("#code=c10&code=c11&code=c12");
  await search.fill("zz");
  await expect(list.getByRole("option")).toHaveCount(0);
  await expect(page.getByText("No matching values")).toBeVisible();
  await search.fill("");
  await expect(list.getByRole("option")).toHaveCount(12);
  await list.getByRole("option", { name: "c12" }).click();
  await amountIs("21");
  await expect(code).toHaveText("c10, c11");
  await page.keyboard.press("Escape");
  await code.click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await amountIs("78");
  await expect(code).toHaveText("All");
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});
