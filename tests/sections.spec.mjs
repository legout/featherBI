// Spec 0005 §5, acceptance 7 (tabs) and 8 (stack): fixtures/hand/sections.yaml, built with the real CLI and opened over file://.
// Expected values are the hand totals of fixtures/hand/README.md (EU: revenue 850.00, 6 rows, Online 360.00, Retail 490.00).
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// The fixture with the given layout, built next to a copy of the hand fixture's sales rows. -> the page's URL
function built(tmp, layout) {
  const dir = path.join(tmp, layout);
  const url = pathToFileURL(path.join(dir, "dist/hand-sections.html")).href;
  if (fs.existsSync(dir)) return url; // built by an earlier test of this run
  fs.mkdirSync(dir);
  fs.copyFileSync(root + "fixtures/hand/sales.parquet", path.join(dir, "sales.parquet"));
  const yaml = fs.readFileSync(root + "fixtures/hand/sections.yaml", "utf8");
  expect(yaml).toContain("\nlayout: tabs\n");
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), yaml.replace("\nlayout: tabs\n", `\nlayout: ${layout}\n`));
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: dir, stdio: "pipe" });
  return url;
}
let tmp;
test.beforeAll(() => void (tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sections-"))));
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) }); // a table title also carries its row count
const kpi = (page, title) => tile(page, title).locator(".stat-value");
const rows = async (page, ...expected) => {
  const table = tile(page, "Revenue by channel");
  for (const [i, row] of expected.entries()) await expect(table.locator(".tabulator-row").nth(i).getByRole("gridcell")).toHaveText(row);
};
// The SQL text of every statement the page sent to the engine worker so far (no product hook: the page's own messages).
const queried = page => page.evaluate(() => window.__sql.join("\n"));
const status = page => page.getByRole("status");
const TAB_1 = "SUM(revenue) AS value"; // only the Revenue KPI of "Overview" runs this
const TAB_2 = /COUNT\(\*\)|SELECT channel/; // the Orders KPI and the table of "Detail"

