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
  // K01 occurs once through K51 occurring 51 times: 1 + ... + 51 = 1326.
  execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'K' || lpad(i::VARCHAR, 2, '0') AS category, i AS number, DATE '2025-01-01' AS day, TIMESTAMP '2025-01-01 12:00:00' AS moment, i % 2 = 0 AS flag FROM range(1, 52) t(i), LATERAL range(i) r(j)) TO 'many.parquet' (FORMAT PARQUET)"], { cwd: dir, timeout: 30000 });
  execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT tick, CASE WHEN tick = 1 THEN 2.3::FLOAT ELSE 1.2::FLOAT END AS score FROM (VALUES (1::BIGINT), (9007199254740992::BIGINT), (9007199254740993::BIGINT)) t(tick)) TO 'ticks.parquet' (FORMAT PARQUET)"], { cwd: dir, timeout: 30000 });
  execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT * FROM (VALUES ('EU', 100000000000000.0156::DECIMAL(20,4)), ('US', 100000000000000.0200)) t(place, money)) TO 'money.parquet' (FORMAT PARQUET)"], { cwd: dir, timeout: 30000 });
  const yaml = `title: Table filters
name: table-filters
sources:
  sales: {read: "read_parquet('sales.parquet')"}
  many: {read: "read_parquet('many.parquet')"}
  ticks: {read: "read_parquet('ticks.parquet')"}
  money: {read: "read_parquet('money.parquet')"}
dims:
  region: {col: region}
ranges:
  amount: {col: revenue}
  ticks: {col: tick}
  scores: {col: score}
  money: {col: money}
date: {col: order_date, default: all}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue], page_size: 5}
  - {type: table, title: Export, source: sales, columns: [order_date, region, channel, revenue], page_size: 1}
  - {type: table, title: Other, source: sales, columns: [region, channel], page_size: 25}
  - {type: table, title: Disabled, source: sales, columns: [region], search: false, filters: false}
  - {type: table, title: NoSearch, source: sales, columns: [region], search: false}
  - {type: table, title: WithoutPills, source: sales, columns: [region], filters: false}
  - {type: table, title: Markup, sql: "SELECT '<img src=x onerror=alert(1)>' AS content"}
  - {type: table, title: Many, source: many, columns: [category, number, day, moment, flag], page_size: 5}
  - {type: table, title: Ticks, source: ticks, columns: [tick, score], page_size: 5}
  - {type: table, title: FloatSQL, sql: "SELECT 1.2::FLOAT AS score UNION ALL SELECT 2.3::FLOAT AS score"}
  - {type: table, title: BigintSQL, sql: "SELECT tick FROM ticks WHERE tick > 1"}
  - {type: table, title: Money, source: money, columns: [place, money]}
  - {type: table, title: Unicode, sql: "SELECT 'İstanbul' AS city"}
  - {type: table, title: Wide, sql: "SELECT * FROM (VALUES (1, 100000000000000.0000::DECIMAL(20,4)), (2, 100000000000000.0001), (3, 100000000000000.0002), (4, -2.5000), (5, 7.0000)) t(id, amount)"}
`;
  for (const [name, prefix] of [["en", ""], ["de", "locale: de-DE\n"]]) {
    fs.writeFileSync(path.join(dir, `${name}.yaml`), prefix + yaml);
    execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", `${name}.html`]), { cwd: dir, stdio: "pipe" });
  }
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const open = (page, lang = "en") => page.goto(pathToFileURL(path.join(dir, `${lang}.html`)).href);
const table = (page, title = "Sales") => page.getByRole("group", { name: new RegExp(`^${title}(?: ·|$)`) });
const search = tile => tile.getByRole("searchbox").or(tile.getByRole("textbox", { name: /search|such/i }));
const rows = tile => tile.locator("tbody tr");
const revenue = page => page.getByRole("group", { name: "Revenue", exact: true });

// Accessible column/operator/value names describe their purpose; either native
// selects or accessible custom listboxes can supply the options.
async function choose(tile, name, label) {
  const control = tile.getByRole("combobox", { name });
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
  await choose(tile, /^column$/i, column);
  await choose(tile, /operator/i, operator);
  const inputs = tile.getByLabel(/^(value|minimum|maximum|from|to)$/i);
  for (let i = 0; i < values.length; i++) await inputs.nth(i).fill(values[i]);
  await tile.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
}

