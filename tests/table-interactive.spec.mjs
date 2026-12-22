// Spec 0021 T3; numerical expectations are from fixtures/hand/README.md.
// Local-control names below describe their accessible purpose, not CSS or a private DOM contract.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
let dir;
test.beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-filter-"));
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  const yaml = `title: Table filters
name: table-filters
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
ranges:
  amount: {col: revenue}
date: {col: order_date, default: all}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue], page_size: 5}
  - {type: table, title: Export, source: sales, columns: [order_date, region, channel, revenue], page_size: 1}
  - {type: table, title: Other, source: sales, columns: [region, channel], page_size: 25}
  - {type: table, title: Disabled, source: sales, columns: [region], search: false, filters: false}
  - {type: table, title: NoSearch, source: sales, columns: [region], search: false}
  - {type: table, title: NoFilters, source: sales, columns: [region], filters: false}
  - {type: table, title: Markup, sql: "SELECT '<img src=x onerror=alert(1)>' AS content"}
`;
  for (const [name, prefix] of [["en", ""], ["de", "locale: de-DE\n"]]) {
    fs.writeFileSync(path.join(dir, `${name}.yaml`), prefix + yaml);
    execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", `${name}.html`]), { cwd: dir, stdio: "pipe" });
  }
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const open = (page, lang = "en") => page.goto(pathToFileURL(path.join(dir, `${lang}.html`)).href);
const table = (page, title = "Sales") => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) });
const search = tile => tile.getByRole("searchbox").or(tile.getByRole("textbox", { name: /search|such/i }));
const rows = tile => tile.locator("tbody tr");
const revenue = page => page.getByRole("group", { name: "Revenue", exact: true });

// Accessible column/operator/value names describe their purpose; either native
// selects or accessible custom listboxes can supply the options.
async function choose(tile, name, label) {
  const control = tile.getByLabel(name);
  if (await control.evaluate(el => el.tagName === "SELECT")) await control.selectOption({ label });
  else {
    await control.click();
    await tile.page().getByRole("option", { name: label, exact: true }).click();
  }
}
async function addFilter(tile, column, operator, values) {
  const add = tile.getByRole("button", { name: /\+\s*filter|add filter/i });
  await expect(add).toBeVisible({ timeout: 5000 });
  await add.click();
  await choose(tile, /column/i, column);
  await choose(tile, /operator/i, operator);
  const inputs = tile.getByLabel(/value|minimum|maximum|from|to/i);
  for (let i = 0; i < values.length; i++) await inputs.nth(i).fill(values[i]);
  await tile.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
}

test("search is local, safely highlighted, literal and Escape clears", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await open(page);
  const sales = table(page), field = search(sales);
  await expect(rows(sales)).toHaveCount(5);
  const before = new URL(page.url()).hash;
  await expect(field).toBeVisible({ timeout: 5000 });
  await field.fill("Retail");
  await expect(sales).toContainText(/6 rows/i);
  await expect(rows(sales)).toHaveCount(5);
  await expect(sales.locator("tbody mark")).toHaveCount(5);
  await expect(sales.locator("tbody mark").first()).toHaveText("Retail");
  await expect(revenue(page)).toContainText("$2,260.50");
  await expect(rows(table(page, "Other"))).toHaveCount(12);
  expect(new URL(page.url()).hash).toBe(before);
  for (const term of ["' OR 1=1 --", "%", "_"]) {
    await field.fill("Retail");
    await expect(sales).toContainText(/6 rows/i);
    await field.fill(term);
    await expect(sales).toContainText(/0 rows/i);
  }
  await field.fill("Retail");
  await expect(sales).toContainText(/6 rows/i);
  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(field).not.toBeFocused();
  await expect(sales).toContainText(/12 rows/i);
  await expect(revenue(page)).toContainText("$2,260.50");
  expect(errors).toEqual([]);
});

test("search debounce cancels an earlier term", async ({ page }) => {
  await open(page);
  const sales = table(page), field = search(sales);
  await expect(rows(sales)).toHaveCount(5);
  await expect(field).toBeVisible({ timeout: 5000 });
  await page.clock.install();
  await page.clock.pauseAt(Date.now());
  await field.fill("no matching sale");
  await page.clock.fastForward(150);
  await field.fill("rEtAiL");
  await page.clock.fastForward(125);
  await expect(sales).toContainText(/12 rows/i);
  await page.clock.fastForward(200);
  await expect(sales).toContainText(/6 rows/i);
});

