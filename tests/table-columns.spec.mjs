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
// #440. Rows 1 and 3 share a moment, 1 and 2 an hour; a millisecond Date would merge the moments of rows 1 and 2.
const TIMES = `SELECT * FROM (VALUES (1, TIMESTAMP '2025-01-03 04:05:06.123456', TIME '12:34:56.789'), (2, TIMESTAMP '2025-01-03 04:05:06.123457', TIME '12:34:56.789'), (3, TIMESTAMP '2025-01-03 04:05:06.123456', TIME '01:02:03'), (4, TIMESTAMP '2025-01-04 00:00:00', TIME '23:59:59'), (5, NULL, NULL)) t(id, moment, h)`;
// Three rows that are equal in every column, under a column name the table's own row key once had.
const TWINS = "SELECT * FROM (VALUES (1, 'a'), (1, 'a'), (2, 'b'), (1, 'a')) t(__fb_key, txt)";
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
  times: {read: "(${TIMES})"}
  ids: {read: "(SELECT * FROM (VALUES (1), (2)) t(id))"}
  refs: {read: "(SELECT * FROM (VALUES (3::BIGINT), (9007199254740993::BIGINT)) t(ref))"}
dims:
  region: {col: region}
  id: {col: id}
  ref: {col: ref}
  moment: {col: moment}
  h: {col: h}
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
  - {type: table, title: Paged pick, source: sales, columns: [order_date, region, channel, revenue], selection: multi, click: region, exclude: [region], page_size: 3}
  - {type: table, title: Twins, sql: "${TWINS}", selection: multi, page_size: 2}
  - {type: table, title: One twin, sql: "${TWINS}", selection: single}
  - {type: kpi, title: Events, sql: "SELECT COUNT(*) AS value FROM times WHERE {{filters:times}}"}
  - {type: table, title: Moments, source: times, columns: [id, moment, h], selection: multi, click: moment, exclude: [moment]}
  - {type: table, title: Hours, sql: "SELECT id, h FROM times ORDER BY id", selection: single, click: h, exclude: [h]}
  - {type: table, title: Phone, source: sales, columns: [region, channel, order_date, revenue], summaries: charts, fields: {region: {freeze: left}, revenue: {label: Rev}}, page_size: 3, selection: multi, click: region, exclude: [region]}
  - {type: table, title: Pins, source: sales, columns: [order_date, region, channel, revenue], fields: {region: {freeze: left}, channel: {freeze: left}, order_date: {freeze: right}}, footer: {revenue: sum}}
  - {type: table, title: Blank, sql: 'SELECT region, channel AS " ", revenue FROM sales ORDER BY ALL', fields: {region: {label: ""}}}
  - {type: table, title: Ties, sql: "SELECT * FROM (VALUES (1, 'a'), (2, 'a'), (3, 'z'), (4, 'a')) t(id, txt)", selection: multi, page_size: 2}
  - {type: table, title: Decimal refs, sql: "SELECT ref::DECIMAL(20,0) AS ref FROM refs ORDER BY ref", selection: multi, click: ref, exclude: [ref]}
  - {type: table, title: Nocase, sql: "SELECT region COLLATE NOCASE AS region FROM (VALUES ('EU'), ('eu'), ('US')) t(region)", selection: multi, click: region, exclude: [region]}
  - {type: table, title: Text ids, sql: "SELECT * FROM (VALUES ('1'), ('01'), ('2'), ('Other')) t(id)", selection: multi, click: id, exclude: [id]}
  - {type: table, title: Base name, sql: "SELECT * FROM (VALUES (NULL, 'A'), (NULL, 'B')) t(__fb_base, txt)", selection: single}
  - {type: table, title: Rowclick, sql: "SELECT region, channel, '[1, 2]' AS doc FROM sales ORDER BY ALL", click: region, exclude: [region]}
  - {type: table, title: Otherclick, sql: "SELECT region, channel, '[1, 2]' AS doc FROM sales ORDER BY ALL", click: region, exclude: [region]}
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
  await tile.getByRole("combobox", { name: "Column", exact: true }).selectOption({ label: "Rev" });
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