test("regression: exact BIGINT mixed bounds survive CSV and promotion", async ({ page }) => {
  await open(page);
  const ticks = table(page, "Ticks");
  await expect(rows(ticks)).toHaveCount(3);
  await addFilter(ticks, "tick", "between", ["1", "9007199254740992"]);
  await expect(ticks).toContainText(/2 rows/i);
  const download = page.waitForEvent("download");
  await ticks.getByRole("combobox", { name: /download ticks/i }).selectOption("csv");
  const target = path.join(dir, "ticks-filtered.csv");
  await (await download).saveAs(target);
  const csv = fs.readFileSync(target, "utf8");
  const values = csv.trim().split(/\r?\n/).slice(1).map(line => line.split(",")[0].replaceAll('"', ""));
  expect(values).toEqual(["1", "9007199254740992"]);
  await ticks.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect(ticks).toContainText(/2 rows/i);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("ticks=1..9007199254740992");
});

test("regression: integer-valued decimal input keeps exact BIGINT digits", async ({ page }) => {
  await open(page);
  const ticks = table(page, "Ticks");
  await expect(rows(ticks)).toHaveCount(3);
  await addFilter(ticks, "tick", ">=", ["9007199254740993.0"]);
  // The one row's exact tick, read from the tile's CSV: a `source:` table's cell shows a BIGINT as a double.
  const exactTicks = async () => {
    const download = page.waitForEvent("download");
    await ticks.getByRole("combobox", { name: /download ticks/i }).selectOption("csv");
    const target = path.join(dir, "ticks-decimal.csv");
    await (await download).saveAs(target);
    return fs.readFileSync(target, "utf8").trim().split(/\r?\n/).slice(1).map(line => line.split(",")[0].replaceAll('"', ""));
  };
  await expect(ticks).toContainText(/1 rows? \(filtered\)/i); // the label has no singular form
  await expect(rows(ticks)).toHaveCount(1);
  expect(await exactTicks()).toEqual(["9007199254740993"]);
  await expect(ticks.getByRole("list", { name: "Table filters" })).toContainText("9007199254740993");
  await ticks.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("ticks=9007199254740993..");
  await expect(ticks).toContainText(/1 rows? \(filtered\)/i);
  await expect(rows(ticks)).toHaveCount(1);
  expect(await exactTicks()).toEqual(["9007199254740993"]);
});

for (const title of ["Ticks", "FloatSQL"]) {
  test(`regression: FLOAT equality matches displayed 1.2 in ${title}`, async ({ page }) => {
    await open(page);
    const tile = table(page, title);
    await expect(rows(tile)).toHaveCount(title === "Ticks" ? 3 : 2);
    await addFilter(tile, "score", "=", ["1.2"]);
    await expect(rows(tile)).toHaveCount(title === "Ticks" ? 2 : 1, { timeout: 10000 });
  });
}

test("regression: FLOAT range promotion preserves matching rows and CSV", async ({ page }) => {
  await open(page);
  const ticks = table(page, "Ticks");
  await expect(rows(ticks)).toHaveCount(3);
  await addFilter(ticks, "score", "<=", ["1.2"]);
  await expect(ticks).toContainText(/2 rows.*filtered/i);
  await expect(rows(ticks)).toHaveCount(2);
  const csv = async () => {
    const download = page.waitForEvent("download");
    await ticks.getByRole("combobox", { name: /download ticks/i }).selectOption("csv");
    const target = path.join(dir, "float-range.csv");
    await (await download).saveAs(target);
    return fs.readFileSync(target, "utf8").trim().replaceAll('"', "").replaceAll("\r", "");
  };
  const expected = "tick,score\n9007199254740992,1.2\n9007199254740993,1.2";
  expect(await csv()).toBe(expected);
  await ticks.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("scores=..1.2");
  expect(await csv()).toBe(expected);
  await expect(ticks.locator("table")).not.toHaveAttribute("aria-busy", "true");
  await expect(rows(ticks)).toHaveCount(2);
});

test("regression: BIGINT source and SQL cells show exact distinct values", async ({ page }) => {
  await open(page);
  for (const title of ["BigintSQL", "Ticks"]) {
    const tile = table(page, title);
    await expect(rows(tile)).toHaveCount(title === "Ticks" ? 3 : 2);
    for (const [index, value] of [[title === "Ticks" ? 1 : 0, "9,007,199,254,740,992"], [title === "Ticks" ? 2 : 1, "9,007,199,254,740,993"]]) {
      const cell = rows(tile).nth(index).locator("td").first();
      await expect.soft(cell).toHaveText(value, { timeout: 5000 });
      await expect.soft(cell).toHaveAttribute("title", value, { timeout: 5000 });
    }
  }
});