test("tabs: only the open tab queries; a filter applies in the tab opened next; the hash carries the tab; arrow, Home and End switch tabs", async ({ page, context }) => {
  const url = built(tmp, "tabs");
  await context.addInitScript(() => {
    window.__sql = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      const [message] = args;
      const sql = typeof message?.type === "string" && Array.isArray(message.data) ? message.data.filter(part => typeof part === "string") : [];
      // `__break`: the text of a statement that is sent as invalid SQL, so its query fails in the engine.
      if (window.__break && sql.some(text => text.includes(window.__break))) message.data = message.data.map(part => (typeof part === "string" && part.includes(window.__break) ? "SELEC broken" : part));
      window.__sql.push(...sql);
      // A slow engine: "all" holds every message, "tiles" everything from the first tile query on, and "queries"
      // only SQL (its cleanup can finish). `__release()` sends in order; a count releases only that many, keeping the hold.
      const query = sql.some(text => text.includes("FROM sales WHERE"));
      if (window.__hold === "all" || (window.__hold === "tiles" && (held.length || query)) || (window.__hold === "queries" && query)) return void held.push([this, args]);
      return post.apply(this, args);
    };
    const held = [];
    window.__pending = () => held.length;
    window.__release = count => {
      if (count == null) window.__hold = null;
      for (const [worker, args] of held.splice(0, count ?? held.length)) post.apply(worker, args);
    };
  });
  const errors = watch(page);
  await page.goto(url);
  const tab = name => page.getByRole("tablist").getByRole("tab", { name, exact: true });

  // On load the first tab is open and only its tiles have queried.
  await expect(page.getByRole("tab")).toHaveText(["Overview", "Detail"]);
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Detail")).toHaveAttribute("aria-selected", "false");
  await expect(kpi(page, "Revenue")).toHaveText("$2,260.50");
  await expect(tile(page, "Revenue by region")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
  await expect(tile(page, "Orders")).toBeHidden();
  expect(await queried(page)).toContain(TAB_1);
  expect(await queried(page)).not.toMatch(TAB_2);

  // EU in the filter bar, then tab 2: it shows EU values, and it has not queried before it opened.
  await setFilter(page, "region", "EU");
  await expect(kpi(page, "Revenue")).toHaveText("$850.00");
  expect(page.url()).toMatch(/#region=EU$/);
  expect(await queried(page)).not.toMatch(TAB_2);
  await tab("Detail").click();
  await expect(tab("Detail")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("tabpanel", { name: "Detail" })).toBeVisible();
  await expect(kpi(page, "Orders")).toHaveText("6");
  await rows(page, ["Online", "360.00"], ["Retail", "490.00"]);
  await expect(tile(page, "Revenue")).toBeHidden();
  expect(page.url()).toMatch(/#region=EU&tab=2$/);

  // The same URL in a fresh page opens tab 2 with EU, and tab 1 does not query there.
  const fresh = await context.newPage();
  const freshErrors = watch(fresh);
  await fresh.goto(page.url());
  await expect(fresh.getByRole("tab", { name: "Detail" })).toHaveAttribute("aria-selected", "true");
  await expect(filterButton(fresh, "region")).toHaveText("EU");
  await expect(kpi(fresh, "Orders")).toHaveText("6");
  await rows(fresh, ["Online", "360.00"], ["Retail", "490.00"]);
  expect(await queried(fresh)).not.toContain(TAB_1);
  expect(fresh.url()).toMatch(/#region=EU&tab=2$/);
  expect(freshErrors).toEqual([]);

  // While the engine starts the tabs already work: the open tab is in the URL at once, and a fragment navigation applies
  // and is not overwritten by the first queries.
  const slow = await context.newPage();
  const slowErrors = watch(slow);
  await slow.addInitScript(() => (window.__hold = "all"));
  await slow.goto(url, { waitUntil: "commit" });
  const slowTab = name => slow.getByRole("tab", { name, exact: true });
  await slowTab("Detail").click();
  await expect(slowTab("Detail")).toHaveAttribute("aria-selected", "true");
  expect(slow.url()).toMatch(/#tab=2$/);
  await slow.evaluate(() => (location.hash = "#region=US"));
  await expect(slowTab("Overview")).toHaveAttribute("aria-selected", "true");
  expect(await queried(slow)).not.toContain(TAB_1); // the engine has not answered anything yet
  await slow.evaluate(() => window.__release());
  await expect(kpi(slow, "Revenue")).toHaveText("$1,410.50"); // README: US
  await expect(filterButton(slow, "region")).toHaveText("US");
  expect(slow.url()).toMatch(/#region=US$/);

  // A tab closed while its queries are still running starts no further query: US → Online queues a second pass of
  // "Overview", which is closed before the first pass ends. Reopening it queries for the filters of that moment.
  const passes = async () => (await queried(slow)).split(TAB_1).length - 1;
  const before = await passes();
  await slow.evaluate(() => (window.__hold = "tiles"));
  await setFilter(slow, "region", "EU");
  await setFilter(slow, "channel", "Online");
  await slowTab("Detail").click();
  expect(await passes()).toBe(before + 1); // the EU pass, held; the Online pass waits behind it
  await slow.evaluate(() => window.__release());
  await expect(kpi(slow, "Orders")).toHaveText("3"); // README: EU Online, 3 rows
  await rows(slow, ["Online", "360.00"]);
  await slow.waitForTimeout(1000); // the held pass has ended by now; a queued one would have started
  expect(await passes()).toBe(before + 1);
  await slowTab("Overview").click();
  await expect(kpi(slow, "Revenue")).toHaveText("$360.00");
  expect(await passes()).toBe(before + 2);
  expect(slow.url()).toMatch(/#region=EU&channel=Online$/);

  // A viewer can change a filter while the first query is held; only that initial invocation is silent, not this update.
  const startup = await context.newPage();
  const startupErrors = watch(startup);
  await startup.addInitScript(() => (window.__hold = "queries"));
  await startup.goto(url);
  await expect.poll(() => startup.evaluate(() => window.__pending())).toBeGreaterThan(0);
  await setFilter(startup, "region", "EU");
  await startup.evaluate(() => window.__release());
  await expect(kpi(startup, "Revenue")).toHaveText("$850.00");
  await expect(status(startup)).toHaveText("Filters applied: region EU.");
  expect(startupErrors).toEqual([]);
  await startup.close();

  // A late round from the tab just closed stays silent; the open tab announces its own settled results instead.
  await setFilter(slow, "channel");
  await expect(kpi(slow, "Revenue")).toHaveText("$850.00");
  await expect(status(slow)).toHaveText("Filters applied: region EU.");
  await slow.evaluate(() => (window.__hold = "queries"));
  const beforeDetail = await queried(slow);
  await slowTab("Detail").click();
  await expect.poll(async () => {
    const after = await queried(slow);
    return ["COUNT(*) AS value", "SELECT channel"].every(sql => after.split(sql).length > beforeDetail.split(sql).length);
  }).toBe(true);
  await setFilter(slow, "channel", "Online");
  expect(await slow.evaluate(() => window.__pending())).toBeGreaterThan(0);
  await slow.evaluate(() => {
    window.__release(window.__pending());
    [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === "Overview").click();
  });
  await slow.waitForTimeout(1000); // the released old-tab round has ended; it must not announce over the open tab
  await expect(status(slow)).toHaveText("Filters applied: region EU.");
  await expect(kpi(slow, "Revenue")).toHaveText("$850.00");
  await slow.evaluate(() => window.__release());
  await expect(kpi(slow, "Revenue")).toHaveText("$360.00");
  await expect(status(slow)).toHaveText("Filters applied: region EU; channel Online.");
  expect(slowErrors).toEqual([]);

  // A query of a tab that has closed since fails: its error is not shown over the open tab. "Overview" queries for US and
  // that query fails; before it answers, "Detail" opens and EU is selected there.
  await slow.evaluate(() => Object.assign(window, { __hold: "tiles", __break: "SUM(revenue) AS value" }));
  await setFilter(slow, "region", "US");
  await slowTab("Detail").click();
  await setFilter(slow, "region", "EU");
  await slow.evaluate(() => window.__release());
  await expect(kpi(slow, "Orders")).toHaveText("3"); // README: EU Online, 3 rows
  expect(slow.url()).toMatch(/#region=EU&channel=Online&tab=2$/);
  await slow.waitForTimeout(1000); // the failed query has answered by now
  await expect(slow.getByRole("alert")).toHaveCount(0);
  await slow.close();
  await fresh.close();
  await page.bringToFront(); // the keyboard checks below need the first page to have the focus

  // Keyboard: the arrow keys move to the neighbour, Home and End to the first and last; focus and selection move together.
  const open = async (key, name, hash) => {
    await page.keyboard.press(key);
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(tab(name)).toBeFocused();
    await expect(page.getByRole("tab", { selected: true })).toHaveCount(1);
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    expect(page.url()).toMatch(hash);
  };
  await tab("Detail").focus();
  await open("ArrowLeft", "Overview", /#region=EU$/);
  await expect(kpi(page, "Revenue")).toHaveText("$850.00");
  await open("ArrowRight", "Detail", /#region=EU&tab=2$/);
  await open("Home", "Overview", /#region=EU$/);
  await open("End", "Detail", /#region=EU&tab=2$/);
  await expect(kpi(page, "Orders")).toHaveText("6");
  // Roving focus: only the open tab is in the page's Tab order.
  await expect(tab("Detail")).toHaveAttribute("tabindex", "0");
  await expect(tab("Overview")).toHaveAttribute("tabindex", "-1");
  expect(errors).toEqual([]);
});

test("tabs: a tab number outside the tabs is ignored, the rest of the hash still applies", async ({ page }) => {
  const url = built(tmp, "tabs");
  const errors = watch(page);
  await page.goto(`${url}#tab=9&region=EU`);
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(kpi(page, "Revenue")).toHaveText("$850.00");
  await expect(tile(page, "Orders")).toBeHidden();
  expect(page.url()).toMatch(/#region=EU$/);
  expect(errors).toEqual([]);
});

// Spec 0016 §2 and acceptance 2: the section rail and the filter panel collapse to a strip and back by keyboard; the
// chart takes the room; the collapsed filter panel says how many filters apply (README: EU and US are two values);
// the tabs keep working from the keyboard while the rail is collapsed; `panels` sets the start state or removes the button.
test("panels: collapse and expand by keyboard, charts widen, the active count shows, tabs still switch", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${built(tmp, "tabs")}#region=EU&region=US`);
  await expect(kpi(page, "Revenue")).toHaveText("$2,260.50");
  const chartWidth = () => tile(page, "Revenue by region").locator("canvas").evaluate(n => n.getBoundingClientRect().width);
  const before = await chartWidth();
  await page.getByRole("button", { name: "Collapse filters" }).focus();
  await page.keyboard.press("Enter");
  const expandFilters = page.getByRole("button", { name: "Expand filters, 2 active" });
  await expect(expandFilters).toBeFocused();
  await expect(expandFilters).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Reset", exact: true })).toBeHidden();
  await expect.poll(chartWidth).toBeGreaterThan(before + 150); // the panel is 16rem, the strip 3rem
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Collapse filters" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Reset", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Collapse sections" }).click();
  await expect(page.getByRole("button", { name: "Expand sections" })).toBeFocused();
  const tab = name => page.getByRole("tab", { name, exact: true });
  await tab("Overview").focus(); // the tab list stays in the page's Tab order while the rail is collapsed
  await page.keyboard.press("ArrowDown");
  await expect(tab("Detail")).toHaveAttribute("aria-selected", "true");
  await expect(kpi(page, "Orders")).toHaveText("12"); // README: EU and US are all 12 rows
  // With a tab focused the rail shows again; a pointer click on Expand sections still lands (the button does not move).
  await page.getByRole("button", { name: "Expand sections" }).click();
  await expect(page.getByRole("button", { name: "Collapse sections" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("panels: `closed` starts collapsed and `fixed` has no button", async ({ page }) => {
  const dir = path.join(tmp, "panels");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(root + "fixtures/hand/sales.parquet", path.join(dir, "sales.parquet"));
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), fs.readFileSync(root + "fixtures/hand/sections.yaml", "utf8") + "panels: {sections: closed, filters: fixed}\n");
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: dir, stdio: "pipe" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(pathToFileURL(path.join(dir, "dist/hand-sections.html")).href);
  await expect(kpi(page, "Revenue")).toHaveText("$2,260.50");
  await expect(page.getByRole("button", { name: "Expand sections" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Collapse|Expand) filters/ })).toHaveCount(0);
});

test("stack: both section titles and all tiles are shown; the values equal the tabs'", async ({ page }) => {
  const url = built(tmp, "stack");
  const errors = watch(page);
  await page.goto(url);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  const section = name => page.getByRole("region", { name, exact: true });
  await expect(section("Overview").getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(section("Detail").getByRole("heading", { name: "Detail", exact: true })).toBeVisible();
  // Each tile sits in its own section.
  await expect(section("Overview").getByRole("group").and(page.locator("[aria-labelledby]"))).toHaveCount(2);
  await expect(section("Detail").getByRole("group").and(page.locator("[aria-labelledby]"))).toHaveCount(2);
  await expect(kpi(section("Overview"), "Revenue")).toHaveText("$2,260.50");
  await expect(tile(section("Overview"), "Revenue by region")).not.toHaveAttribute("aria-busy", "true");
  await expect(kpi(section("Detail"), "Orders")).toHaveText("12");
  await rows(page, ["Online", "1,020.00"], ["Retail", "1,240.50"]);

  await setFilter(page, "region", "EU");
  await expect(kpi(page, "Revenue")).toHaveText("$850.00");
  await expect(kpi(page, "Orders")).toHaveText("6");
  await rows(page, ["Online", "360.00"], ["Retail", "490.00"]);
  expect(page.url()).toMatch(/#region=EU$/);
  expect(errors).toEqual([]);
});
