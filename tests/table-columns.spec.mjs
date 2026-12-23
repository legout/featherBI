// Spec 0021 T5 (§4, §5; acceptance examples 5 and 6, footers of 2 and 3). Sales figures are from fixtures/hand/README.md;
// the `exact` rows below are written here by hand, and every expected value is worked out from them, not read off the page.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const LONG = "long text ".repeat(30).trim();
// id, big, dec, ts, url, doc, obj, note, delta
const EXACT = `SELECT * FROM (VALUES
 (1, 9007199254740993::BIGINT, 12345678901234567890.25::DECIMAL(38,2), TIMESTAMP '2025-01-05 14:30:00.123456', 'https://example.com/a?b=1', '{"id":9007199254740993,"tags":["a","b"]}', {'k': 1, 'v': 'x'}, '${LONG}', -5),
 (2, 9007199254740995::BIGINT, 0.50::DECIMAL(38,2), TIMESTAMP '2025-01-05 14:30:00.123457', 'javascript:alert(1)', 'plain', {'k': 2, 'v': 'y'}, 'short', 10),
 (3, 1::BIGINT, 1.25::DECIMAL(38,2), TIMESTAMP '2025-01-06 00:00:00', 'data:text/html,<b>x</b>', '[1,2]', NULL, 'a	b', 20),
 (4, 2::BIGINT, 2.00::DECIMAL(38,2), NULL, 'file:///etc/passwd', NULL, {'k': 4, 'v': NULL}, 'x', 0),
 (5, 3::BIGINT, 3.00::DECIMAL(38,2), NULL, ' https://example.com/space', NULL, NULL, 'x', 5),
 (6, 4::BIGINT, 4.00::DECIMAL(38,2), NULL, 'HTTPS://EXAMPLE.COM/Upper', NULL, NULL, 'x', 5),
 (7, 5::BIGINT, 5.00::DECIMAL(38,2), NULL, 'https://', NULL, NULL, 'x', 5)
) t(id, big, dec, ts, url, doc, obj, note, delta)`;
let dir;
test.beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-columns-"));
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  execFileSync("duckdb", ["-no-agent", "-c", `COPY (${EXACT}) TO 'exact.parquet' (FORMAT PARQUET)`], { cwd: dir, timeout: 30000 });
  const yaml = `title: Column controls
name: table-columns
sources:
  sales: {read: "read_parquet('sales.parquet')"}
  exact: {read: "read_parquet('exact.parquet')"}
dims:
  region: {col: region}
ranges:
  amount: {col: revenue}
date: {col: order_date, default: all}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"}
  - type: table
    title: Formatted
    source: sales
    columns: [order_date, region, channel, revenue]
    fields: {revenue: {label: Rev, format: currency, bar: true}}
    footer: {revenue: sum}
  - type: table
    title: Exact
    source: exact
    columns: [id, big, dec, ts, url, doc, obj, note, delta]
    fields: {url: {link: true}, delta: {bar: true}, id: {heatmap: true}}
    footer: {big: sum, dec: sum, ts: max, id: count, delta: avg}
  - type: table
    title: Initial
    source: sales
    columns: [order_date, region, channel, revenue]
    fields: {revenue: {freeze: left}, channel: {hidden: true}, region: {wrap: true, align: center}}
  - {type: table, title: Pick, source: sales, columns: [order_date, region, channel, revenue], selection: multi, click: region, exclude: [region]}
  - {type: table, title: Local, source: sales, columns: [order_date, region, channel, revenue], selection: multi, page_size: 5}
  - {type: table, title: Single, sql: "SELECT region, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY region ORDER BY region", selection: single, click: region, exclude: [region]}
`;
  for (const [name, prefix] of [["en", ""], ["de", "locale: de-DE\n"]]) {
    fs.writeFileSync(path.join(dir, `${name}.yaml`), prefix + yaml);
    execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", `${name}.html`]), { cwd: dir, stdio: "pipe" });
  }
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const open = async (page, lang = "en") => {
  const errors = [];
  page.on("console", message => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(pathToFileURL(path.join(dir, `${lang}.html`)).href);
  return errors;
};
const table = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}(?: ·|$)`) });
const rows = tile => tile.locator("tbody tr");
const cells = (tile, row) => rows(tile).nth(row).getByRole("cell");
const footer = tile => tile.locator("tfoot").getByRole("cell");
const kpi = page => page.getByRole("group", { name: "Revenue", exact: true });

// WCAG contrast of a text colour on a stack of background colours, as the browser composites them.
const contrast = (page, text, layers) => page.evaluate(([text, layers]) => {
  const pixel = colors => {
    const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    for (const color of colors) Object.assign(c, { fillStyle: color }).fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const [a, b] = [pixel([...layers, text]), pixel(layers)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}, [text, layers]);
const color = (locator, property = "color") => locator.evaluate((node, property) => getComputedStyle(node)[property], property);

test("acceptance 5: label, currency format, proportional data bars and footer total", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await expect(tile.getByRole("columnheader")).toHaveText(["order_date", "region", "channel", "Rev"]);
  await expect(cells(tile, 0)).toHaveText(["2025-01-05", "EU", "Online", "$100.00"]);
  await expect(cells(tile, 7).last()).toHaveText("$270.00");
  // The scale runs from 0 to the greatest value, 270: $100.00 fills 100/270 of its cell, $270.00 all of it.
  const share = row => cells(tile, row).last().evaluate(cell => {
    const bar = cell.querySelector("[aria-hidden]");
    return bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width;
  });
  expect(await share(0)).toBeCloseTo(100 / 270, 2);
  expect(await share(7)).toBeCloseTo(1, 2);
  const cell = cells(tile, 7).last();
  expect(await contrast(page, await color(cell), ["#fff", await color(cell.locator("[aria-hidden]"), "backgroundColor")])).toBeGreaterThanOrEqual(4.5);
  await expect(footer(tile).last()).toContainText("$2,260.50");
  await expect(footer(tile).last()).toContainText("Sum");
  expect(errors).toEqual([]);
});

test("acceptance 2 and 3: the footer follows the table's local search and filter, the KPI does not", async ({ page }) => {
  await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await tile.getByRole("searchbox").fill("Retail");
  await expect(rows(tile)).toHaveCount(6);
  await expect(footer(tile).last()).toContainText("$1,240.50");
  await expect(kpi(page)).toContainText("$2,260.50");
  await tile.getByRole("searchbox").fill("");
  await expect(rows(tile)).toHaveCount(12);
  await tile.getByRole("button", { name: "+ Filter" }).click();
  await tile.getByLabel("Column").selectOption({ label: "Rev" });
  await tile.getByLabel("Minimum").fill("150");
  await tile.getByLabel("Maximum").fill("220");
  await tile.getByRole("button", { name: "Add", exact: true }).click();
  await expect(rows(tile)).toHaveCount(5);
  await expect(footer(tile).last()).toContainText("$910.00"); // 150 + 200 + 220 + 180 + 160
  await expect(kpi(page)).toContainText("$2,260.50");
});

test("acceptance 5: only http and https values become links; every other value stays text", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", dialog => { dialogs++; dialog.dismiss(); });
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  const url = row => cells(tile, row).nth(4);
  for (const [row, href] of [[0, "https://example.com/a?b=1"], [5, "https://example.com/Upper"]]) {
    const link = url(row).getByRole("link");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await link.evaluate(a => a.href)).toBe(href);
  }
  await expect(url(5)).toHaveText("HTTPS://EXAMPLE.COM/Upper"); // the text stays as written
  for (const [row, text] of [[1, "javascript:alert(1)"], [2, "data:text/html,<b>x</b>"], [3, "file:///etc/passwd"], [4, "https://example.com/space"], [6, "https://"]]) {
    await expect(url(row)).toContainText(text);
    await expect(url(row).locator("a")).toHaveCount(0);
  }
  await expect(tile.locator("tbody b")).toHaveCount(0); // markup-shaped data is text
  expect(dialogs).toBe(0);
});

test("exact values: cells and footer keep every digit of a BIGINT, a DECIMAL and a TIMESTAMP", async ({ page }) => {
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  await expect(cells(tile, 0).nth(1)).toHaveText("9,007,199,254,740,993");
  await expect(cells(tile, 0).nth(2)).toHaveText("12,345,678,901,234,567,890.25");
  await expect(cells(tile, 0).nth(3)).toHaveText("2025-01-05 14:30:00.123456");
  await expect(cells(tile, 1).nth(3)).toHaveText("2025-01-05 14:30:00.123457");
  // count id: 7; sum big: 2 × 9007199254740994 + 15; sum dec: …890.25 + 0.50 + 1.25 + 14.00; max ts; avg delta: 40 / 7.
  await expect(footer(tile)).toHaveText(["Count7", "Sum18,014,398,509,482,003", "Sum12,345,678,901,234,567,906.00", "Maximum2025-01-06 00:00:00", "", "", "", "", "Average5.71"]);
});

test("a negative bar lies left of zero and is outlined; a heatmap keeps the text readable", async ({ page }) => {
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  // delta runs from -5 to 20: zero lies at 5/25 = 20 % of the cell.
  const bar = row => cells(tile, row).nth(8).evaluate(cell => {
    const [b, box] = [cell.querySelector("[aria-hidden]"), cell.querySelector("[aria-hidden]").parentElement.getBoundingClientRect()];
    const at = b.getBoundingClientRect();
    return { left: (at.left - box.left) / box.width, width: at.width / box.width, outline: getComputedStyle(b).outlineStyle };
  });
  const [negative, positive] = [await bar(0), await bar(1)];
  expect(negative.left).toBeCloseTo(0, 2);
  expect(negative.width).toBeCloseTo(0.2, 2);
  expect(negative.outline).toBe("dashed");
  expect(positive.left).toBeCloseTo(0.2, 2);
  expect(positive.width).toBeCloseTo(0.4, 2); // 10 of 25
  expect(positive.outline).toBe("none");
  await expect(cells(tile, 0).nth(8)).toHaveText("-5");
  const [least, greatest] = [cells(tile, 0).first(), cells(tile, 6).first()];
  expect(await color(least, "backgroundColor")).not.toBe(await color(greatest, "backgroundColor"));
  for (const theme of ["light", "night"]) {
    if (theme === "night") await page.getByRole("checkbox", { name: /dark/i }).check();
    expect(await contrast(page, await color(greatest), [await color(greatest, "backgroundColor")])).toBeGreaterThanOrEqual(4.5);
  }
});