// Column controls (spec 0021 §4).
// The keyboard's way through a column menu: its button, then the arrow keys to an item.
const headers = tile => tile.getByRole("columnheader");
const menuButton = (tile, column) => tile.getByRole("button", { name: `Options for ${column}`, exact: true });
async function menuKey(tile, column, item, { options = "Options for" } = {}) {
  const page = tile.page();
  const menu = tile.getByRole("menu");
  if (!(await menu.isVisible())) {
    await tile.getByRole("button", { name: `${options} ${column}`, exact: true }).focus();
    await page.keyboard.press("Enter");
  }
  await expect(menu).toBeVisible();
  for (let i = 0; i < 20 && (await page.evaluate(() => document.activeElement.textContent)) !== item; i++) await page.keyboard.press("ArrowDown");
  await expect(menu.getByText(item, { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
}
const width = locator => locator.evaluate(node => node.getBoundingClientRect().width);
const inView = locator => locator.evaluate(node => {
  const [at, view] = [node.getBoundingClientRect(), node.closest(".fb-table-view").getBoundingClientRect()];
  return at.left >= view.left - 1 && at.right <= view.right + 1;
});

test("acceptance 5: pin, hide, wrap and widen a column from the keyboard alone; all hidden offers Show all columns", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);

  // Pin order_date left: it sticks, and the focus stays on its menu button through the redraw.
  await menuKey(tile, "order_date", "Pin left");
  await expect(headers(tile).first()).toHaveText("order_date");
  expect(await color(headers(tile).first(), "position")).toBe("sticky");
  expect(await color(cells(tile, 0).first(), "position")).toBe("sticky");
  await expect(menuButton(tile, "order_date")).toBeFocused();
  await menuKey(tile, "order_date", "Unpin");
  expect(await color(headers(tile).first(), "position")).not.toBe("sticky");
  await menuKey(tile, "order_date", "Pin left");

  // Hide channel: the focus moves to the Columns button, which says how many are hidden.
  await menuKey(tile, "channel", "Hide column");
  await expect(headers(tile)).toHaveText(["order_date", "region", "Rev"]);
  const columns = tile.getByRole("button", { name: /^Columns/ });
  await expect(columns).toBeFocused();
  await expect(columns).toContainText("1 hidden");

  // Wrap region: its cells may break their text; the menu says so the next time it opens.
  expect(await color(cells(tile, 0).nth(1).locator("div"), "whiteSpace")).toBe("nowrap");
  await menuKey(tile, "region", "Wrap text");
  expect(await color(cells(tile, 0).nth(1).locator("div"), "whiteSpace")).toBe("normal");
  await menuButton(tile, "region").focus();
  await page.keyboard.press("Enter");
  await expect(tile.getByRole("menuitemcheckbox", { name: "Wrap text" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(tile.getByRole("menu")).toBeHidden();
  await expect(menuButton(tile, "region")).toBeFocused();

  // Widen Rev twice without leaving the menu: one step is a third of the 100 px minimum width, 33 px.
  const rev = headers(tile).last();
  const before = await width(rev);
  await menuKey(tile, "Rev", "Wider");
  await page.keyboard.press("Enter");
  expect(Math.abs((await width(rev)) - (before + 66))).toBeLessThanOrEqual(1);
  await expect(tile.getByText(`Rev: ${Math.round(before + 66)} px wide`, { exact: true })).toBeVisible();
  await menuKey(tile, "Rev", "Narrower");
  expect(Math.abs((await width(rev)) - (before + 33))).toBeLessThanOrEqual(1);
  await menuKey(tile, "Rev", "Auto-fit width");
  expect(Math.abs((await width(rev)) - before)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(menuButton(tile, "Rev")).toBeFocused();

  for (const column of ["order_date", "region", "Rev"]) await menuKey(tile, column, "Hide column");
  await expect(tile.getByText("All columns are hidden.")).toBeVisible();
  await expect(headers(tile)).toHaveCount(0);
  await expect(columns).toBeFocused();
  // Tab leads on to the recovery button, past the Copy button and the table's scroll viewport.
  const showAll = tile.getByRole("button", { name: "Show all columns" });
  for (let i = 0; i < 4 && !(await showAll.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(showAll).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(headers(tile)).toHaveText(["order_date", "region", "channel", "Rev"]);
  await expect(columns).toBeFocused();
  await expect(rows(tile)).toHaveCount(12);
  expect(errors).toEqual([]);
});

test("column menu: Escape restores focus, sort and filter act on the column, copy carries exact page values", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  await menuKey(tile, "delta", "Sort descending");
  await expect(headers(tile).last()).toHaveAttribute("aria-sort", "descending");
  await expect(cells(tile, 0).last()).toHaveText("20");
  await expect(menuButton(tile, "delta")).toBeFocused();
  expect(await inView(menuButton(tile, "delta"))).toBe(true);
  await menuKey(tile, "delta", "Clear sort");
  await expect(headers(tile).last()).not.toHaveAttribute("aria-sort", /./);
  await menuKey(tile, "dec", "Copy column values");
  await expect(tile.getByText("Copied 7 values of this page", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("12345678901234567890.25\n0.50\n1.25\n2.00\n3.00\n4.00\n5.00");
  await menuKey(tile, "big", "Add filter on this column");
  await expect(tile.getByRole("combobox", { name: "Column", exact: true })).toBeFocused();
  await expect(tile.getByRole("combobox", { name: "Column", exact: true })).toHaveValue("big");
});

test("pinned columns stick at the offsets of the columns pinned before them while the others scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 }); // room for three pinned columns beside the scrolling ones
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  await menuKey(tile, "id", "Pin left");
  await menuKey(tile, "big", "Pin left");
  await menuKey(tile, "delta", "Pin right");
  await expect(headers(tile)).toHaveText(["id", "big", "dec", "ts", "url", "doc", "obj", "note", "delta"]);
  const boxes = () => tile.locator(".fb-table-view").evaluate(view => {
    const at = node => node.getBoundingClientRect();
    const [id, big, , , , , , , delta] = [...view.querySelectorAll("tbody tr:first-child td")].map(at);
    return { view: at(view), id, big, delta, clientWidth: view.clientWidth };
  });
  await tile.locator(".fb-table-view").evaluate(view => { view.scrollLeft = 300; });
  const shown = await boxes();
  expect(shown.id.left).toBeCloseTo(shown.view.left, 0);
  expect(shown.big.left).toBeCloseTo(shown.id.right, 0);
  expect(shown.delta.right).toBeCloseTo(shown.view.left + shown.clientWidth, 0);
  expect(await color(cells(tile, 0).nth(1), "backgroundColor")).not.toMatch(/, 0\)|transparent/); // solid over what scrolls under it
});

test("the Columns list hides and shows columns; the search reads the visible columns only", async ({ page }) => {
  await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await tile.getByRole("button", { name: /^Columns/ }).click();
  const list = tile.getByRole("group", { name: "Columns", exact: true });
  await expect(list.getByRole("checkbox")).toHaveCount(4);
  await list.getByRole("checkbox", { name: "region" }).uncheck();
  await expect(headers(tile)).toHaveText(["order_date", "channel", "Rev"]);
  await expect(tile.getByRole("button", { name: /^Columns/ })).toContainText("1 hidden");
  await page.keyboard.press("Escape");
  await expect(tile.getByRole("button", { name: /^Columns/ })).toBeFocused();
  // "EU" stands in the hidden region column only: no visible column matches, and no row shows a match it cannot mark.
  await tile.getByRole("searchbox").fill("EU");
  await expect(tile.getByText("No rows")).toBeVisible();
  await tile.getByRole("button", { name: /^Columns/ }).click();
  await list.getByRole("button", { name: "Show all" }).click();
  await expect(headers(tile)).toHaveCount(4);
  await expect(rows(tile)).toHaveCount(6);
});

test("fields set the initial view: frozen, hidden, wrapped and aligned columns", async ({ page }) => {
  await open(page);
  const tile = table(page, "Initial");
  await expect(rows(tile)).toHaveCount(12);
  await expect(headers(tile)).toHaveText(["revenue", "order_date", "region"]);
  expect(await color(headers(tile).first(), "position")).toBe("sticky");
  await expect(tile.getByRole("button", { name: /^Columns/ })).toContainText("1 hidden");
  const region = cells(tile, 0).nth(2);
  expect(await color(region, "textAlign")).toBe("center");
  expect(await color(region.locator("div"), "whiteSpace")).toBe("normal");
});

test("the drag handle resizes its column and is not a sort", async ({ page }) => {
  await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  const region = headers(tile).nth(1);
  const before = await region.boundingBox();
  await page.mouse.move(before.x + before.width - 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 48, before.y + before.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(Math.abs((await width(region)) - (before.width + 50))).toBeLessThanOrEqual(2);
  await expect(region).not.toHaveAttribute("aria-sort", /./);
});

test("Floor: at 320 px and doubled text the page does not overflow, menus stay in the window, targets are 24 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, "de");
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= 320);
  const button = tile.getByRole("button", { name: "Optionen für Rev", exact: true });
  const size = await button.boundingBox();
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
  await menuKey(tile, "Rev", "Links anheften", { options: "Optionen für" });
  await expect(button).toBeFocused();
  expect(await inView(button)).toBe(true);
  expect(await fits()).toBe(true);
  await button.press("Enter");
  const menu = tile.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toContainText(["Aufsteigend sortieren", "Absteigend sortieren", "Filter für diese Spalte hinzufügen", "Rechts anheften", "Lösen", "Breiter", "Schmaler", "Breite automatisch anpassen", "Spaltenwerte kopieren", "Spalte ausblenden"]);
  const box = await menu.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await fits()).toBe(true);
  await page.keyboard.press("Escape");
  await tile.getByRole("button", { name: /^Spalten( |$)/ }).click();
  await expect(tile.getByRole("group", { name: "Spalten", exact: true }).getByRole("button", { name: "Alle anzeigen" })).toBeVisible();
  expect(await fits()).toBe(true);
});

// Row viewer (spec 0021 §5).
const viewer = tile => tile.getByRole("dialog", { name: "Row viewer" });
const clipboard = page => page.evaluate(() => navigator.clipboard.readText());

test("acceptance 6: Inspect row opens the row viewer with every field; Escape closes it and restores the focus", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await tile.getByRole("button", { name: "Inspect row 1", exact: true }).focus();
  await page.keyboard.press("Enter");
  const drawer = viewer(tile);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading")).toHaveText("Row 1 of 12");
  await expect(drawer.getByRole("term")).toHaveText(["order_date", "region", "channel", "Rev"]);
  await expect(drawer.getByRole("definition")).toHaveText(["2025-01-05", "EU", "Online", "100.00"]);
  expect(await drawer.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await expect(drawer.getByRole("button", { name: "Previous row" })).toHaveAttribute("aria-disabled", "true");
  await drawer.getByRole("button", { name: "Next row" }).focus();
  await page.keyboard.press("Enter");
  await expect(drawer.getByRole("heading")).toHaveText("Row 2 of 12");
  await expect(drawer.getByRole("definition")).toHaveText(["2025-01-05", "US", "Online", "200.00"]);
  await expect(drawer.getByRole("button", { name: "Next row" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(tile.getByRole("button", { name: "Inspect row 2", exact: true })).toBeFocused();
  await expect(rows(tile)).toHaveCount(12); // nothing changed
  expect(errors).toEqual([]);
});

test("row viewer and copies carry exact values: BIGINT, DECIMAL, microseconds, JSON and structs", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const tile = table(page, "Exact");
  await expect(rows(tile)).toHaveCount(7);
  const drawer = viewer(tile);
  // Enter on a short plain cell is nothing; on a JSON cell it opens the viewer at that field.
  await cells(tile, 0).first().click();
  await page.keyboard.press("Enter");
  await expect(drawer).toBeHidden();
  const doc = cells(tile, 0).nth(5);
  await doc.click();
  await expect(doc).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Copy doc", exact: true })).toBeFocused();
  const value = name => drawer.locator("div").filter({ has: page.getByRole("term").filter({ hasText: new RegExp(`^${name}$`) }) }).getByRole("definition");
  expect(await value("big").innerText()).toBe("9007199254740993");
  expect(await value("dec").innerText()).toBe("12345678901234567890.25");
  expect(await value("ts").innerText()).toBe("2025-01-05 14:30:00.123456");
  expect(await value("doc").innerText()).toBe('{\n  "id": 9007199254740993,\n  "tags": [\n    "a",\n    "b"\n  ]\n}');
  expect(await value("obj").innerText()).toBe('{\n  "k": 1,\n  "v": "x"\n}');
  expect(await value("note").innerText()).toBe(LONG);
  await drawer.getByRole("button", { name: "Copy dec", exact: true }).click();
  await expect(drawer.getByText("Copied dec", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("12345678901234567890.25");
  await drawer.getByRole("button", { name: "Copy row as JSON" }).click();
  await expect(drawer.getByText("Copied the row as JSON", { exact: true })).toBeVisible();
  const json = await clipboard(page);
  expect(json).toContain('"big": "9007199254740993"'); // as text: a JSON number would lose the last digit in most readers
  expect(JSON.parse(json)).toEqual({ id: 1, big: "9007199254740993", dec: "12345678901234567890.25", ts: "2025-01-05 14:30:00.123456", url: "https://example.com/a?b=1", doc: '{"id":9007199254740993,"tags":["a","b"]}', obj: { k: 1, v: "x" }, note: LONG, delta: -5 });
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(doc).toBeFocused();

  // A cut-off cell opens it by double click; markup-shaped data stays text.
  await cells(tile, 0).nth(7).dblclick();
  await expect(drawer.getByRole("button", { name: "Copy note", exact: true })).toBeFocused();
  await drawer.getByRole("button", { name: "Next row" }).click();
  await drawer.getByRole("button", { name: "Next row" }).click();
  expect(await value("url").innerText()).toBe("data:text/html,<b>x</b>");
  await expect(drawer.locator("b")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(tile.getByRole("button", { name: "Inspect row 3", exact: true })).toBeFocused();

  // A focused cell: the arrow keys move, Ctrl+C copies its exact value, not the page's rounding of it.
  await cells(tile, 1).nth(2).click();
  await page.keyboard.press("ArrowRight");
  await expect(cells(tile, 1).nth(3)).toBeFocused();
  await page.keyboard.press("Control+c");
  await expect(tile.getByText("Copied the cell's value", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("2025-01-05 14:30:00.123457");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(cells(tile, 0).nth(1)).toBeFocused();
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("9007199254740993");
  // #440: one cell is one TSV field. A value with a tab is quoted, alone and among its column's values, as in a row.
  await cells(tile, 2).nth(7).click(); // 'a<TAB>b'
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe('"a\tb"');
  await menuKey(tile, "note", "Copy column values");
  await expect.poll(() => clipboard(page)).toBe([LONG, "short", '"a\tb"', "x", "x", "x", "x"].join("\n"));
});

test("Floor: the row viewer fits a 320 px window at doubled text, in German", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, "de");
  const tile = table(page, "Formatted");
  await expect(rows(tile)).toHaveCount(12);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const inspect = tile.getByRole("button", { name: "Zeile 1 ansehen", exact: true });
  const size = await inspect.boundingBox();
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
  await inspect.click();
  const drawer = tile.getByRole("dialog", { name: "Zeilenansicht" });
  await expect(drawer.getByRole("heading")).toHaveText("Zeile 1 von 12");
  for (const name of ["Vorherige Zeile", "Nächste Zeile", "Schließen", "Zeile als JSON kopieren", "order_date kopieren"]) await expect(drawer.getByRole("button", { name, exact: true })).toBeVisible();
  const box = await drawer.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
});

// Selection, copy and Download selected (spec 0021 §5).
const check = (tile, n) => tile.getByRole("checkbox", { name: `Select row ${n}`, exact: true });
const copy = tile => tile.getByRole("button", { name: /^Copy selected rows or the focused cell/ });

test("acceptance 6: checking a row cross-filters by its region, keeps all rows with the matching ones checked, and Ctrl+C copies them", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page);
  const tile = table(page, "Pick");
  await expect(rows(tile)).toHaveCount(12);
  await check(tile, 1).focus(); // 2025-01-05 EU Online 100.00
  await page.keyboard.press("Space");
  await expect(kpi(page)).toContainText("$850.00");
  await expect(rows(tile)).toHaveCount(12); // exclude: [region] keeps every row
  // The six EU rows are the odd ones in the fixture's order; the focus is still on the box that was checked.
  for (const n of [1, 3, 5, 7, 9, 11]) await expect(check(tile, n)).toBeChecked();
  for (const n of [2, 4, 6, 8, 10, 12]) await expect(check(tile, n)).not.toBeChecked();
  await expect(check(tile, 1)).toBeFocused();
  await expect(copy(tile)).toContainText("6 selected");
  expect(page.url()).toContain("region=EU");
  await page.keyboard.press("Control+c");
  await expect(tile.getByText("Copied 6 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe([
    "order_date\tregion\tchannel\trevenue",
    "2025-01-05\tEU\tOnline\t100.00",
    "2025-01-15\tEU\tRetail\t150.00",
    "2025-02-05\tEU\tOnline\t120.00",
    "2025-02-15\tEU\tRetail\t180.00",
    "2025-03-05\tEU\tOnline\t140.00",
    "2025-03-15\tEU\tRetail\t160.00",
  ].join("\n"));

  // Another table's checkboxes follow the same filter; unchecking a row takes its value out for every tile.
  const single = table(page, "Single");
  await expect(single.getByRole("checkbox", { name: "Select row 1", exact: true })).toBeChecked();
  await check(tile, 2).check(); // a US row: both regions
  await expect(kpi(page)).toContainText("$2,260.50");
  for (const n of [1, 2, 12]) await expect(check(tile, n)).toBeChecked();
  await check(tile, 3).uncheck(); // an EU row: EU leaves the set
  await expect(kpi(page)).toContainText("$1,410.50");
  await expect(check(tile, 1)).not.toBeChecked();
  await expect(check(tile, 2)).toBeChecked();
  // Select all on this page: every region of the page; again: none.
  // From the keyboard, and the focus stays on the page's checkbox through each redraw.
  const all = tile.getByRole("checkbox", { name: "Select all rows on this page" });
  await all.focus();
  await page.keyboard.press("Space");
  await expect(kpi(page)).toContainText("$2,260.50");
  await expect(check(tile, 1)).toBeChecked();
  await expect.poll(() => page.url()).toContain("region=");
  await expect(all).toBeChecked();
  await expect(all).toBeFocused();
  await page.keyboard.press("Space");
  await expect(kpi(page)).toContainText("$2,260.50");
  await expect(check(tile, 1)).not.toBeChecked();
  expect(page.url()).not.toContain("region=");
  await expect(all).toBeFocused();
  expect(errors).toEqual([]);
});

test("selection: single on a sql: table sets one value of the dimension its column names", async ({ page }) => {
  await open(page);
  const tile = table(page, "Single");
  await expect(rows(tile)).toHaveCount(2);
  await expect(tile.getByRole("checkbox", { name: "Select all rows on this page" })).toHaveCount(0);
  await check(tile, 2).check(); // US
  await expect(kpi(page)).toContainText("$1,410.50");
  await check(tile, 1).check(); // EU replaces US
  await expect(kpi(page)).toContainText("$850.00");
  await expect(check(tile, 2)).not.toBeChecked();
  await expect(rows(tile)).toHaveCount(2);
  await check(tile, 1).uncheck();
  await expect(kpi(page)).toContainText("$2,260.50");
});

test("a table's own selection: kept across pages, copied as TSV, offered as Download selected, and local", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const tile = table(page, "Local");
  await expect(rows(tile)).toHaveCount(5);
  const download = tile.getByRole("combobox", { name: "Download Local" });
  await expect(download.locator("optgroup")).toHaveCount(0);
  await check(tile, 2).check(); // 2025-01-05 US Online 200.00
  await tile.getByRole("button", { name: "Next page" }).click();
  await expect(check(tile, 6)).toBeVisible();
  await check(tile, 8).check(); // 2025-02-25 US Retail 270.00
  await expect(copy(tile)).toContainText("2 selected");
  await expect(kpi(page)).toContainText("$2,260.50"); // no filter
  expect(page.url()).not.toContain("region");
  // Sorted by revenue descending, the copy and the file follow the sort; the first page shows row 8 checked.
  await menuKey(tile, "revenue", "Sort descending");
  await expect(cells(tile, 0)).toHaveText(["2025-02-25", "US", "Retail", "270.00"]);
  await expect(check(tile, 1)).toBeChecked();
  await copy(tile).click();
  await expect(tile.getByText("Copied 2 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("order_date\tregion\tchannel\trevenue\n2025-02-25\tUS\tRetail\t270.00\n2025-01-05\tUS\tOnline\t200.00");
  await expect(download.locator("optgroup")).toHaveAttribute("label", "Download selected");
  const saved = page.waitForEvent("download");
  await download.selectOption("selected:csv");
  const target = path.join(dir, "selected.csv");
  await (await saved).saveAs(target);
  expect(fs.readFileSync(target, "utf8").trim().split(/\r?\n/)).toEqual(["order_date,region,channel,revenue", "2025-02-25,US,Retail,270.00", "2025-01-05,US,Online,200.00"]);
  // Select all on this page adds its five rows to the one already checked there; a local filter ends the selection.
  await tile.getByRole("checkbox", { name: "Select all rows on this page" }).check();
  await expect(copy(tile)).toContainText("6 selected"); // rows 1–5 of the sort, one of them selected before, and 200.00 on page 2
  await tile.getByRole("searchbox").fill("Retail");
  await expect(rows(tile)).toHaveCount(5);
  await expect(copy(tile).getByText(/\d selected$/)).toBeHidden();
  await expect(download.locator("optgroup")).toHaveCount(0);
  await expect(check(tile, 1)).not.toBeChecked();
});

// #440 (joint review of #417 to #419): what is checked is exactly what is copied and saved.
test("equal rows are checked one at a time and stay so across pages and sorts; a column named __fb_key is kept", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page);
  const tile = table(page, "Twins");
  await expect(rows(tile)).toHaveCount(2);
  await expect(headers(tile).filter({ hasText: /^(__fb_key|txt)/ })).toHaveCount(2);
  await expect(cells(tile, 0)).toHaveText(["1", "a"]);
  await check(tile, 1).check();
  await expect(check(tile, 2)).not.toBeChecked(); // an equal row, not the same row
  await expect(copy(tile)).toContainText("1 selected");
  await tile.getByRole("button", { name: "Next page" }).click();
  await expect(check(tile, 3)).not.toBeChecked();
  await expect(check(tile, 4)).not.toBeChecked();
  await check(tile, 4).check(); // the third of the equal rows
  await expect(copy(tile)).toContainText("2 selected");
  await tile.getByRole("button", { name: "Previous page" }).click();
  await expect(check(tile, 1)).toBeChecked();
  await expect(check(tile, 2)).not.toBeChecked();
  // Sorted the other way round and on one page: the two checked rows, of the three equal ones, and not the other row.
  await menuKey(tile, "txt", "Sort descending");
  await tile.getByLabel("Rows per page").selectOption("10");
  await expect(rows(tile)).toHaveCount(4);
  await expect(cells(tile, 0)).toHaveText(["2", "b"]);
  await expect(check(tile, 1)).not.toBeChecked();
  await expect(tile.locator("tbody").getByRole("checkbox", { checked: true })).toHaveCount(2);
  await copy(tile).click();
  await expect(tile.getByText("Copied 2 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("__fb_key\ttxt\n1\ta\n1\ta");
  const saved = page.waitForEvent("download");
  await tile.getByRole("combobox", { name: "Download Twins" }).selectOption("selected:csv");
  const target = path.join(dir, "twins.csv");
  await (await saved).saveAs(target);
  expect(fs.readFileSync(target, "utf8").trim().split(/\r?\n/)).toEqual(["__fb_key,txt", "1,a", "1,a"]);
  // selection: single keeps one row, also among equal ones.
  const one = table(page, "One twin");
  await check(one, 1).check();
  await expect(check(one, 2)).not.toBeChecked();
  await check(one, 2).check();
  await expect(check(one, 1)).not.toBeChecked();
  await expect(one.locator("tbody").getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(copy(one)).toContainText("1 selected");
  expect(errors).toEqual([]);
});

test("a click: table copies and counts every checked row, not only those of the page it shows", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const tile = table(page, "Paged pick");
  await expect(rows(tile)).toHaveCount(3);
  await check(tile, 1).check(); // EU: six of the twelve rows (fixtures/hand/README.md), two of them on this page
  await expect(kpi(page)).toContainText("$850.00");
  await expect(check(tile, 3)).toBeChecked();
  await expect(check(tile, 2)).not.toBeChecked();
  await expect(copy(tile)).toContainText("6 selected");
  const eu = ["order_date\tregion\tchannel\trevenue", "2025-01-05\tEU\tOnline\t100.00", "2025-01-15\tEU\tRetail\t150.00", "2025-02-05\tEU\tOnline\t120.00", "2025-02-15\tEU\tRetail\t180.00", "2025-03-05\tEU\tOnline\t140.00", "2025-03-15\tEU\tRetail\t160.00"].join("\n");
  await check(tile, 1).focus();
  await page.keyboard.press("Control+c");
  await expect(tile.getByText("Copied 6 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe(eu);
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await tile.getByRole("button", { name: "Next page" }).click();
  await expect(check(tile, 5)).toBeChecked(); // 2025-02-05 EU: the only checked row of this page
  await expect(copy(tile)).toContainText("6 selected");
  await copy(tile).click();
  await expect.poll(() => clipboard(page)).toBe(eu);
  await check(tile, 5).uncheck();
  await expect(copy(tile).getByText(/\d selected$/)).toBeHidden();
});

test("TIMESTAMP and TIME columns are click: dimensions: a row checks the rows of its exact value", async ({ page }) => {
  const errors = await open(page);
  const events = page.getByRole("group", { name: "Events", exact: true });
  const moments = table(page, "Moments");
  await expect(rows(moments)).toHaveCount(5);
  await expect(cells(moments, 0)).toHaveText(["1", "2025-01-03 04:05:06.123456", "12:34:56.789"]);
  for (const n of [1, 2, 3, 4]) await expect(check(moments, n)).toBeEnabled();
  await expect(check(moments, 5)).toBeDisabled(); // NULL is no value of the dimension
  await check(moments, 1).check();
  await expect(events).toContainText("2"); // rows 1 and 3; row 2 is a microsecond later
  await expect(check(moments, 3)).toBeChecked();
  for (const n of [2, 4]) await expect(check(moments, n)).not.toBeChecked();
  await expect(copy(moments)).toContainText("2 selected");
  const hours = table(page, "Hours");
  await expect(cells(hours, 0)).toHaveText(["1", "12:34:56.789"]);
  await expect(check(hours, 4)).toBeEnabled();
  await expect(check(hours, 5)).toBeDisabled();
  await check(hours, 2).check(); // 12:34:56.789: rows 1 and 2, of which row 1 has the checked moment
  await expect(events).toContainText("1");
  await expect(check(hours, 1)).toBeChecked();
  await expect(check(hours, 3)).not.toBeChecked();
  await check(moments, 1).uncheck();
  await expect(events).toContainText("2");
  expect(errors).toEqual([]);
});

test("Copy with every column hidden says to show a field, and copies again once one is shown", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const tile = table(page, "Local");
  await expect(rows(tile)).toHaveCount(5);
  await check(tile, 1).check();
  await tile.getByRole("button", { name: /^Columns/ }).click();
  for (const box of await tile.getByRole("group", { name: "Columns", exact: true }).getByRole("checkbox").all()) await box.uncheck();
  await page.keyboard.press("Escape");
  await expect(tile.getByText("All columns are hidden.")).toBeVisible();
  await copy(tile).click();
  await expect(tile.getByText("Show a field to copy the selected rows", { exact: true })).toBeVisible();
  await expect(tile.getByText(/Parser Error/)).toHaveCount(0);
  await tile.getByRole("button", { name: "Show all columns" }).click();
  await copy(tile).click();
  await expect(tile.getByText("Copied 1 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("order_date\tregion\tchannel\trevenue\n2025-01-05\tEU\tOnline\t100.00");
});

test("Copy with nothing selected says what to do; selection controls are 24 px targets and German", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, "de");
  const tile = table(page, "Local");
  await expect(rows(tile)).toHaveCount(5);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await tile.getByRole("button", { name: /^Ausgewählte Zeilen oder die fokussierte Zelle kopieren/ }).click();
  await expect(tile.getByText("Zeilen oder eine Zelle zum Kopieren auswählen", { exact: true })).toBeVisible();
  const box = tile.getByRole("checkbox", { name: "Zeile 1 auswählen", exact: true });
  const target = await box.locator("xpath=..").boundingBox();
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(24);
  await box.check();
  await expect(tile.getByRole("button", { name: /^Ausgewählte Zeilen/ })).toContainText("1 ausgewählt");
  await expect(tile.getByRole("checkbox", { name: "Alle Zeilen dieser Seite auswählen" })).toBeVisible();
  await expect(tile.getByRole("combobox", { name: /Local/ }).locator("optgroup")).toHaveAttribute("label", "Auswahl herunterladen");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true);
});

// Focus, pinned columns, names and the row click (#442). Geometry and hit-testing, as a reader's eye and pointer meet the page.
// Whether the focused control can be seen: whole in the window (a cell wider than its table's viewport: from its start,
// as much as the viewport holds), and the topmost thing at its centre and at its edges,
// so not under a pinned column, the sticky header, the footer or anything else that is not its own cell.
const focusSeen = page => page.evaluate(() => {
  const node = document.activeElement;
  if (!node || node === document.body) return "BODY";
  const [whole, frame] = [node.getBoundingClientRect(), (node.tagName === "TD" ? node.closest("table").parentElement : document.documentElement).getBoundingClientRect()];
  const box = { left: whole.left, top: whole.top, right: Math.min(whole.right, frame.right), bottom: Math.min(whole.bottom, frame.bottom) };
  Object.assign(box, { width: box.right - box.left, height: box.bottom - box.top });
  if (box.width <= 0 || box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) return `${node.getAttribute("aria-label") ?? node.textContent}: outside the window at x ${Math.round(box.left)}–${Math.round(box.right)}, y ${Math.round(box.top)}–${Math.round(box.bottom)}`;
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  const points = [[x, y], [box.left + 2, y], [box.right - 2, y], [x, box.top + 2], [x, box.bottom - 2]]; // the centre and the middle of each edge: a corner may be rounded off
  // In a table the control's own cell may hold the point (a checkbox in its 24 px label, the resize handle at a header's edge).
  const cell = node.closest("th, td, label");
  const hit = ([x, y]) => (cell ?? node).contains(document.elementFromPoint(x, y));
  const covered = points.filter(point => !hit(point)).map(([x, y]) => document.elementFromPoint(x, y)?.closest("th, td, div")?.textContent.slice(0, 20));
  return covered.length ? `${node.getAttribute("aria-label") ?? node.textContent}: covered at x ${Math.round(box.left)}–${Math.round(box.right)} by ${covered[0]}` : "seen";
});
const scroller = tile => tile.getByRole("table").locator("xpath=..");

for (const [size, text] of [[390], [320], [320, "32px"]]) {
  test(`a header control that takes the focus is clear of the pinned column at ${size} px${text ? " and doubled text" : ""}`, async ({ page }) => {
    const errors = await open(page);
    await page.setViewportSize({ width: size, height: 844 });
    if (text) await page.evaluate(text => { document.documentElement.style.fontSize = text; }, text);
    const tile = table(page, "Phone");
    await expect(rows(tile)).toHaveCount(3);
    // Back from the last column's title to the page's checkbox, then forward again: every stop in the header and the rows.
    await headers(tile).last().getByRole("button", { name: "Rev", exact: true }).focus();
    await expect(headers(tile).last().getByRole("button", { name: /rows$/ }).first()).toBeAttached();
    expect(await focusSeen(page)).toBe("seen");
    for (const key of ["Shift+Tab", "Tab"]) {
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press(key);
        if (!(await tile.locator("thead").evaluate(head => head.contains(document.activeElement)))) break;
        expect(await focusSeen(page), `${key} ${i + 1}`).toBe("seen");
      }
    }
    // The rows: a cell, the row's checkbox and Inspect, reached by the keyboard, clear of the header, the footer and the pin.
    await cells(tile, 2).last().focus();
    for (const key of ["ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowUp", "ArrowRight", "ArrowDown", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(await focusSeen(page), key).toBe("seen");
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

// What the reader presses they see: a scroll at the press would move the control from under the pointer and lose the click.
for (const [pointer, hasTouch] of [["mouse", false], ["touch", true]]) {
  test(`a ${pointer} press on a control that the table's edge cuts off scrolls nothing and acts on it`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 844 }, hasTouch });
    const page = await context.newPage();
    const errors = await open(page);
    // Scrolls the table until its edge cuts the control in half, presses the half in sight and returns the scroll
    // positions before the press and when the press gave the focus.
    const press = async (tile, control, side) => {
      await expect(rows(tile).first()).toBeVisible();
      await control.scrollIntoViewIfNeeded();
      const point = await control.evaluate((node, side) => {
        const view = node.closest("table").parentElement;
        const [box, frame] = [node.getBoundingClientRect(), view.getBoundingClientRect()];
        const edge = side === "left" ? frame.left + view.clientLeft : frame.left + view.clientLeft + view.clientWidth;
        view.scrollLeft += box.left + box.width / 2 - edge;
        const now = node.getBoundingClientRect();
        const [x, y] = [edge + (side === "left" ? 1 : -1) * Math.min(4, now.width / 4), now.top + now.height / 2];
        window.before = [view.scrollLeft, view.scrollTop];
        window.atFocus = null;
        document.addEventListener("focusin", () => { window.atFocus = [view.scrollLeft, view.scrollTop]; }, { once: true });
        return { x, y, cut: now.left < edge - 2 && now.right > edge + 2, hit: node.contains(document.elementFromPoint(x, y)) || node.closest("label")?.contains(document.elementFromPoint(x, y)) };
      }, side);
      expect(point, await control.getAttribute("aria-label") ?? await control.textContent()).toMatchObject({ cut: true, hit: true });
      await (hasTouch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y));
      const [before, atFocus] = await page.evaluate(() => [window.before, window.atFocus]);
      if (atFocus) expect(atFocus).toEqual(before); // (some browsers give a pressed button no focus)
    };
    const local = table(page, "Local");
    await press(local, check(local, 1), "left");
    await expect(check(local, 1)).toBeChecked();
    await press(local, local.getByRole("button", { name: "Inspect row 2", exact: true }), "left");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    const phone = table(page, "Phone");
    const cell = cells(phone, 1).last();
    await press(phone, cell, "right");
    await expect(cell).toBeFocused();
    expect(await scroller(phone).evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(await page.evaluate(() => window.before));
    await press(phone, headers(phone).last().getByRole("button", { name: "Rev", exact: true }), "right");
    await expect(headers(phone).last()).toHaveAttribute("aria-sort", /./);
    await press(phone, headers(phone).last().getByRole("button", { name: /rows$/ }).first(), "right");
    await expect(phone.getByRole("button", { name: "Clear filters", exact: true })).toBeVisible();
    if (!hasTouch) {
      // A press on the focused control that ends outside the table gives no focus and no click: it is over all the same,
      // and the next focus is brought into sight like any other.
      const title = headers(phone).last().getByRole("button", { name: "Rev", exact: true });
      await title.focus();
      const box = await title.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(5, 5);
      await page.mouse.up();
      await scroller(phone).evaluate(node => { node.scrollLeft = 0; });
      await cells(phone, 0).last().evaluate(node => node.focus());
      expect(await focusSeen(page)).toBe("seen");
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("a focused header control stays visible through a resize and a text change, unless the reader scrolled away from it", async ({ page }) => {
  const errors = await open(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const tile = table(page, "Phone");
  await expect(rows(tile)).toHaveCount(3);
  for (const control of [headers(tile).last().getByRole("button", { name: "Rev", exact: true }), menuButton(tile, "order_date"), headers(tile).last().getByRole("button", { name: /rows$/ }).last()]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await control.focus();
    expect(await focusSeen(page)).toBe("seen");
    for (const width of [320, 390, 480, 320]) { // within the phone layout: the shell's breakpoints are #443
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => focusSeen(page), { message: `at ${width} px`, timeout: 5000 }).toBe("seen");
      await expect(control).toBeFocused();
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await expect.poll(() => focusSeen(page), { message: "at doubled text", timeout: 5000 }).toBe("seen");
  }
  // The reader's own scroll is kept: back at the table's start, a resize does not pull the view to the focused title again.
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await page.setViewportSize({ width: 390, height: 844 });
  await headers(tile).last().getByRole("button", { name: "Rev", exact: true }).focus();
  await expect.poll(() => scroller(tile).evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await scroller(tile).hover();
  await page.mouse.wheel(-5000, 0);
  await expect.poll(() => scroller(tile).evaluate(node => node.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await scroller(tile).evaluate(node => node.scrollLeft)).toBe(0);
  expect(errors).toEqual([]);
});

// Left and right edge of every cell of the header, the first row and the footer, in the columns' order.
const columnEdges = tile => tile.getByRole("table").evaluate(node => ["thead tr", "tbody tr", "tfoot tr"].map(row => [...node.querySelector(row).querySelectorAll("[data-column], td")].map(cell => {
  const box = cell.getBoundingClientRect();
  return [Math.round(box.left), Math.round(box.right)];
})));
const overlaps = rows => rows.flatMap(row => row.slice(1).map((cell, i) => Math.max(0, row[i][1] - cell[0]))).reduce((a, b) => Math.max(a, b), 0);

test("columns do not overlap when pinning is suspended for lack of space, and stick again when there is room", async ({ page }) => {
  const errors = await open(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const tile = table(page, "Pins");
  await expect(rows(tile)).toHaveCount(12);
  await expect(headers(tile)).toHaveText(["region", "channel", "revenue", "order_date"]);
  // Three pinned columns leave no third of 390 px to the one that scrolls: all four scroll, side by side.
  expect(overlaps(await columnEdges(tile)), "pixels a column lies over its neighbour").toBe(0);
  expect(await color(headers(tile).first(), "position")).not.toBe("sticky");
  await menuKey(tile, "region", "Wider");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  expect(overlaps(await columnEdges(tile)), "after widening a pinned column").toBe(0);
  await scroller(tile).evaluate(node => { node.scrollLeft = 120; });
  expect(overlaps(await columnEdges(tile)), "scrolled").toBe(0);
  // Two right pins, the mirror case.
  await menuKey(tile, "region", "Pin right");
  await expect(headers(tile)).toHaveText(["channel", "revenue", "order_date", "region"]);
  expect(overlaps(await columnEdges(tile)), "two right pins").toBe(0);
  await menuKey(tile, "region", "Pin left");
  await expect(headers(tile)).toHaveText(["channel", "region", "revenue", "order_date"]);
  // With room the pins hold again: the left ones stand at the view's start and the right one at its end, whatever is scrolled.
  await page.setViewportSize({ width: 700, height: 844 });
  await menuKey(tile, "channel", "Unpin");
  await expect(headers(tile)).toHaveText(["region", "channel", "revenue", "order_date"]);
  await expect.poll(() => color(headers(tile).first(), "position")).toBe("sticky");
  await menuKey(tile, "revenue", "Wider");
  for (let i = 0; i < 8; i++) await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await scroller(tile).evaluate(node => { node.scrollLeft = 150; });
  const [head] = await columnEdges(tile);
  const view = await scroller(tile).evaluate(node => [Math.round(node.getBoundingClientRect().left + node.clientLeft), Math.round(node.getBoundingClientRect().left + node.clientLeft + node.clientWidth), node.scrollLeft]);
  expect(view[2]).toBe(150);
  expect(Math.abs(head[0][0] - view[0]), "region at the start").toBeLessThanOrEqual(1);
  expect(Math.abs(head.at(-1)[1] - view[1]), "order_date at the end").toBeLessThanOrEqual(1);
  // Between a left and a right pin: the controls of the columns that scroll come out from under both when they take the focus.
  for (const name of ["revenue", "channel", "revenue"]) {
    for (const control of [headers(tile).getByRole("button", { name, exact: true }), menuButton(tile, name)]) {
      await control.focus();
      expect(await focusSeen(page), `${name}, between the pins`).toBe("seen");
    }
  }
  expect(errors).toEqual([]);
});

for (const [name, lang, viewport, text] of [["1440 px", "en", { width: 1440, height: 900 }], ["390 px", "en", { width: 390, height: 844 }], ["320 px with doubled text, in German", "de", { width: 320, height: 844 }, "32px"]]) {
  test(`the Columns list and a column menu open inside the window, also at its lower edge: ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = await open(page, lang);
    if (text) await page.evaluate(text => { document.documentElement.style.fontSize = text; }, text);
    const tile = table(page, "Formatted");
    await expect(rows(tile)).toHaveCount(12);
    const inWindow = locator => locator.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight ? "inside" : `x ${Math.round(box.left)}–${Math.round(box.right)} of ${innerWidth}, y ${Math.round(box.top)}–${Math.round(box.bottom)} of ${innerHeight}`;
    });
    const button = tile.getByRole("button", { name: lang === "de" ? /^Spalten( |$)/ : /^Columns/ });
    const list = tile.getByRole("group", { name: lang === "de" ? "Spalten" : "Columns", exact: true });
    for (const edge of ["top", "bottom"]) {
      await button.evaluate((node, edge) => {
        const box = node.getBoundingClientRect();
        window.scrollBy(0, edge === "top" ? box.top - 4 : box.bottom - innerHeight + 4);
      }, edge);
      expect(await inWindow(button)).toBe("inside");
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(list).toBeVisible();
      expect(await inWindow(list), `list, button at the ${edge}`).toBe("inside");
      // Every checkbox and Show all are reached by the keyboard, in the window.
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press("Tab");
        expect(await list.evaluate(node => node.contains(document.activeElement))).toBe(true);
        expect(await focusSeen(page), `stop ${i + 1}, button at the ${edge}`).toBe("seen");
      }
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect(button).toBeFocused();
    }
    // A column's menu, opened from a header at the window's lower edge.
    const options = tile.getByRole("button", { name: `${lang === "de" ? "Optionen für" : "Options for"} Rev`, exact: true });
    await options.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().bottom - innerHeight + 4));
    await options.focus();
    await page.keyboard.press("Enter");
    await expect(tile.getByRole("menu")).toBeVisible();
    expect(await inWindow(tile.getByRole("menu")), "column menu").toBe("inside");
    expect(await focusSeen(page), "first menu item").toBe("seen");
    await page.keyboard.press("End");
    expect(await focusSeen(page), "last menu item").toBe("seen");
    await page.keyboard.press("Escape");
    await expect(options).toBeFocused();
    expect(errors).toEqual([]);
  });
}

for (const [name, viewport] of [["390 px, where it covers the page", { width: 390, height: 844 }], ["1440 px", { width: 1440, height: 900 }]]) {
  test(`the row viewer keeps the focus inside until it is closed: ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = await open(page);
    const tile = table(page, "Formatted");
    await expect(rows(tile)).toHaveCount(12);
    const inspect = tile.getByRole("button", { name: "Inspect row 2", exact: true });
    await inspect.focus();
    await page.keyboard.press("Enter");
    const drawer = viewer(tile);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();
    const box = await drawer.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.height).toBeLessThanOrEqual(viewport.height);
    // Back past the first control and forward past the last: never into the page under the drawer. Between the two ends
    // lies the browser's own stop (its toolbar; here the document), as with every modal dialog.
    let stops = 0;
    for (const key of [...Array(5).fill("Shift+Tab"), ...Array(14).fill("Tab")]) {
      await page.keyboard.press(key);
      if (await page.evaluate(() => document.activeElement === document.body)) continue;
      stops++;
      expect(await drawer.evaluate(node => node.contains(document.activeElement)), key).toBe(true); // Firefox also stops at the drawer itself, which scrolls
      expect(await focusSeen(page), key).toBe("seen");
    }
    expect(stops).toBeGreaterThanOrEqual(16);
    // Nothing under it takes a pointer either: the pager stays on its page.
    await page.mouse.click(8, viewport.height - 8);
    await expect(drawer).toBeVisible();
    await page.setViewportSize(viewport.width === 390 ? { width: 1440, height: 900 } : { width: 390, height: 844 });
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate(node => node.matches(":modal")), "still modal after crossing the layout breakpoint").toBe(true);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(inspect).toBeFocused();

    // The browser stop after the last field Copy leaves no focused tile. Modal restoration must still find the viewer.
    await inspect.focus();
    await page.keyboard.press("Enter");
    const otherViewport = viewport.width === 390 ? { width: 1440, height: 900 } : { width: 390, height: 844 };
    for (const next of [viewport, otherViewport]) {
      await drawer.getByRole("button", { name: "Copy Rev", exact: true }).focus();
      for (let stop = 0; stop < 2 && !(await page.evaluate(() => document.activeElement === document.body)); stop++) await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
      await page.setViewportSize(next);
      await expect(drawer).toBeVisible();
      expect(await drawer.evaluate(node => node.matches(":modal")), `modal after the browser stop, ${next.width} px`).toBe(true);
      expect(await drawer.evaluate(node => node.contains(document.activeElement))).toBe(true);
      expect(await focusSeen(page), `visible focus after the browser stop, ${next.width} px`).toBe("seen");
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(inspect).toBeFocused();

    if (viewport.width === 1440) {
      // With Query docked, crossing to its narrow layout must not hide the open viewer's ancestor.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: "Query", exact: true }).click();
      const editor = page.getByRole("textbox", { name: "SQL statement", exact: true });
      await expect(editor).toBeVisible();
      await inspect.focus();
      await page.keyboard.press("Enter");
      await expect(drawer.getByRole("button", { name: "Close", exact: true })).toBeFocused();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(drawer).toBeVisible();
      expect(await drawer.evaluate(node => node.matches(":modal")), "modal with Query docked").toBe(true);
      expect((await drawer.boundingBox()).width).toBeGreaterThan(0);
      expect(await drawer.evaluate(node => node.contains(document.activeElement))).toBe(true);
      expect(await focusSeen(page), "visible focus with Query docked").toBe("seen");
      await drawer.getByRole("button", { name: "Close", exact: true }).click();
      await expect(drawer).toBeHidden();
      const back = page.getByRole("button", { name: "Back", exact: true });
      await expect(back).toBeFocused();
      expect(await focusSeen(page), "Query Back has the focus returned by the viewer").toBe("seen");
      await editor.click();
      await expect(editor).toBeFocused();

      // Widening before Close restores the row, not Query's narrow Back destination (spec 0021 §5).
      for (const method of ["pointer Close", "Escape"]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await inspect.focus();
        await page.keyboard.press("Enter");
        await expect(drawer.getByRole("button", { name: "Close", exact: true })).toBeFocused();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(drawer).toBeVisible();
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(drawer).toBeVisible();
        expect(await drawer.evaluate(node => node.matches(":modal")), `modal after the docked round trip, ${method}`).toBe(true);
        if (method === "pointer Close") await drawer.getByRole("button", { name: "Close", exact: true }).click();
        else await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(inspect, `settled focus after ${method}`).toBeFocused();
        expect(await focusSeen(page), `visible row focus after ${method}`).toBe("seen");
        await page.keyboard.press("Enter");
        await expect(drawer).toBeVisible();
        await expect(editor).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
        await expect(inspect).toBeFocused();
      }
    }
    expect(errors).toEqual([]);
  });
}

test("every sort button and column checkbox has a name, also for an empty label and a blank column name", async ({ page }) => {
  for (const [lang, columns, ordinal, options] of [["en", /^Columns/, "Column 2", "Options for"], ["de", /^Spalten( |$)/, "Spalte 2", "Optionen für"]]) {
    const errors = await open(page, lang);
    const tile = table(page, "Blank");
    await expect(rows(tile)).toHaveCount(12);
    // An empty label falls back to the field's name, a blank name to the column's place.
    await expect(headers(tile).nth(0).getByRole("button", { name: "region", exact: true })).toBeVisible();
    await expect(headers(tile).nth(1).getByRole("button", { name: ordinal, exact: true })).toBeVisible();
    await expect(tile.getByRole("button", { name: `${options} ${ordinal}`, exact: true })).toBeVisible();
    expect(await tile.locator("thead button").evaluateAll(nodes => nodes.filter(node => !(node.getAttribute("aria-label") ?? node.textContent).trim()).length)).toBe(0);
    await headers(tile).nth(1).getByRole("button", { name: ordinal, exact: true }).click();
    await expect(headers(tile).nth(1)).toHaveAttribute("aria-sort", "ascending");
    await tile.getByRole("button", { name: columns }).click();
    const list = tile.getByRole("group", { name: columns });
    await expect(list.getByRole("checkbox")).toHaveCount(3);
    await expect(list.getByRole("checkbox", { name: "region", exact: true })).toBeChecked();
    await list.getByRole("checkbox", { name: ordinal, exact: true }).uncheck();
    await expect(headers(tile)).toHaveCount(2);
    expect(errors).toEqual([]);
  }
});

test("on a click: table a double click on an inspectable cell opens the row viewer; one click still filters", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Rowclick");
  await expect(rows(tile)).toHaveCount(12);
  const drawer = viewer(tile);
  // EU rows come first. The JSON cell can be inspected: two clicks open it, and no filter is set on the way.
  await cells(tile, 0).nth(2).dblclick();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Copy doc", exact: true })).toBeFocused();
  await page.waitForTimeout(700); // longer than a double click may take
  await expect(drawer).toBeVisible();
  await expect(kpi(page)).toContainText("$2,260.50");
  expect(page.url()).not.toContain("region=");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  // One click on that cell filters, after the time a second click may take.
  await cells(tile, 0).nth(2).click();
  await expect(kpi(page)).toContainText("$850.00");
  await expect(drawer).toBeHidden();
  // A cell with nothing to inspect acts at once: the same value again clears the filter within a tenth of a second.
  await cells(tile, 0).nth(1).click();
  await expect.poll(() => page.url(), { timeout: 100, intervals: [10] }).not.toContain("region=");
  await expect(kpi(page)).toContainText("$2,260.50");
  await cells(tile, 0).nth(1).dblclick(); // set and cleared again: nothing to open
  await expect(drawer).toBeHidden();
  expect(page.url()).not.toContain("region=");
  // The keyboard is as before: Enter on the row filters, Enter on the JSON cell opens the viewer.
  await rows(tile).nth(0).focus();
  await page.keyboard.press("Enter");
  await expect(kpi(page)).toContainText("$850.00");
  await cells(tile, 0).nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(drawer.getByRole("button", { name: "Copy doc", exact: true })).toBeFocused();
  await expect(kpi(page)).toContainText("$850.00");
  expect(errors).toEqual([]);
});

test("Back to a filtered link wins over an inspectable row click that is still waiting", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Rowclick");
  await expect(rows(tile)).toHaveCount(12);
  await page.evaluate(() => { location.hash = "region=US"; });
  await expect(kpi(page)).toContainText("$1,410.50");
  await page.evaluate(() => { location.hash = ""; });
  await expect(kpi(page)).toContainText("$2,260.50");
  // One browser task makes the ordering deterministic: EU's inspectable JSON click waits, then Back restores the US link.
  await cells(tile, 0).nth(2).evaluate(node => { node.click(); history.back(); });
  await expect(kpi(page)).toContainText("$1,410.50");
  await page.waitForTimeout(600);
  expect(new URL(page.url()).hash).toBe("#region=US");
  await expect(kpi(page)).toContainText("$1,410.50");
  expect(errors).toEqual([]);
});

// #447 (joint review, package 4): paging, selecting and copying never lose, add or change rows.
test("pages of a sort with equal values show every row once, and selecting every page exports them all", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page);
  const tile = table(page, "Ties");
  await expect(rows(tile)).toHaveCount(2);
  await menuKey(tile, "txt", "Sort ascending");
  // Three rows share `a`: they come in the statement's order, then `z`.
  await expect(rows(tile).nth(1).getByRole("cell")).toHaveText(["2", "a"]);
  await expect(cells(tile, 0)).toHaveText(["1", "a"]);
  await tile.getByRole("checkbox", { name: "Select all rows on this page" }).check();
  await expect(copy(tile)).toContainText("2 selected");
  await tile.getByRole("button", { name: "Next page" }).click();
  await expect(cells(tile, 0)).toHaveText(["4", "a"]);
  await expect(rows(tile).nth(1).getByRole("cell")).toHaveText(["3", "z"]);
  await expect(tile.locator("tbody").getByRole("checkbox", { checked: true })).toHaveCount(0); // no row of the first page again
  await tile.getByRole("checkbox", { name: "Select all rows on this page" }).check();
  await expect(copy(tile)).toContainText("4 selected");
  await copy(tile).click();
  await expect(tile.getByText("Copied 4 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("id\ttxt\n1\ta\n2\ta\n4\ta\n3\tz");
  const saved = page.waitForEvent("download");
  await tile.getByRole("combobox", { name: "Download Ties" }).selectOption("selected:csv");
  const target = path.join(dir, "ties.csv");
  await (await saved).saveAs(target);
  expect(fs.readFileSync(target, "utf8").trim().split(/\r?\n/)).toEqual(["id,txt", "1,a", "2,a", "4,a", "3,z"]);
  expect(errors).toEqual([]);
});

test("a click: table counts and copies exactly its checked rows when the column is text and the dimension a number", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page);
  const tile = table(page, "Text ids");
  await expect(rows(tile)).toHaveCount(4);
  await expect(check(tile, 2)).toBeDisabled(); // '01' is no option of the dimension, nor is 'Other'
  await expect(check(tile, 4)).toBeDisabled();
  await check(tile, 1).check();
  await expect(check(tile, 1)).toBeChecked();
  await expect(check(tile, 2)).not.toBeChecked();
  await expect(copy(tile)).toContainText("1 selected");
  await copy(tile).click();
  await expect(tile.getByText("Copied 1 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("id\n1");
  await check(tile, 3).check();
  await expect(copy(tile)).toContainText("2 selected");
  await expect(tile.locator("tbody").getByRole("checkbox", { checked: true })).toHaveCount(2);
  await copy(tile).click();
  await expect(tile.getByText("Copied 2 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("id\n1\n2");
  await expect(tile.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// #449 (#420's final review): the row's option, its check, the count and the copy are one rule. An integer beyond 2^53
// in a DECIMAL column is its exact digits everywhere, and a text column's collation makes 'eu' no 'EU' anywhere.
test("a click: table's checks, count and copy agree for a large DECIMAL id and under a NOCASE collation", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page);
  const refs = table(page, "Decimal refs");
  await expect(rows(refs)).toHaveCount(2);
  await refs.getByRole("checkbox", { name: "Select all rows on this page" }).check();
  await expect(copy(refs)).toContainText("2 selected");
  await expect(refs.locator("tbody").getByRole("checkbox", { checked: true })).toHaveCount(2);
  await copy(refs).click();
  await expect(refs.getByText("Copied 2 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("ref\n3\n9007199254740993");

  const tile = table(page, "Nocase");
  const all = tile.getByRole("checkbox", { name: "Select all rows on this page" });
  await expect(rows(tile)).toHaveCount(3);
  await expect(check(tile, 2)).toBeDisabled(); // 'eu' is no option
  await check(tile, 1).check();
  await expect(copy(tile)).toContainText("1 selected");
  await expect(check(tile, 1)).toBeChecked();
  await expect(check(tile, 2)).not.toBeChecked();
  await expect(all).toHaveJSProperty("indeterminate", true); // EU of EU and US
  await copy(tile).click();
  await expect(tile.getByText("Copied 1 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("region\nEU");
  await all.check(); // adds US, the other enabled row
  await expect(copy(tile)).toContainText("2 selected");
  await expect(check(tile, 3)).toBeChecked();
  await expect(check(tile, 2)).not.toBeChecked();
  await expect(all).toBeChecked();
  await copy(tile).click();
  await expect(tile.getByText("Copied 2 rows with headers", { exact: true })).toBeVisible();
  expect(await clipboard(page)).toBe("region\nEU\nUS");
  expect(errors).toEqual([]);
});

test("rows are selected one at a time under a column named __fb_base", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Base name");
  await expect(rows(tile)).toHaveCount(2);
  await check(tile, 2).check();
  await expect(check(tile, 1)).not.toBeChecked();
  await expect(copy(tile)).toContainText("1 selected");
  const saved = page.waitForEvent("download");
  await tile.getByRole("combobox", { name: "Download Base name" }).selectOption("selected:csv");
  const target = path.join(dir, "base-name.csv");
  await (await saved).saveAs(target);
  expect(fs.readFileSync(target, "utf8").trim().split(/\r?\n/)).toEqual(["__fb_base,txt", ",B"]);
  expect(errors).toEqual([]);
});

// Rowclick: `ORDER BY ALL`, six EU rows then six US rows; its `doc` cell can be inspected, so a click on it waits for a second one.
test("quick clicks on different rows apply in order; a click that waits is not lost to a page Reset or the next action", async ({ page }) => {
  const errors = await open(page);
  const tile = table(page, "Rowclick");
  await expect(rows(tile)).toHaveCount(12);
  const region = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).getAll("region").join(",") || null;
  // An inspectable cell of EU, then at once a plain cell of US: EU first, then US, which stays.
  await cells(tile, 0).nth(2).click();
  await cells(tile, 6).nth(1).click();
  await expect(kpi(page)).toContainText("$1,410.50");
  await page.waitForTimeout(500); // longer than the first click may wait
  await expect(kpi(page)).toContainText("$1,410.50");
  expect(region()).toBe("US");
  // Two inspectable cells of different rows, at once: the second is no second click of the first.
  await cells(tile, 6).nth(1).click(); // US again: no filter
  await expect(kpi(page)).toContainText("$2,260.50");
  await page.keyboard.down("ControlOrMeta"); // held: the two clicks follow each other as closely as the plain ones above
  await cells(tile, 0).nth(2).click();
  await cells(tile, 6).nth(2).click();
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(region).toBe("EU,US");
  await expect(viewer(tile)).toBeHidden();
  // A waiting click, then Enter on another row: both, in that order. EU and US are set, so the Ctrl click takes EU out
  // and Enter on a US row replaces the set by US, the sole value, which clears it; the other order would end on US.
  await page.keyboard.down("ControlOrMeta");
  await cells(tile, 0).nth(2).click();
  await page.keyboard.up("ControlOrMeta");
  await rows(tile).nth(6).focus();
  await page.keyboard.press("Enter");
  await expect(kpi(page)).toContainText("$2,260.50");
  await page.waitForTimeout(500);
  expect(region()).toBe(null);
  // A waiting click, then Reset: nothing is filtered afterwards.
  await cells(tile, 0).nth(2).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.waitForTimeout(500);
  expect(region()).toBe(null);
  await expect(kpi(page)).toContainText("$2,260.50");
  // #450: one reader, one order, also across tables. An inspectable EU cell here, then at once a plain US cell in
  // another table: US stays.
  const reset = page.getByRole("button", { name: "Reset", exact: true });
  await cells(tile, 0).nth(2).click();
  await cells(table(page, "Otherclick"), 6).nth(1).click();
  await expect(kpi(page)).toContainText("$1,410.50");
  await page.waitForTimeout(500);
  expect(region()).toBe("US");
  await reset.click();
  await expect(kpi(page)).toContainText("$2,260.50");
  await expect(check(table(page, "Single"), 2)).not.toBeChecked();
  // And before any other change of the filters: the US row checked in a single-selection table replaces EU.
  await cells(tile, 0).nth(2).click();
  await check(table(page, "Single"), 2).click();
  await expect(kpi(page)).toContainText("$1,410.50");
  await page.waitForTimeout(500);
  expect(region()).toBe("US");
  await reset.click();
  await expect(kpi(page)).toContainText("$2,260.50");
  // A control that says what it does keeps its word after the waiting click (spec 0007 §5): with US selected, an EU
  // cell and at once US's chip leave EU alone; the chip removed US and nothing else, it did not put US back.
  // Both clicks in one turn of the page: the two controls are a screen apart, and the second is gone once the first
  // click has been applied, so a pointer that scrolls between them can come too late.
  const quickly = async (first, second) => {
    // The page is at rest first, so both nodes are the ones on screen: a redraw would leave a row that is no row any more.
    await expect(kpi(page)).toContainText("$1,410.50");
    for (const name of ["Rowclick", "Single"]) await expect(table(page, name).locator("table")).not.toHaveAttribute("aria-busy", "true");
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    return page.evaluate(nodes => nodes.forEach(node => node.click()), [await first.elementHandle(), await second.elementHandle()]);
  };
  await cells(tile, 6).nth(1).click();
  await expect.poll(region).toBe("US");
  const chip = page.getByRole("button", { name: "Remove region: US", exact: true });
  await expect(chip).toBeVisible();
  await quickly(cells(tile, 0).nth(2), chip);
  await expect(kpi(page)).toContainText("$850.00");
  await page.waitForTimeout(500);
  expect(region()).toBe("EU");
  await expect(kpi(page)).toContainText("$850.00");
  await reset.click();
  await expect(kpi(page)).toContainText("$2,260.50");
  // The same for the checked row of a single-selection table: unchecking US takes US out, not what came before it.
  await check(table(page, "Single"), 2).click();
  await expect.poll(region).toBe("US");
  await expect(check(table(page, "Single"), 2)).toBeChecked();
  await quickly(cells(tile, 0).nth(2), check(table(page, "Single"), 2));
  await expect(kpi(page)).toContainText("$850.00");
  await page.waitForTimeout(500);
  expect(region()).toBe("EU");
  await reset.click();
  await expect(kpi(page)).toContainText("$2,260.50");
  // The double click still opens the viewer and filters nothing.
  await cells(tile, 6).nth(2).dblclick();
  await expect(viewer(tile)).toBeVisible();
  await page.waitForTimeout(500);
  expect(region()).toBe(null);
  expect(errors).toEqual([]);
});