test("regression: BIGINT decimal promotion keeps exact visible value", async ({ page }) => {
  await open(page);
  const ticks = table(page, "Ticks");
  await expect(rows(ticks)).toHaveCount(3);
  await addFilter(ticks, "tick", ">=", ["9007199254740993.0"]);
  await expect(ticks).toContainText(/1 rows? \(filtered\)/i);
  await expect(rows(ticks)).toHaveCount(1);
  await expect(ticks.getByRole("list", { name: "Table filters" })).toContainText("9007199254740993");
  const cell = rows(ticks).first().locator("td").first();
  await expect.soft(cell).toHaveText("9,007,199,254,740,993", { timeout: 5000 });
  await expect.soft(cell).toHaveAttribute("title", "9,007,199,254,740,993", { timeout: 5000 });
  await ticks.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("ticks=9007199254740993..");
  await expect(rows(ticks)).toHaveCount(1);
  await expect.soft(cell).toHaveText("9,007,199,254,740,993", { timeout: 5000 });
  await expect.soft(cell).toHaveAttribute("title", "9,007,199,254,740,993", { timeout: 5000 });
  const download = page.waitForEvent("download");
  await ticks.getByRole("combobox", { name: /download ticks/i }).selectOption("csv");
  const target = path.join(dir, "bigint-visible.csv");
  await (await download).saveAs(target);
  expect(fs.readFileSync(target, "utf8").trim().replaceAll('"', "").replaceAll("\r", "")).toBe("tick,score\n9007199254740993,1.2");
});

// #447 (older defect of the joint review): a double holds 100000000000000.0000 but none of its neighbours a ten-thousandth
// apart, so a typed value bound as a double matched them all. Expected rows by plain comparison of the five amounts.
test("regression: typed DECIMAL filters match exactly the typed value", async ({ page }) => {
  await open(page);
  const wide = table(page, "Wide");
  await expect(rows(wide)).toHaveCount(5);
  const ids = () => rows(wide).evaluateAll(list => list.map(tr => tr.querySelector("td").textContent));
  for (const [operator, values, expected] of [
    ["=", ["100000000000000.0000"], ["1"]],
    ["=", ["100000000000000"], ["1"]],
    ["=", ["7"], ["5"]],
    ["=", ["-2.5"], ["4"]],
    [">", ["100000000000000"], ["2", "3"]],
    [">=", ["100000000000000.0001"], ["2", "3"]],
    ["<", ["100000000000000.0001"], ["1", "4", "5"]],
    ["<=", ["-2.50"], ["4"]],
    ["between", ["100000000000000.0001", "100000000000000.0002"], ["2", "3"]],
    ["between", ["-3", "7,0"], ["4", "5"]],
  ]) {
    await addFilter(wide, "amount", operator, values);
    await expect(wide).toContainText(new RegExp(`${expected.length} rows? \\(filtered\\)`, "i"));
    await expect.poll(ids).toEqual(expected);
    await wide.getByRole("button", { name: /clear filters/i }).click();
    await expect(rows(wide)).toHaveCount(5);
  }
});

// #449 (#420's older defect): a double is near 100000000000000.0156 but the link writes it as 100000000000000.02, which
// is the other row. Apply to dashboard is offered only for bounds the link keeps digit for digit.
test("a DECIMAL range is promoted only when the link keeps exactly the pill's bounds", async ({ page }) => {
  await open(page);
  const money = table(page, "Money");
  await expect(rows(money)).toHaveCount(2);
  const places = () => rows(money).evaluateAll(list => list.map(tr => tr.querySelector("td").textContent));
  await addFilter(money, "money", "between", ["100000000000000.0156", "100000000000000.0156"]);
  await expect.poll(places).toEqual(["EU"]);
  await expect(money.getByRole("button", { name: /apply to dashboard/i })).toHaveCount(0);
  await money.getByRole("button", { name: /clear filters/i }).click();
  await expect(rows(money)).toHaveCount(2);
  await addFilter(money, "money", "between", ["100000000000000.02", "100000000000000.0200"]);
  await expect.poll(places).toEqual(["US"]);
  await money.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("money=100000000000000.02..100000000000000.02");
  await expect(money.getByRole("list", { name: "Table filters" })).toHaveCount(0);
  await expect.poll(places).toEqual(["US"]);
});

