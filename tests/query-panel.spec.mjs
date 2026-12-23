// Spec 0012 §2: the query panel on a dashboard with only a KPI and a table (it needs no chart tile of its own).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const CONFIG = `title: Panel
name: panel
sources:
  orders: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
tiles:
  - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM orders WHERE {{filters:orders}}"}
  - {type: table, title: Rows, source: orders, columns: [order_date, region, channel, revenue]}
`;

function build(dir, extra = "", ...flags) {
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), CONFIG + extra);
  const out = path.join(dir, "page.html");
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", ...flags, "--out", out]), { cwd: dir, stdio: "pipe" });
  return out;
}

function buildSections(dir, placement) {
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  const config = fs.readFileSync(path.join(root, "fixtures/hand/sections.yaml"), "utf8");
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), `${config}\n${placement ? `query: ${placement}\n` : ""}`);
  const html = path.join(dir, "page.html");
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
  return html;
}

test("the panel completes a column, runs a statement under the filters, charts it, and keeps the last result on an error", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-panel-"));
  try {
    const html = build(dir, "", "--offline");
    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(html).href);
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50")).toBeVisible();

    await page.getByRole("button", { name: "Query" }).click();
    const editor = page.getByRole("textbox", { name: "SQL statement" });
    const panel = editor.locator("xpath=ancestor::*[.//button[normalize-space(.)='Chart']][1]");
    await expect(editor).toHaveText("SELECT * FROM orders LIMIT 100");
    await expect(panel.locator("th", { hasText: "__row" })).toHaveCount(0);
    await expect(panel.locator("tbody tr")).toHaveCount(12); // the first statement: the 12 rows

    // Completion after a dot: orders.ch offers channel.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("SELECT orders.ch");
    const option = page.locator(".cm-tooltip-autocomplete").getByText("channel", { exact: true });
    await expect(option).toBeVisible();
    await option.click();
    await page.keyboard.type(", SUM(revenue) AS total FROM orders GROUP BY 1");
    await expect(editor).toHaveText("SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);

    // The chart view: a canvas, drawn from the same rows.
    await panel.getByRole("button", { name: "Chart", exact: true }).click();
    await expect(panel.locator("canvas")).toHaveCount(1);
    const box = await panel.locator("canvas").boundingBox(); // a zero-height canvas is a chart nobody can see (#282)
    expect(box.height).toBeGreaterThan(100);
    expect(box.width).toBeGreaterThan(100);
    await panel.getByRole("button", { name: "Table", exact: true }).click();

    // Closing and reopening keeps the statement and its last successful result.
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Query" }).click();
    await expect(editor).toHaveText("SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1");
    await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);

    // A placeholder runs under the page's filters, and the line says so.
    await page.getByRole("button", { name: "Close" }).click();
    await setFilter(page, "region", "EU");
    await page.getByRole("button", { name: "Query" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("SELECT region, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1;");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(panel.locator("tbody tr")).toHaveText(["EU850.00"]);
    await expect(panel.getByText("Runs with the page's filters on orders.")).toBeVisible();

    // A failed statement shows the engine's message and keeps the last result.
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("SELEC nothing");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(panel.getByRole("alert")).toContainText("syntax error");
    await expect(panel.locator("tbody tr")).toHaveText(["EU850.00"]);

    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0021 §6 and acceptance 7 and 9: the result is the page's own table (summaries on, search, filter pills, every row
// paged by the engine), with nothing fetched and no Grid.js or Tabulator in the page.
test("--offline Query result is the shared table: summaries, search, 1,500 rows paged, exact values, no Grid.js", { tag: "@firefox" }, async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-table-"));
  try {
    const html = build(dir, "", "--offline");
    const bytes = fs.readFileSync(html, "utf8").toLowerCase();
    for (const gone of ["gridjs", "grid.js", "tabulator"]) expect(bytes.includes(gone), gone).toBe(false);
    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pathToFileURL(html).href);
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const pane = page.getByRole("region", { name: "Query" });
    const editor = pane.getByRole("textbox", { name: "SQL statement" });
    const rows = pane.locator("tbody tr");
    const runs = async sql => {
      await editor.click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.insertText(sql);
      await page.keyboard.press("ControlOrMeta+Enter");
    };
    await runs("SELECT * FROM orders");
    await expect(rows).toHaveCount(12);
    await expect(pane.getByRole("button", { name: "Summaries" })).toHaveAttribute("aria-pressed", "true");
    await expect(pane.getByRole("group", { name: "Summary for region" })).toContainText("2 unique");
    await expect(pane.getByRole("button", { name: "+ Filter" })).toBeVisible();
    await expect(pane.getByText("1–12 of 12 rows")).toBeVisible();
    // Local search: the six Retail rows (README), and the page's KPI stays whole.
    await pane.getByRole("searchbox").fill("Retail");
    await expect(rows).toHaveCount(6);
    await expect(pane.locator("tbody mark").first()).toHaveText("Retail");
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50")).toBeAttached();

    // No 1,000-row cap: page 30 of 50 rows is 1450..1499.
    await runs("SELECT id FROM range(1500) t(id)");
    await expect(pane.getByText("1–25 of 1,500 rows")).toBeVisible();
    await pane.getByLabel("Rows per page").selectOption("50");
    await pane.getByLabel("Page number").fill("30");
    await pane.getByLabel("Page number").press("Enter");
    await expect(pane.getByText("Page 30 / 30")).toBeVisible();
    await expect(rows).toHaveCount(50);
    const digits = async locator => (await locator.textContent()).replace(/[^\d.]/g, "");
    expect(await digits(rows.first())).toBe("1450");
    expect(await digits(rows.last())).toBe("1499");

    // Exact values, and result text as text: a BIGINT beyond 2^53, a DECIMAL, nanoseconds, markup in a name and a value.
    await runs(`SELECT 9007199254740993::BIGINT AS big, 1234567890.123456789::DECIMAL(28,9) AS dec, TIMESTAMP_NS '2025-01-05 10:00:00.123456789' AS ts, '<img src=x onerror=alert(1)>' AS "<b>name</b>"`);
    await expect(rows).toHaveCount(1);
    const cells = rows.first().locator("td");
    expect(await digits(cells.nth(0))).toBe("9007199254740993");
    expect(await digits(cells.nth(1))).toBe("1234567890.123456789");
    await expect(cells.nth(2)).toContainText("10:00:00.123456789");
    await expect(cells.nth(3)).toHaveText("<img src=x onerror=alert(1)>");
    await expect(pane.locator("thead").getByRole("button", { name: "<b>name</b>", exact: true })).toBeVisible();
    await expect(pane.locator("img, b")).toHaveCount(0);

    // #440: a result column is never dropped for its name.
    await runs("SELECT 1 AS __fb_key, 2 AS ordinary");
    await expect(pane.locator("thead th[scope=col]")).toHaveCount(2);
    await expect(pane.locator("thead").getByRole("button", { name: "__fb_key", exact: true })).toBeVisible();
    await expect(rows.first().locator("td")).toHaveText(["1", "2"]);
    await runs("SELECT 1 AS one");
    await expect(rows.first().locator("td")).toHaveCount(1);

    // What a statement may do stays as it was: one query. A failure says so and the page keeps working.
    await runs("DROP TABLE orders");
    await expect(pane.getByRole("alert")).not.toBeEmpty();
    await expect(rows).toHaveCount(1);
    await runs("SELECT count(*) AS n FROM orders");
    await expect(pane.getByRole("alert")).toBeHidden();
    await expect(rows.first().locator("td")).toHaveText("12");
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #441 (joint review of #417 to #419): a run, its statement, its table and that table's local state change together or
// not at all, so the panel shows and downloads the same result.
async function openPanel(page, dir, extra = "") {
  const html = build(dir, extra, "--offline");
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(pathToFileURL(html).href);
  await page.getByRole("button", { name: "Query", exact: true }).click();
  const pane = page.getByRole("region", { name: "Query" });
  const editor = pane.getByRole("textbox", { name: "SQL statement" });
  const type = async sql => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(sql);
    await page.keyboard.press("ControlOrMeta+Enter");
  };
  const csv = async () => {
    const saved = page.waitForEvent("download");
    await pane.getByRole("combobox", { name: "Download Query" }).selectOption("csv");
    const target = path.join(dir, "result.csv");
    await (await saved).saveAs(target);
    return fs.readFileSync(target, "utf8").trim().split(/\r?\n/);
  };
  await expect(pane.locator("tbody tr")).toHaveCount(12);
  return { pane, rows: pane.locator("tbody tr"), type, csv, errors };
}

test("a statement that fails late, or loses to a newer one, leaves the last result shown, sortable and downloadable", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-late-"));
  try {
    const { pane, rows, type, csv, errors } = await openPanel(page, dir);
    await type("SELECT * FROM (VALUES (42, 'x'), (7, 'y')) t(good, tag)");
    await expect(rows).toHaveText(["42x", "7y"]);
    // The first rows of this one arrive; its count fails.
    await type("SELECT i FROM range(100000) t(i) WHERE IF(i = 50000, error('late'), true)");
    await expect(pane.getByRole("alert")).toContainText("late");
    await expect(rows).toHaveText(["42x", "7y"]);
    await expect(pane.getByText("1–2 of 2 rows")).toBeVisible();
    expect(await csv()).toEqual(["good,tag", "42,x", "7,y"]);
    // The kept result still sorts and searches, and the chart draws its rows.
    await pane.locator("thead").getByRole("button", { name: "good", exact: true }).click();
    await expect(rows).toHaveText(["7y", "42x"]);
    await pane.getByRole("searchbox").fill("x");
    await expect(rows).toHaveText(["42x"]);
    expect(await csv()).toEqual(["good,tag", "42,x"]);
    await pane.getByRole("button", { name: "Chart", exact: true }).click();
    await expect(pane.locator("canvas")).toHaveCount(1);
    await pane.getByRole("button", { name: "Table", exact: true }).click();
    await expect(rows).toHaveText(["42x"]);

    // Two runs at once, the slow one first and then the slow one last: the newest statement's result is the one shown.
    const slow = "SELECT count(*) AS slow FROM range(30000000) t(i) WHERE i % 7 = 3";
    for (const [first, second, shown] of [[slow, "SELECT 1 AS quick", "1"], ["SELECT 2 AS quick", slow, "4,285,714"]]) {
      await type(first);
      await type(second);
      await expect(rows).toHaveText([shown]);
      await expect(pane.getByRole("alert")).toBeHidden();
      await expect(pane.locator("thead th[scope=col]")).toHaveCount(1);
      expect((await csv())[1].replaceAll(/\D/g, "")).toBe(shown.replaceAll(",", ""));
    }
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("after a dashboard Reset the Query result's rows, search field, count and download agree", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-reset-"));
  try {
    const { pane, rows, type, csv, errors } = await openPanel(page, dir);
    await type("SELECT region, channel, revenue FROM orders");
    await expect(pane.locator("thead th[scope=col]")).toHaveCount(3);
    await expect(pane.getByText("1–12 of 12 rows")).toBeVisible();
    await pane.getByRole("searchbox").fill("Retail");
    await expect(rows).toHaveCount(6); // README: six Retail rows
    await pane.locator("thead").getByRole("button", { name: "revenue", exact: true }).click();
    await expect(rows.first()).toContainText("150.00"); // the smallest Retail revenue (README)
    await page.getByRole("button", { name: "Close" }).click();
    await setFilter(page, "region", "EU");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await page.getByRole("button", { name: "Query", exact: true }).click();
    // Reset clears a table's local search (spec 0021 §2); the result is then every row of its run again, in its sort.
    await expect(pane.getByRole("searchbox")).toHaveValue("");
    await expect(rows).toHaveCount(12);
    await expect(pane.getByText("1–12 of 12 rows")).toBeVisible();
    await expect(rows.first()).toContainText("100.00"); // the smallest of all twelve
    expect(await csv()).toHaveLength(13);

    // A Reset while a statement runs: that run's result arrives whole.
    await pane.getByRole("searchbox").fill("Online");
    await expect(rows).toHaveCount(6);
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await type("SELECT count(*) AS slow FROM range(30000000) t(i) WHERE i % 7 = 3");
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await expect(rows).toHaveText(["4,285,714"]);
    await expect(pane.getByRole("searchbox")).toHaveValue("");
    expect(await csv()).toHaveLength(2);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("repeated runs release the tables they replace: no listener or observer of an old result stays", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-release-"));
  try {
    // What a mounted table holds on to outside its own nodes, counted as it is registered and released.
    await page.addInitScript(() => {
      const held = (window.__held = { pointerdown: new Set(), observers: new Set() });
      const [add, remove] = [document.addEventListener, document.removeEventListener];
      document.addEventListener = function (type, listener, ...rest) {
        if (type === "pointerdown") held.pointerdown.add(listener);
        return add.call(this, type, listener, ...rest);
      };
      document.removeEventListener = function (type, listener, ...rest) {
        if (type === "pointerdown") held.pointerdown.delete(listener);
        return remove.call(this, type, listener, ...rest);
      };
      for (const name of ["ResizeObserver", "IntersectionObserver"]) {
        const Base = window[name];
        window[name] = class extends Base {
          observe(...args) {
            held.observers.add(this);
            return super.observe(...args);
          }
          disconnect() {
            held.observers.delete(this);
            return super.disconnect();
          }
        };
      }
    });
    const { pane, rows, type, errors } = await openPanel(page, dir);
    const statement = n => `SELECT i AS a, i + ${n} AS b FROM range(80) t(i)`;
    const held = () => page.evaluate(() => [window.__held.pointerdown.size, window.__held.observers.size]);
    await type(statement(1));
    await expect(rows.first()).toHaveText("01");
    await expect(pane.getByRole("group", { name: "Summary for a" })).toContainText("0 – 79");
    const before = await held();
    for (const n of [2, 3, 4, 5]) {
      await type(statement(n));
      await expect(rows.first()).toHaveText(`0${n}`);
    }
    // A failed run mounts a table too, and gives it back.
    await type("SELECT i FROM range(100000) t(i) WHERE IF(i = 50000, error('late'), true)");
    await expect(pane.getByRole("alert")).toContainText("late");
    await expect(pane.getByRole("group", { name: "Summary for a" })).toContainText("0 – 79");
    expect(await held()).toEqual(before);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a statement ending in a -- comment runs, and a column named __proto__ gets a message that says what to do", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-names-"));
  try {
    const { pane, rows, type, csv, errors } = await openPanel(page, dir);
    for (const [sql, value] of [["SELECT 2 AS a -- end", "2"], ["SELECT 3 AS a; -- end", "3"], ["SELECT 4 AS a -- end;", "4"], ["SELECT '5 -- ;' AS a /* end */ ; -- end", "5 -- ;"]]) {
      await type(sql);
      await expect(rows).toHaveText([value]);
      await expect(pane.getByRole("alert")).toBeHidden();
    }
    expect(await csv()).toEqual(["a", "5 -- ;"]);

    // The page cannot keep a column of this name: it says so and how to go on, and the last result stays.
    await type(`SELECT 1 AS "__proto__", 2 AS b`);
    await expect(pane.getByRole("alert")).toHaveText("A result column cannot be named __proto__. Give it another name with AS.");
    await expect(rows).toHaveText(["5 -- ;"]);
    await type(`SELECT 1 AS proto, 2 AS b`);
    await expect(rows).toHaveText(["12"]);
    await expect(pane.getByRole("alert")).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #449 (#420's final review): a commented-out WHERE with a placeholder bound a value the engine never asked for, so a valid
// statement did not run. A placeholder in a comment is the comment's text, in the Query panel and in a tile; the same
// text inside the statement filters as before. Hand data: 12 orders, 6 of them EU.
test("a placeholder inside a comment is left alone in the Query panel and in a tile, under an active filter", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-comments-"));
  try {
    const tiles = `  - {type: kpi, title: Commented, sql: "/* {{filters:orders}} */ SELECT COUNT(*) /* WHERE {{filters:orders}} {{bogus}} */ AS value FROM orders /* {{filters:orders}} */"}\n`;
    const { pane, rows, type, errors } = await openPanel(page, dir, tiles);
    await page.getByRole("button", { name: "Close" }).click();
    await setFilter(page, "region", "EU");
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const commented = page.getByRole("group", { name: "Commented", exact: true });
    await expect(page.getByRole("group", { name: "Revenue", exact: true })).toContainText("$850.00");
    await expect(commented).toContainText("12");
    await expect(commented.getByRole("alert")).toHaveCount(0);
    for (const [sql, value] of [
      ["SELECT COUNT(*) AS all_rows FROM orders -- WHERE {{filters:orders}}", "12"],
      ["SELECT COUNT(*) AS all_rows FROM orders /* WHERE {{filters:orders}} */", "12"],
      ["-- {{filters:orders}}\nSELECT COUNT(*) /* a /* {{filters:nope}} */ {{bogus}} */ AS n FROM orders WHERE {{filters:orders}} -- {{filters:orders}}", "6"],
    ]) {
      await type(sql);
      await expect(rows).toHaveText([value]);
      await expect(pane.getByRole("alert")).toBeHidden();
    }
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #447 (joint review): an unfinished statement never runs shortened. Each of these ran, or would run, as the text before
// what is left open; the engine rejects them, and the last result stays with its file.
test("a statement with an open comment, string, quoted name or dollar quote fails with DuckDB's error and keeps the last result", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-open-"));
  try {
    const { pane, rows, type, csv, errors } = await openPanel(page, dir);
    await type("SELECT SUM(revenue) AS eu FROM orders WHERE region='EU'");
    await expect(rows).toHaveText(["850.00"]);
    for (const [sql, problem] of [
      ["SELECT SUM(revenue) AS total FROM orders /* add adjustment\nWHERE region='EU'", /unterminated \/\* comment/i],
      ["SELECT SUM(revenue) AS total FROM orders /* one /* nested */ open\nWHERE region='EU'", /unterminated \/\* comment/i],
      ["SELECT SUM(revenue) AS total FROM orders; /* open", /unterminated \/\* comment/i],
      ["SELECT SUM(revenue) AS total FROM orders WHERE region = 'EU", /unterminated/i],
      ['SELECT SUM(revenue) AS "total FROM orders', /unterminated/i],
      ["SELECT SUM(revenue) AS total FROM orders WHERE region = $$EU", /syntax error/i],
    ]) {
      await type(sql);
      await expect(pane.getByRole("alert")).toHaveText(problem);
      await expect(rows).toHaveText(["850.00"]);
      await type("SELECT SUM(revenue) AS eu FROM orders WHERE region='EU' -- again");
      await expect(pane.getByRole("alert")).toBeHidden();
    }
    expect(await csv()).toEqual(["eu", "850.00"]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0021 §6 and acceptance 7: the schema browser lists each table with its columns and DuckDB types (never __row),
// a name goes into the statement as a quoted identifier, and Preview runs the table's first 100 rows.
test("the schema browser lists tables and columns, inserts quoted identifiers by pointer and keyboard, and previews a table", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-schema-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    // A second table whose column name carries a quote and markup: text in the list, a quoted identifier in the statement.
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), CONFIG.replace("dims:", `  odd: {read: "(SELECT 1 AS \\"a\\"\\"b<i>x</i>\\")"}\ndims:`));
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pathToFileURL(html).href);
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const pane = page.getByRole("region", { name: "Query" });
    const editor = pane.getByRole("textbox", { name: "SQL statement" });
    await expect(pane.locator("tbody tr")).toHaveCount(12);
    const columns = pane.getByRole("list", { name: "Columns of orders" });
    await expect(columns.getByRole("listitem")).toHaveText(["order_dateDATE", "regionVARCHAR", "channelVARCHAR", /^revenueDECIMAL\(\d+,2\)$/]);
    await expect(pane.getByRole("list", { name: "Schema" })).not.toContainText("__row");

    // A click on a column: its quoted identifier at the cursor, and the editor has the focus.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await columns.getByRole("button", { name: "revenue", exact: true }).click();
    await expect(editor).toHaveText('"revenue"');
    await expect(editor).toBeFocused();
    // By keyboard: Enter on the table's name inserts it; Space on its toggle hides the columns and says so.
    await pane.getByRole("button", { name: "orders", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(editor).toHaveText('"revenue""orders"');
    const toggle = pane.getByRole("button", { name: "Columns of orders" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
    await expect(columns).toBeHidden();

    // Untrusted names: shown as text, inserted with the quote doubled.
    await page.keyboard.press("ControlOrMeta+A");
    await pane.getByRole("button", { name: "Columns of odd" }).click();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await pane.getByRole("list", { name: "Columns of odd" }).getByRole("button").click();
    await expect(editor).toHaveText('"a""b<i>x</i>"');
    await expect(pane.locator("i")).toHaveCount(0);

    // Preview fills the statement and runs it.
    await pane.getByRole("button", { name: "Preview orders" }).click();
    await expect(editor).toHaveText('SELECT * FROM "orders" LIMIT 100');
    await expect(pane.locator("thead th[data-column]")).toHaveCount(4); // without __row
    await expect(pane.locator("tbody tr")).toHaveCount(12);
    await pane.getByRole("button", { name: "Preview odd" }).click();
    await expect(pane.locator("tbody tr")).toHaveCount(1);
    await expect(pane.getByRole("alert")).toBeHidden();
    expect(errors).toEqual([]);

    // Below `lg` the browser starts collapsed; the keyboard opens it.
    await page.setViewportSize({ width: 800, height: 900 });
    await page.reload();
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await expect(editor).toBeVisible();
    const title = pane.locator("summary");
    await expect(title).toHaveText("Schema");
    await expect(pane.getByRole("button", { name: "orders", exact: true })).toBeHidden();
    await title.focus();
    await page.keyboard.press("Enter");
    await expect(pane.getByRole("button", { name: "orders", exact: true })).toBeVisible();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const placement of ["default", "dock"]) {
  test(`${placement} Query is a non-modal desktop side pane while Dashboard stays operable`, async ({ page }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-dock-"));
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      const html = buildSections(dir, placement === "dock" ? "dock" : "");
      await page.goto(pathToFileURL(html).href);
      const revenue = page.getByRole("group", { name: "Revenue", exact: true });
      await expect(revenue.getByText("$2,260.50")).toBeVisible();
      await page.getByRole("button", { name: "Query" }).click();
      const editor = page.getByRole("textbox", { name: "SQL statement" });
      await expect(editor).toBeVisible();
      expect(await editor.evaluate(el => !!el.closest('[aria-modal="true"], dialog:modal'))).toBe(false);
      const [a, b] = await Promise.all([revenue.boundingBox(), editor.boundingBox()]);
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
      const panel = editor.locator("xpath=ancestor::*[.//button[normalize-space(.)='Chart']][1]");
      await expect(panel.locator("tbody tr")).toHaveCount(12);
      const sql = "SELECT channel, SUM(revenue) AS total FROM sales GROUP BY 1 ORDER BY 1";
      await editor.click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(sql);
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);
      await page.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Query" }).click();
      await expect(editor).toHaveText(sql);
      await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);
      // Spec 0016 §3: the open dock collapses the filter panel; the viewer expands it and filters as before.
      await page.getByRole("button", { name: "Expand filters" }).click();
      await setFilter(page, "region", "EU");
      await expect(revenue.getByText("$850.00")).toBeVisible();
      await page.getByRole("tab", { name: "Detail", exact: true }).click();
      await expect(page.getByRole("group", { name: "Orders", exact: true }).getByText("6", { exact: true })).toBeVisible();
      expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
      await expect(editor).toBeVisible();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

// Spec 0016 §3 and acceptance 3: Maximize gives the dock the page's width and hides the dashboard without touching its
// section, filters or link; Escape restores; Close brings back the filter panel the dock had collapsed; reopening starts
// docked; a filter panel the viewer collapsed by hand stays collapsed; `query: tab` has no Maximize.
test("maximize Query: full width, Escape restores, the filter panel steps aside and comes back", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-max-"));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pathToFileURL(buildSections(dir, "")).href + "#region=EU&tab=2");
    const orders = page.getByRole("group", { name: "Orders", exact: true });
    await expect(orders.getByText("6", { exact: true })).toBeVisible(); // README: 6 EU rows
    const collapseFilters = page.getByRole("button", { name: "Collapse filters" });
    await expect(collapseFilters).toBeVisible();
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const pane = page.getByRole("region", { name: "Query" });
    await expect(pane.getByRole("textbox", { name: "SQL statement" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Expand filters, 1 active" })).toBeVisible();
    const maximize = pane.getByRole("button", { name: "Maximize" });
    await expect(maximize).toHaveAttribute("aria-pressed", "false");
    await maximize.click();
    const restore = pane.getByRole("button", { name: "Restore" });
    await expect(restore).toHaveAttribute("aria-pressed", "true");
    await expect(restore).toBeFocused();
    expect((await pane.boundingBox()).width).toBe(1440);
    await expect(orders).toBeHidden();
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    await page.keyboard.press("Escape");
    await expect(maximize).toHaveAttribute("aria-pressed", "false");
    await expect(pane).toBeVisible();
    await expect(orders.getByText("6", { exact: true })).toBeVisible();
    await maximize.click();
    await pane.getByRole("button", { name: "Close" }).click();
    await expect(collapseFilters).toBeVisible(); // the dock had collapsed it; Close brings it back
    await expect(orders.getByText("6", { exact: true })).toBeVisible();
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await expect(pane.getByRole("button", { name: "Maximize" })).toHaveAttribute("aria-pressed", "false"); // reopening starts docked
    await pane.getByRole("button", { name: "Close" }).click();
    await collapseFilters.click(); // by hand: the dock leaves it as it is
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await pane.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("button", { name: "Expand filters, 1 active" })).toBeVisible();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const tabDir = fs.mkdtempSync(path.join(os.tmpdir(), "query-max-tab-"));
  try {
    await page.goto(pathToFileURL(buildSections(tabDir, "tab")).href);
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "SQL statement" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Maximize" })).toBeHidden();
  } finally { fs.rmSync(tabDir, { recursive: true, force: true }); }
});

test("keep as tile saves the dock result in the current filtered Dashboard tab", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-keep-tabs-"));
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  fs.copyFileSync(path.join(root, "fixtures/hand/sections.yaml"), path.join(dir, "dashboard.yaml"));
  const port = 8920 + Math.floor(Math.random() * 30);
  const server = spawn(cliCommand, cliArgs(["serve", "dashboard.yaml", "--port", String(port), "--debounce", "0.1"]), { cwd: dir, stdio: "ignore" });
  try {
    await expect.poll(async () => {
      try { return (await (await fetch(`http://127.0.0.1:${port}/`)).text()).includes("<title>Hand sections</title>"); }
      catch { return false; }
    }, { timeout: 20000 }).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${port}/`);
    await setFilter(page, "region", "EU");
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "SQL statement" });
    const panel = editor.locator("xpath=ancestor::*[.//button[normalize-space(.)='Chart']][1]");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("SELECT channel, SUM(revenue) AS total FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1");
    await page.keyboard.press("ControlOrMeta+Enter");
    // Hand fixture: EU Online 100+120+140, Retail 150+180+160.
    await expect(panel.locator("tbody tr")).toHaveText(["Online360.00", "Retail490.00"]);
    await page.getByRole("tab", { name: "Detail", exact: true }).click();
    await expect(editor).toBeVisible();
    await panel.getByRole("button", { name: "Keep as tile" }).click();
    const saved = page.getByRole("group", { name: "Query 1 · 2 rows", exact: true });
    await expect(saved).toBeVisible({ timeout: 15000 });
    await expect(saved).toContainText("360.00");
    await expect(saved).toContainText("490.00");
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    await expect(page.getByRole("group", { name: "Orders", exact: true }).getByText("6", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(saved).not.toBeVisible();
  } finally {
    server.kill("SIGINT");
    await new Promise(done => server.once("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tab Query returns to the filtered second Dashboard section without changing its link or result", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-tab-"));
  try {
    const html = buildSections(dir, "tab");
    await page.goto(`${pathToFileURL(html).href}#region=EU&tab=2`);
    await expect(page.getByRole("group", { name: "Orders", exact: true }).getByText("6", { exact: true })).toBeVisible();
    const sections = page.getByRole("tablist").filter({ has: page.getByRole("tab", { name: "Detail", exact: true }) });
    await expect(sections.getByRole("tab")).toHaveText(["Overview", "Detail"]);
    const querySwitch = page.getByRole("button", { name: "Query", exact: true }).or(page.getByRole("tab", { name: "Query", exact: true }));
    await querySwitch.click();
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    const editor = page.getByRole("textbox", { name: "SQL statement" });
    await expect(editor).toBeVisible();
    const panel = editor.locator("xpath=ancestor::*[.//button[normalize-space(.)='Chart']][1]");
    await expect(panel.locator("tbody tr")).toHaveCount(12);
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    const sql = "SELECT channel, SUM(revenue) AS total FROM sales GROUP BY 1 ORDER BY 1";
    await page.keyboard.type(sql);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);
    await page.getByRole("button", { name: "Dashboard", exact: true }).or(page.getByRole("tab", { name: "Dashboard", exact: true })).click();
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    await expect(page.getByRole("group", { name: "Orders", exact: true }).getByText("6", { exact: true })).toBeVisible();
    await querySwitch.click();
    expect(new URL(page.url()).hash).toBe("#region=EU&tab=2");
    await expect(editor).toHaveText(sql);
    await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("narrow dock returns by keyboard without page overflow", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-narrow-"));
  try {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(pathToFileURL(build(dir)).href);
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    const launcher = page.getByRole("button", { name: "Query", exact: true });
    await launcher.click();
    const editor = page.getByRole("textbox", { name: "SQL statement" });
    await expect(editor).toBeVisible();
    expect(await editor.evaluate(el => !!el.closest('[aria-modal="true"], dialog:modal'))).toBe(false);
    const back = page.getByRole("button", { name: "Back", exact: true });
    await expect(back).toBeVisible();
    await editor.focus();
    for (let i = 0; i < 100 && !(await back.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(back).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    // The chart is reachable: after Chart, scrolling brings a real area of it into view through every clipping parent.
    await page.getByRole("button", { name: "Chart", exact: true }).click();
    const canvas = page.locator("canvas");
    await expect(canvas).toHaveCount(1);
    await canvas.scrollIntoViewIfNeeded();
    const visible = await canvas.evaluate(el => {
      let r = el.getBoundingClientRect();
      let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflow === "visible") continue;
        const c = p.getBoundingClientRect();
        [l, t, rt, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rt, c.right), Math.min(b, c.bottom)];
      }
      return { w: Math.min(rt, innerWidth) - Math.max(l, 0), h: Math.min(b, innerHeight) - Math.max(t, 0) };
    });
    expect(visible.h).toBeGreaterThan(100);
    expect(visible.w).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await back.focus();
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(launcher.or(page.getByRole("button", { name: "Dashboard", exact: true })).or(page.getByRole("tab", { name: "Dashboard", exact: true }))).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("`query: false` leaves no Query button and no editor in the page", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "query-off-"));
  try {
    const html = build(dir, "query: false\n");
    await page.goto(pathToFileURL(html).href);
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$2,260.50")).toBeVisible();
    await expect(page.getByRole("button", { name: "Query" })).toHaveCount(0);
    expect(fs.readFileSync(html, "utf8")).not.toContain("cm-editor");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
