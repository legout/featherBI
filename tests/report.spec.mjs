// Spec 0017 §2 and §4, the `report` design: acceptance 2 (reading order), 3 (sections), 4 (print), 7 (responsive),
// 8 (shell precedence), 9 (offline, also Firefox) and 10 (theme). The hand sales fixture, built with the real CLI and
// opened over file://. Values: fixtures/hand/README.md (revenue 2,260.50 over 12 rows; EU 850.00 over 6).
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const TITLES = ["Summary", "Revenue", "Orders", "Revenue by region", "Reading note", "Sales rows"]; // config order
const PROSE = "Revenue is the sum of every order line in the period and is shown before returns, so a late credit note changes a past month only when the export is opened again. ".repeat(3);
const REPORT = `title: Hand report
name: hand-report
design: report
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
  channel: {col: channel}
date: {col: order_date, default: all}
tiles:
  - type: text
    title: Summary
    markdown: "## What this shows\\n\\n${PROSE}"
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: kpi
    title: Orders
    sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"
  - type: echarts
    preset: bar
    title: Revenue by region
    click: region
    exclude: [region]
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: text
    title: Reading note
    values:
      rev: {sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency}
    markdown: "Twelve **rows** of sales, {{value:rev}} in all."
  - type: table
    title: Sales rows
    source: sales
    columns: [order_date, region, channel, revenue]
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "report-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.writeFileSync(path.join(tmp, "report.yaml"), REPORT);
  fs.writeFileSync(path.join(tmp, "corporate.yaml"), `theme: corporate\n${REPORT}`);
  const sections = fs.readFileSync(`${root}fixtures/hand/sections.yaml`, "utf8");
  expect(sections).toContain("\nlayout: tabs\n");
  fs.writeFileSync(path.join(tmp, "chapters.yaml"), `design: report\n${sections.replace("\nlayout: tabs\n", "\nlayout: stack\n")}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(config, ...args) {
  const out = path.join(tmp, `${config}${args.join("")}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", config, "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) });
const revenueIs = (page, amount) => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
const settled = async page => {
  await revenueIs(page, "$2,260.50");
  for (const title of TITLES) await expect(tile(page, title)).not.toHaveAttribute("aria-busy", "true");
};
const chip = (page, text) => page.getByLabel("Active filters").getByText(text);
// A real mouse click on a region's bar, at the pixel the chart library reports for it.
async function clickBar(page, region) {
  const chart = tile(page, "Revenue by region");
  await chart.scrollIntoViewIfNeeded();
  const at = await chart.getByRole("img").evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const frame = node.getBoundingClientRect();
    const [x, y] = (await import(charts.url)).getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
    return { x: frame.x + x, y: frame.y + y };
  }, [region, 400]);
  await page.mouse.click(at.x, at.y);
}
// The EU journey of acceptance 2: 850.00 and a chip after the click, the total again after Reset.
async function euJourney(page) {
  await settled(page);
  await clickBar(page, "EU");
  await revenueIs(page, "$850.00");
  await expect(tile(page, "Orders").getByText("6", { exact: true })).toBeVisible();
  await expect(chip(page, "region: EU")).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
}

for (const key of ["Enter", "Space"]) test(`@firefox Shift+${key} adds a secondary sort exactly once`, { tag: "@firefox" }, async ({ page }) => {
  await page.goto(built("report.yaml"));
  await settled(page);
  const sales = tile(page, "Sales rows");
  const region = sales.getByRole("columnheader", { name: /region/i });
  const revenue = sales.getByRole("columnheader", { name: /revenue/i });
  await region.getByRole("button", { name: "region", exact: true }).click();
  await expect(region).toHaveAttribute("aria-sort", "ascending");
  await revenue.getByRole("button", { name: "revenue", exact: true }).focus();
  await page.keyboard.press(`Shift+${key}`);
  await expect(region).toContainText("1", { timeout: 10000 });
  await expect(revenue).toContainText("2");
  await expect(region).toHaveAttribute("aria-sort", "ascending");
  await expect(revenue).toHaveAttribute("aria-sort", "ascending");
});

test.describe("desktop 1440×900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("report: one reading column in config order, text at most 72ch, no card chrome, the EU journey", async ({ page }) => {
    const errors = watch(page);
    await page.goto(built("report.yaml"));
    await settled(page);
    const boxes = {};
    for (const title of TITLES) boxes[title] = await tile(page, title).boundingBox();
    // The two KPIs stand in one line; every other tile is below the one before it and starts at the same left edge.
    expect(boxes.Orders.y).toBe(boxes.Revenue.y);
    expect(boxes.Orders.x).toBeGreaterThanOrEqual(boxes.Revenue.x + boxes.Revenue.width);
    expect(boxes.Revenue.y).toBeGreaterThanOrEqual(boxes.Summary.y + boxes.Summary.height);
    let bottom = boxes.Revenue.y + boxes.Revenue.height;
    for (const title of ["Revenue by region", "Reading note", "Sales rows"]) {
      expect(boxes[title].y, `${title} is below the tile before it`).toBeGreaterThanOrEqual(bottom);
      expect(Math.abs(boxes[title].x - boxes.Summary.x), `${title} starts at the column's left edge`).toBeLessThanOrEqual(1);
      bottom = boxes[title].y + boxes[title].height;
    }
    // Reading order is the document's order too.
    expect(await page.evaluate(() => [...document.querySelectorAll("main [role=group][aria-labelledby]")].map(group => document.getElementById(group.getAttribute("aria-labelledby")).textContent.replace(/ ·.*/, "")))).toEqual(TITLES);
    // Text: a line of at most 72 characters at reading size (larger than a card's 14 px).
    const text = await tile(page, "Summary").locator("p").first().evaluate(p => {
      const probe = p.parentElement.appendChild(Object.assign(document.createElement("div"), { style: "width:72ch;height:0" }));
      const limit = probe.getBoundingClientRect().width;
      probe.remove();
      return { width: p.getBoundingClientRect().width, limit, size: parseFloat(getComputedStyle(p).fontSize) };
    });
    expect(text.width).toBeLessThanOrEqual(text.limit + 1);
    expect(text.width).toBeGreaterThan(text.limit * 0.8); // the long paragraph fills the measure
    expect(text.size).toBeGreaterThan(14);
    for (const title of TITLES) {
      const chrome = await tile(page, title).evaluate(node => ({ shadow: getComputedStyle(node).boxShadow, left: getComputedStyle(node).borderLeftWidth }));
      expect(chrome, title).toEqual({ shadow: "none", left: "0px" });
    }
    // The filters are one line under the header, above the column.
    const region = await filterButton(page, "region").boundingBox();
    expect(region.y + region.height).toBeLessThanOrEqual(boxes.Summary.y);
    expect(region.y).toBe((await filterButton(page, "channel").boundingBox()).y);
    // Spec 0018 §3, plan T3: a value reads as prose: inside the sentence, at the paragraph's size, and it follows the filters.
    const note = tile(page, "Reading note").locator("p");
    await expect(note).toHaveText("Twelve rows of sales, $2,260.50 in all.");
    const prose = await note.evaluate(p => {
      const value = [...p.querySelectorAll("span")].find(span => span.textContent === "$2,260.50");
      const [a, b] = [getComputedStyle(p), getComputedStyle(value)];
      return { inline: b.display === "inline", size: a.fontSize === b.fontSize, lines: Math.round(p.getBoundingClientRect().height / parseFloat(a.lineHeight)) };
    });
    expect(prose).toEqual({ inline: true, size: true, lines: 1 });
    await euJourney(page);
    expect(errors).toEqual([]);
  });

  test("report print: controls and toolbars are gone, the active filter stays as text, every tile is shown", async ({ page }) => {
    await page.goto(built("report.yaml"));
    await settled(page);
    await clickBar(page, "EU");
    await revenueIs(page, "$850.00");
    await page.emulateMedia({ media: "print" });
    await expect(chip(page, "region: EU")).toBeVisible();
    for (const control of [filterButton(page, "region"), filterButton(page, "channel"), page.getByLabel("From"), page.getByRole("button", { name: "Reset", exact: true }), page.getByRole("button", { name: "Query", exact: true }), page.getByRole("checkbox", { name: "Dark theme" }), page.getByRole("button", { name: "Remove region: EU" }), tile(page, "Revenue by region").getByRole("combobox").first(), page.locator("#filter-1-label")]) await expect(control).toBeHidden();
    for (const title of TITLES) await expect(tile(page, title)).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    await expect(filterButton(page, "region")).toBeVisible();
    // With Query over the whole page (maximized here; the full-width pane of a narrow screen below) the report still prints.
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await page.getByRole("button", { name: "Maximize" }).click();
    await expect(tile(page, "Summary")).toBeHidden();
    await page.emulateMedia({ media: "print" });
    for (const title of TITLES) await expect(tile(page, title)).toBeVisible();
    await expect(page.getByRole("region", { name: "Query" })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tile(page, "Summary")).toBeHidden(); // the pane is full width here
    await page.emulateMedia({ media: "print" });
    for (const title of TITLES) await expect(tile(page, title)).toBeVisible();
  });

  // Spec 0021 §8 and acceptance 9. README: EU 850.00 over 6 rows.
  test("report print: a table keeps its rows, header, footer and filter pills as text; search, menus, pager and the row viewer are gone", async ({ page }) => {
    fs.writeFileSync(path.join(tmp, "print.yaml"), `${REPORT}    fields: {revenue: {format: currency}}\n    footer: {revenue: sum}\n`);
    const errors = watch(page);
    await page.goto(built("print.yaml"));
    await settled(page);
    const table = tile(page, "Sales rows");
    await table.getByRole("button", { name: "+ Filter" }).click();
    await table.getByRole("combobox", { name: "Column", exact: true }).selectOption({ label: "region" });
    await table.getByLabel("Operator").selectOption({ label: "equals" });
    await table.getByLabel("Value", { exact: true }).fill("EU");
    await table.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(6);
    const footer = table.locator("tfoot td").last();
    await expect(footer).toContainText("$850.00");
    await table.getByRole("button", { name: "Summaries" }).click();
    await table.getByRole("button", { name: "Inspect row 1" }).click();
    const viewer = page.getByRole("dialog", { name: "Row" });
    await expect(viewer).toBeVisible();
    const pill = table.locator(".fb-table-pills > li").first();
    const controls = [
      table.getByRole("searchbox"), table.getByRole("button", { name: "+ Filter" }), table.getByRole("button", { name: "Summaries" }), table.getByRole("button", { name: "Options for region" }),
      table.getByRole("button", { name: "Next page" }), table.getByLabel("Rows per page"), table.getByLabel("Page number"), table.getByRole("button", { name: "Inspect row 1" }),
      table.getByRole("button", { name: "Clear filters" }), pill.getByRole("button").first(), table.getByRole("combobox", { name: /download/i }), table.locator(".fb-col-resize").first(), viewer,
    ];
    for (const control of controls) await expect(control).toBeVisible();
    await page.emulateMedia({ media: "print" });
    for (const control of controls) await expect(control).toBeHidden();
    await expect(rows).toHaveCount(6);
    for (const row of await rows.all()) await expect(row).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "revenue" })).toBeVisible();
    await expect(footer).toBeVisible();
    await expect(footer).toContainText("$850.00");
    await expect(pill).toBeVisible();
    await expect(pill.locator("span").first()).toHaveText("region equals EU");
    for (const button of await pill.getByRole("button", { includeHidden: true }).all()) await expect(button).toBeHidden();
    expect(await pill.evaluate(node => { const s = getComputedStyle(node); return [s.borderTopWidth, s.backgroundColor]; })).toEqual(["0px", "rgba(0, 0, 0, 0)"]);
    // The printed table shows every row of its page: nothing scrolls inside it.
    expect(await table.locator(".fb-table-view").evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("report chapters: section titles are headings and a contents list at the left jumps to them", async ({ page }) => {
    await page.goto(built("chapters.yaml"));
    await revenueIs(page, "$2,260.50");
    const contents = page.getByRole("navigation", { name: "Sections" });
    await expect(contents).toBeVisible();
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    const detail = page.getByRole("heading", { name: "Detail", exact: true });
    expect((await contents.boundingBox()).x).toBeLessThan((await detail.boundingBox()).x);
    await contents.getByRole("button", { name: "Detail", exact: true }).click();
    await expect(detail).toBeFocused();
    await expect(detail).toBeInViewport();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(contents).toBeHidden();
    await expect(detail).toBeVisible();
  });

  test("report: --shell wins and gets the design name; a theme keeps the layout", async ({ page }) => {
    await page.goto(built("report.yaml", "--shell", `${root}tests/fixtures/plain-shell.js`));
    await expect(page.getByText("Design: report", { exact: true })).toBeVisible();
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(built("corporate.yaml"));
    await settled(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim())).toBe("#1d4f91");
    const [summary, chart] = [await tile(page, "Summary").boundingBox(), await tile(page, "Revenue by region").boundingBox()];
    expect(chart.y).toBeGreaterThan(summary.y + summary.height);
    expect(Math.abs(chart.x - summary.x)).toBeLessThanOrEqual(1);
  });
});