test("regression: open picker reflects changed global region", async ({ page }) => {
  await open(page);
  const sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  await addFilter(sales, "region", "equals", ["EU"]);
  await expect(sales).toContainText(/6 rows/i);
  await sales.getByRole("button", { name: "+ Filter" }).click();
  await choose(sales, /^column$/i, "region");
  await choose(sales, /operator/i, "is one of");
  const choices = sales.getByRole("group", { name: "Values", exact: true });
  await expect(choices.getByRole("checkbox", { name: /US\s+6/ })).toHaveCount(1);
  // Removing the local pill by promotion changes the global base while the picker is open.
  await sales.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("region=EU");
  await expect.poll(async () => !(await choices.isVisible()) || await choices.getByRole("checkbox", { name: /US/ }).count() === 0, { timeout: 10000 }).toBe(true);
});

test("regression: highlight survives expanding Unicode case mapping", async ({ page }) => {
  await open(page);
  const tile = table(page, "Unicode");
  await expect(rows(tile)).toHaveCount(1);
  await search(tile).fill("stan");
  await expect(tile).toContainText(/1 row.*filtered/i, { timeout: 10000 });
  await expect(rows(tile)).toHaveCount(1);
  await expect(tile.locator("tbody mark")).toHaveText("stan", { timeout: 10000 });
  await expect(tile.locator("tbody td")).toHaveText("İstanbul");
  await search(tile).fill("ist");
  await expect(tile).toContainText(/1 row.*filtered/i);
  await expect(rows(tile)).toHaveCount(1);
  await expect(tile.locator("tbody mark")).toHaveText("İst", { timeout: 10000 });
  await expect(tile.locator("tbody td")).toHaveText("İstanbul");
});

test("regression: a search typed during a slow first sql: page is honored", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  // Its own page: the 12 million rows keep the first query busy past the search's debounce, and would slow every other test.
  fs.writeFileSync(path.join(dir, "slow.yaml"), `title: Slow\nname: slow\nsources:\n  sales: {read: "read_parquet('sales.parquet')"}\ntiles:\n  - {type: table, title: Slow, sql: "SELECT IF(i % 2 = 0, 'Retail', 'Online') AS channel, sum(sin(i)) AS total FROM range(12000000) t(i) GROUP BY 1"}\n`);
  execFileSync(cliCommand, cliArgs(["build", "slow.yaml", "--out", "slow.html"]), { cwd: dir, stdio: "pipe" });
  await open(page, "slow");
  const slow = table(page, "Slow");
  await slow.locator("table[aria-busy=true]").waitFor({ state: "attached", timeout: 60000 });
  await search(slow).fill("Retail");
  await page.waitForTimeout(400); // past the debounce
  test.skip(await rows(slow).count() > 0, "the first page arrived before the search was applied: this host cannot show the race");
  await expect(rows(slow)).toHaveCount(1, { timeout: 60000 });
  await expect(rows(slow)).toContainText("Retail");
  await expect(slow.locator("tbody mark")).toHaveText("Retail");
  await expect(search(slow)).toHaveValue("Retail");
  expect(errors).toEqual([]);
});

// WCAG contrast of a colour painted over white (the default theme's card), as the browser composites it.
const onWhite = (page, layers) => page.evaluate(layers => {
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
  for (const [color, alpha] of [["#fff", 1], ...layers]) Object.assign(c, { globalAlpha: alpha, fillStyle: color }).fillRect(0, 0, 1, 1);
  const lum = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  return 1.05 / (lum + 0.05);
}, layers);

test("regression: search placeholder and picker boundaries meet WCAG contrast", async ({ page }) => {
  await open(page);
  const sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  const placeholder = await search(sales).evaluate(node => { const s = getComputedStyle(node, "::placeholder"); return [[s.color, Number(s.opacity)]]; });
  expect(await onWhite(page, placeholder)).toBeGreaterThanOrEqual(4.5); // WCAG 1.4.3
  await sales.getByRole("button", { name: "+ Filter" }).click();
  await choose(sales, /^column$/i, "region");
  await choose(sales, /operator/i, "is one of");
  const box = sales.getByRole("group", { name: "Values", exact: true }).getByRole("checkbox").first();
  for (const control of [box, sales.getByLabel("Find values")]) {
    await control.blur();
    expect(await onWhite(page, [[await control.evaluate(node => getComputedStyle(node).borderLeftColor), 1]])).toBeGreaterThanOrEqual(3); // WCAG 1.4.11
  }
});