test("highlighting treats markup-shaped cell data as text", async ({ page }) => {
  await open(page);
  const markup = table(page, "Markup");
  await expect(rows(markup)).toHaveCount(1);
  await expect(search(markup)).toBeVisible({ timeout: 5000 });
  await search(markup).fill("img");
  await expect(markup.locator("tbody mark")).toHaveText("img");
  await expect(markup.locator("tbody td")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(markup.locator("tbody img")).toHaveCount(0);
});

test("range and dimension pills promote to the dashboard and Reset clears local state", async ({ page }) => {
  await open(page);
  const sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  const initialHash = new URL(page.url()).hash;
  await addFilter(sales, "revenue", "between", ["150", "220"]);
  await expect(sales).toContainText(/5 rows/i);
  await expect(revenue(page)).toContainText("$2,260.50");
  expect(new URL(page.url()).hash).toBe(initialHash);
  await sales.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect(revenue(page)).toContainText("$910.00");
  await expect(page.getByLabel("Active filters")).toContainText(/amount.*150.*220/i);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("amount=150..220");
  await expect(sales.getByRole("button", { name: /apply to dashboard/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await addFilter(sales, "region", "equals", ["EU"]);
  await expect(sales).toContainText(/6 rows/i);
  await sales.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect(revenue(page)).toContainText("$850.00");
  await expect(page.getByLabel("Active filters")).toContainText(/region.*EU/i);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("region=EU");
  await search(sales).fill("Retail");
  await expect(sales).toContainText(/3 rows/i);
  await addFilter(sales, "revenue", ">=", ["150"]);
  await expect(sales.getByRole("button", { name: /clear filters/i })).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(sales.getByRole("button", { name: /clear filters/i })).toHaveCount(0);
  await expect(search(sales)).toHaveValue("");
  await expect(sales).toContainText(/12 rows/i);
  await expect(revenue(page)).toContainText("$2,260.50");
});

test("date promotion and Clear filters change the right scope", async ({ page }) => {
  await open(page);
  const sales = table(page);
  await addFilter(sales, "order_date", "between", ["2025-02-01", "2025-02-28"]);
  await expect(sales).toContainText(/4 rows/i);
  await expect(revenue(page)).toContainText("$2,260.50");
  await sales.getByRole("button", { name: /clear filters/i }).click();
  await expect(sales).toContainText(/12 rows/i);
  await addFilter(sales, "order_date", "between", ["2025-02-01", "2025-02-28"]);
  await sales.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect(revenue(page)).toContainText("$790.00");
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("date=2025-02-01..2025-02-28");
  await expect(sales.getByRole("button", { name: /apply to dashboard/i })).toHaveCount(0);
});

test("filtered sorted CSV exports every matching row, not just the visible page", async ({ page }) => {
  await open(page);
  const sales = table(page, "Export");
  await setFilter(page, "region", "EU");
  await expect(search(sales)).toBeVisible({ timeout: 5000 });
  await search(sales).fill("Retail");
  await addFilter(sales, "revenue", ">=", ["160"]);
  await expect(sales).toContainText(/2 rows/i);
  await expect(rows(sales)).toHaveCount(1);
  await sales.getByRole("columnheader", { name: /revenue/i }).getByRole("button").click();
  const download = page.waitForEvent("download");
  await sales.getByRole("combobox", { name: /download export/i }).selectOption("csv");
  const file = await download;
  const target = path.join(dir, "filtered.csv");
  await file.saveAs(target);
  const csv = fs.readFileSync(target, "utf8");
  expect(csv.trim().split(/\r?\n/)).toHaveLength(3);
  const lines = csv.trim().split(/\r?\n/).slice(1);
  expect(lines.map(line => Number(line.split(",").at(-1)))).toEqual([160, 180]);
  expect(csv).not.toContain("US");
});

test("filtered sorted Excel exports every matching row", async ({ page }) => {
  await open(page);
  const sales = table(page, "Export");
  await setFilter(page, "region", "EU");
  await search(sales).fill("Retail");
  await addFilter(sales, "revenue", ">=", ["160"]);
  await expect(sales).toContainText(/2 rows/i);
  await expect(rows(sales)).toHaveCount(1);
  await sales.getByRole("columnheader", { name: /revenue/i }).getByRole("button").click();
  const download = page.waitForEvent("download");
  await sales.getByRole("combobox", { name: /download export/i }).selectOption("xlsx");
  const target = path.join(dir, "filtered.xlsx");
  await (await download).saveAs(target);
  const query = `SELECT region, revenue::DOUBLE AS revenue FROM read_xlsx('${target.replaceAll("'", "''")}')`;
  const result = JSON.parse(execFileSync("duckdb", ["-no-agent", "-json", "-c", query], { encoding: "utf8", timeout: 30000 }));
  expect(result.map(row => row.region)).toEqual(["EU", "EU"]);
  expect(result.map(row => row.revenue)).toEqual([160, 180]);
});

test("disabled flags and German controls", async ({ page }) => {
  await open(page, "de");
  const disabled = table(page, "Disabled"), sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  await expect(search(disabled)).toHaveCount(0);
  await expect(disabled.getByRole("button", { name: /filter/i })).toHaveCount(0);
  await expect(search(table(page, "NoSearch"))).toHaveCount(0);
  await expect(table(page, "NoSearch").getByRole("button", { name: /filter/i })).toBeVisible({ timeout: 5000 });
  await expect(search(table(page, "NoFilters"))).toBeVisible();
  await expect(table(page, "NoFilters").getByRole("button", { name: /filter/i })).toHaveCount(0);
  await expect(sales.getByRole("button", { name: /filter/i })).toBeVisible({ timeout: 5000 });
  await expect(search(sales)).toBeVisible();
});