test("report: 390 px, then 320 px, then doubled text keep the order and the filters, without horizontal scroll", async ({ page }) => {
  const errors = watch(page);
  const noOverflow = width => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const controls = [filterButton(page, "region"), filterButton(page, "channel"), page.getByLabel("From"), page.getByLabel("To"), page.getByRole("button", { name: "Reset", exact: true })];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(built("report.yaml"));
  await settled(page);
  await noOverflow(390);
  let bottom = 0;
  for (const title of TITLES.filter(title => title !== "Orders")) {
    const at = await tile(page, title).boundingBox();
    expect(at.y, `${title} is below the tile before it`).toBeGreaterThanOrEqual(bottom);
    bottom = at.y + at.height;
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await noOverflow(320);
  const disclosure = page.getByRole("button", { name: /^Filters/ });
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await disclosure.click();
  for (const control of controls) await expect(control).toBeVisible();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  await noOverflow(320);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await expect(disclosure).toBeHidden();
  for (const control of controls) await expect(control).toBeVisible();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await noOverflow(1280);
  expect(errors).toEqual([]);
});

// Issue #340: 320 px and doubled text together.
test("report: 320 px with doubled text has no horizontal scroll, also with the filters open", async ({ page }) => {
  const noOverflow = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(built("report.yaml"));
  await settled(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await noOverflow();
  // Every table header stays readable after the text grew: it wraps instead of ending in an ellipsis (#340).
  await expect(page.locator("main table thead th").first()).toBeVisible();
  expect(await page.evaluate(() => [...document.querySelectorAll("main table thead th")].filter(n => n.getClientRects().length && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)).map(n => n.textContent))).toEqual([]);
  await page.getByRole("button", { name: /^Filters/ }).click();
  await noOverflow();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await noOverflow();
});

test("report --offline: the EU journey with every non-file: request blocked", { tag: "@firefox" }, async ({ page }) => {
  const errors = watch(page);
  await page.route(url => !/^(file|data|blob):/.test(url.toString()), route => route.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  const href = built("report.yaml", "--offline");
  expect(fs.readFileSync(fileURLToPath(href), "utf8").toLowerCase().includes("tabulator")).toBe(false);
  await page.goto(href);
  await expect(tile(page, "Sales rows").locator("table tbody tr")).toHaveCount(12);
  await euJourney(page);
  expect(errors).toEqual([]);
});