test("regression: date fields show whole years at 320 px and doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "de");
  const sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await sales.getByRole("button", { name: "+ Filter" }).click();
  await choose(sales, /^spalte$/i, "order_date");
  const dates = sales.locator("input[type=date]");
  await dates.nth(0).fill("2025-02-01");
  await dates.nth(1).fill("2025-02-28");
  // Chromium paints its calendar button over what does not fit: the field's content must not be wider than the field.
  for (const [client, scroll] of await dates.evaluateAll(nodes => nodes.map(node => [node.clientWidth, node.scrollWidth]))) expect(scroll).toBeLessThanOrEqual(client);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("search is local, safely highlighted, literal and Escape clears", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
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
  expect((await rows(sales).locator("td:last-child").allTextContents()).map(Number).sort((a, b) => a - b)).toEqual([150, 160, 180, 200, 220]);
  await expect(revenue(page)).toContainText("$2,260.50");
  expect(new URL(page.url()).hash).toBe(initialHash);
  await sales.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect(revenue(page)).toContainText("$910.00");
  await expect(page.getByLabel("Active filters")).toContainText(/amount.*150.*220/i);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("amount=150..220");
  await expect(sales.getByRole("button", { name: /apply to dashboard/i })).toHaveCount(0);
  await expect(sales.getByRole("list", { name: "Table filters" })).toBeHidden();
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
  await sales.getByRole("columnheader", { name: /revenue/i }).getByRole("button", { name: "revenue", exact: true }).click();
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
  await sales.getByRole("columnheader", { name: /revenue/i }).getByRole("button", { name: "revenue", exact: true }).click();
  const download = page.waitForEvent("download");
  await sales.getByRole("combobox", { name: /download export/i }).selectOption("xlsx");
  const target = path.join(dir, "filtered.xlsx");
  await (await download).saveAs(target);
  const query = `SELECT region, revenue::DOUBLE AS revenue FROM read_xlsx('${target.replaceAll("'", "''")}')`;
  const result = JSON.parse(execFileSync("duckdb", ["-no-agent", "-json", "-c", query], { encoding: "utf8", timeout: 30000 }));
  expect(result.map(row => row.region)).toEqual(["EU", "EU"]);
  expect(result.map(row => row.revenue)).toEqual([160, 180]);
});

test("Top 50 counts, picker search and multi-select stay local", async ({ page }) => {
  await open(page);
  const many = table(page, "Many");
  await expect(many).toContainText(/1,326 rows/i);
  const hash = new URL(page.url()).hash;
  await many.getByRole("button", { name: "+ Filter" }).click();
  await choose(many, /^column$/i, "category");
  await choose(many, /operator/i, "is one of");
  const choices = many.getByRole("group", { name: "Values", exact: true });
  await expect(choices.getByRole("checkbox")).toHaveCount(50);
  for (let count = 2; count <= 51; count++) {
    const value = `K${String(count).padStart(2, "0")}`;
    await expect(choices.getByRole("checkbox", { name: new RegExp(`^${value}\\s+${count}$`) })).toHaveCount(1);
  }
  const find = many.getByLabel("Find values", { exact: true });
  await find.fill("K51");
  await expect(choices.getByRole("checkbox")).toHaveCount(1);
  await choices.getByRole("checkbox", { name: /K51/ }).check();
  await find.fill("K02");
  await expect(choices.getByRole("checkbox")).toHaveCount(1);
  await expect(choices.getByRole("checkbox", { name: /K02/ })).toBeVisible();
  await choices.getByRole("checkbox", { name: /K02/ }).check();
  await many.getByRole("button", { name: "Add", exact: true }).click();
  await expect(many).toContainText(/53 rows/i);
  const download = page.waitForEvent("download");
  await many.getByRole("combobox", { name: /download many/i }).selectOption("csv");
  const target = path.join(dir, "many-filtered.csv");
  await (await download).saveAs(target);
  const categories = fs.readFileSync(target, "utf8").trim().split(/\r?\n/).slice(1).map(line => line.split(",")[0].replaceAll('"', ""));
  expect(categories.filter(value => value === "K02")).toHaveLength(2);
  expect(categories.filter(value => value === "K51")).toHaveLength(51);
  expect(categories).toHaveLength(53);
  await expect(revenue(page)).toContainText("$2,260.50");
  await expect(rows(table(page, "Other"))).toHaveCount(12);
  expect(new URL(page.url()).hash).toBe(hash);
  await many.getByRole("button", { name: /remove category/i }).click();
  await expect(many).toContainText(/1,326 rows/i);
  expect(new URL(page.url()).hash).toBe(hash);
});

for (const [lang, words] of Object.entries({
  en: { column: "Column", add: "Add", picker: "is one of", find: "Find values", values: "Values", clear: "Clear filters", remove: /remove category/i, searchClear: "Clear search", promote: "Apply to dashboard", ops: [["contains", "equals", "starts with", "does not contain", "is one of", "is null", "is not null"], ["between", "=", ">", ">=", "<", "<=", "is null", "is not null"], ["between", "before", "after", "is null", "is not null"], ["is true", "is false", "is null"]] },
  de: { column: "Spalte", add: "Hinzufügen", picker: "ist eines von", find: "Werte finden", values: "Werte", clear: "Filter löschen", remove: /category.*entfernen/i, searchClear: "Suche leeren", promote: "Als Dashboard-Filter übernehmen", ops: [["enthält", "ist gleich", "beginnt mit", "enthält nicht", "ist eines von", "ist NULL", "ist nicht NULL"], ["zwischen", "=", ">", ">=", "<", "<=", "ist NULL", "ist nicht NULL"], ["zwischen", "vor", "nach", "ist NULL", "ist nicht NULL"], ["ist wahr", "ist falsch", "ist NULL"]] },
})) {
  test(`${lang}: typed choices and localized controls`, async ({ page }) => {
    await open(page, lang);
    const many = table(page, "Many");
    await expect(rows(many)).toHaveCount(5);
    await search(many).fill("K51");
    await expect(many.getByRole("button", { name: words.searchClear, exact: true })).toBeVisible();
    await many.getByRole("button", { name: words.searchClear, exact: true }).click();
    await expect(search(many)).toHaveValue("");
    await many.getByRole("button", { name: "+ Filter" }).click();
    for (const [column, index] of [["category", 0], ["number", 1], ["day", 2], ["moment", 2], ["flag", 3]]) {
      await choose(many, new RegExp(words.column), column);
      await expect(many.getByLabel(/Operator/).getByRole("option")).toHaveText(words.ops[index]);
    }
    await choose(many, new RegExp(words.column), "category");
    await choose(many, /Operator/, words.picker);
    await many.getByLabel(words.find, { exact: true }).fill("K51");
    await many.getByRole("group", { name: words.values, exact: true }).getByRole("checkbox", { name: /K51/ }).check();
    await many.getByRole("button", { name: words.add, exact: true }).click();
    await expect(many.getByRole("button", { name: words.remove })).toBeVisible();
    await expect(many.getByRole("button", { name: words.clear, exact: true })).toBeVisible();
    await many.getByRole("button", { name: words.clear, exact: true }).click();
    await expect(many.getByRole("button", { name: words.remove })).toHaveCount(0);
    const sales = table(page);
    await sales.getByRole("button", { name: "+ Filter" }).click();
    await choose(sales, new RegExp(words.column), "region");
    await choose(sales, /Operator/, words.ops[0][1]);
    await sales.getByLabel(lang === "en" ? "Value" : "Wert", { exact: true }).fill("EU");
    await sales.getByRole("button", { name: words.add, exact: true }).click();
    await expect(sales.getByRole("button", { name: new RegExp(`^${words.promote}:`) })).toBeVisible();
  });
}

test("disabled flags and German controls", async ({ page }) => {
  await open(page, "de");
  const disabled = table(page, "Disabled"), sales = table(page);
  await expect(rows(sales)).toHaveCount(5);
  await expect(search(disabled)).toHaveCount(0);
  await expect(disabled.getByRole("button", { name: /filter/i })).toHaveCount(0);
  await expect(search(table(page, "NoSearch"))).toHaveCount(0);
  await expect(table(page, "NoSearch").getByRole("button", { name: /filter/i })).toBeVisible({ timeout: 5000 });
  await expect(search(table(page, "WithoutPills"))).toBeVisible();
  await expect(table(page, "WithoutPills").getByRole("button", { name: /filter/i })).toHaveCount(0);
  await expect(sales.getByRole("button", { name: /filter/i })).toBeVisible({ timeout: 5000 });
  await expect(search(sales)).toBeVisible();
});
