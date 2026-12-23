// Pivot and table journeys over the real file:// dashboard.
// Expected values are hand-computed in fixtures/hand/README.md.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = "fixtures/hand/dist/hand-pivot-table.html";
// README order: ascending dates; tied dates retain snapshot __row order.
const expected = [100, 200, 150, 250, 120, 220, 180, 270, 140, 240, 160, 230.5];

test.beforeAll(() => {
  execFileSync(
    cliCommand,
    cliArgs(["build", "fixtures/hand/pivot-table.yaml"]),
    { cwd: root, stdio: "pipe" },
  );
});

async function open(page) {
  const errors = [];
  page.on("console", message => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(pathToFileURL(root + output).href);
  return errors;
}

const tile = (page, title) => page.getByRole("group", { name: title });

// Spec 0021 acceptance 1: the expected values come from the hand fixture, not the renderer.
test("semantic table pages and sorts the entire hand dataset", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-pages-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Tables\nsources:\n  sales: {read: "read_parquet('sales.parquet')"}\ntiles:\n  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue], page_size: 5}\n  - {type: table, title: Large, sql: "SELECT id FROM range(1500) t(id)", page_size: 50}\n`);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", "page.html"]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const sales = page.getByRole("group", { name: /^Sales( ·|$)/ });
    const rows = sales.locator("table tbody tr");
    await expect(rows).toHaveCount(5);
    const revenues = () => rows.locator("td:last-child").allTextContents().then(xs => xs.map(x => Number(x.replaceAll(",", ""))));
    await expect.poll(revenues).toEqual(expected.slice(0, 5));
    await expect(sales).toContainText(/1\s*[–-]\s*5\s+of\s+12/);
    const sizes = sales.getByRole("combobox").filter({ has: page.locator('option[value="10"]') });
    await expect.poll(async () => (await sizes.locator("option").allTextContents()).map(s => s.trim()).sort()).toEqual(["10", "100", "25", "5", "50"]);
    await sales.getByRole("button", { name: /next/i }).click();
    await expect(sales).toContainText(/6\s*[–-]\s*10\s+of\s+12/);
    await expect.poll(revenues).toEqual(expected.slice(5, 10));
    await sales.getByRole("button", { name: /next/i }).click();
    await expect(rows).toHaveCount(2);
    await expect.poll(revenues).toEqual(expected.slice(10));
    await sales.getByRole("button", { name: /previous/i }).click();
    await expect(sales).toContainText(/6\s*[–-]\s*10\s+of\s+12/);
    const salesJump = sales.getByRole("spinbutton");
    await salesJump.fill("3");
    await salesJump.press("Enter");
    await expect(rows).toHaveCount(2);
    await sizes.selectOption("25");
    await expect(rows).toHaveCount(12);
    const region = sales.getByRole("columnheader", { name: /region/i });
    const revenue = sales.getByRole("columnheader", { name: /revenue/i });
    await region.click();
    await revenue.click({ modifiers: ["Shift"] });
    await revenue.click({ modifiers: ["Shift"] });
    await expect(region).toHaveAttribute("aria-sort", "ascending");
    await expect(revenue).toHaveAttribute("aria-sort", "descending");
    await expect(region).toContainText("1");
    await expect(revenue).toContainText("2");
    for (const [index, values] of [[0, ["2025-02-15", "EU", "Retail", "180"]], [5, ["2025-01-05", "EU", "Online", "100"]], [6, ["2025-02-25", "US", "Retail", "270"]]]) {
      const cells = rows.nth(index).getByRole("cell");
      for (const [i, value] of values.entries()) await expect(cells.nth(i)).toContainText(value);
    }
    const large = page.getByRole("group", { name: /^Large( ·|$)/ });
    await expect(large).toContainText(/1[,\s]?500/);
    const jump = large.getByRole("spinbutton");
    await jump.fill("30");
    await jump.press("Enter");
    const largeRows = large.locator("table tbody tr");
    await expect(largeRows).toHaveCount(50);
    await expect(largeRows.first()).toHaveText("1,450");
    await expect(largeRows.last()).toHaveText("1,499");
    expect(errors).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("pivot renders SQL totals and clicking a data row filters the dashboard", async ({ page }) => {
  const errors = await open(page);
  const pivot = tile(page, "Region × month");
  await expect(pivot).not.toHaveAttribute("aria-busy", "true");

  const eu = pivot.getByRole("row", { name: /^EU/ });
  await expect(eu.getByRole("cell").nth(1)).toHaveText("$300.00");
  await expect(pivot.getByRole("button", { name: /^(EU|US)$/ })).toHaveCount(2);
  await expect(pivot.locator("tbody").getByRole("button", { name: "Total", exact: true })).toHaveCount(0); // the Total row filters nothing; its column header sorts

  await pivot.getByRole("button", { name: "EU", exact: true }).click();
  await expect(tile(page, "Revenue").getByText("$850.00", { exact: true })).toBeVisible();
  await expect(pivot.getByRole("button", { name: /^(EU|US)$/ })).toHaveCount(1);
  await expect(pivot.getByRole("row", { name: /^US/ })).toHaveCount(0);
  await expect(pivot.getByRole("row", { name: /^EU/ }).getByRole("cell").nth(1)).toHaveText("$300.00");
  expect(errors).toEqual([]);
});

// WCAG contrast of a text colour on a background colour, as the browser paints them.
const contrast = (page, text, background) => page.evaluate(([text, background]) => {
  const pixel = colors => {
    const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    for (const color of colors) Object.assign(c, { fillStyle: color }).fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const [a, b] = [pixel([background, text]), pixel([background])].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}, [text, background]);

// Spec 0021 §7 and acceptance 8. README: EU 250.00, 300.00, 300.00 (850.00); US 450.00, 490.00, 470.50 (1,410.50).
// #440 (spec 0021 §7): the SQL's order is A, B; by value B comes first in both pivots, though a double holds neither pair apart.
test("pivot sorts and shows integers beyond 2^53 and large DECIMALs by their exact values", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pivot-exact-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Exact pivot
sources:
  one: {read: "(SELECT 1 AS n)"}
tiles:
  - {type: pivot, title: Integers, sql: "SELECT * FROM (VALUES ('A', 'm', 9007199254740993::BIGINT), ('B', 'm', 9007199254740992), ('C', 'm', 5), ('D', 'm', NULL)) t(r, c, v)"}
  - {type: pivot, title: Decimals, format: {decimals: 4}, sql: "SELECT * FROM (VALUES ('A', 'm', 12345678901234567.9100::DECIMAL(21,4)), ('B', 'm', 12345678901234567.9000), ('C', 'm', -0.5)) t(r, c, v)"}
`);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", "page.html"]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    for (const [title, shown, ascending] of [
      ["Integers", ["9,007,199,254,740,993", "9,007,199,254,740,992", "5", "–"], ["C", "B", "A", "D"]],
      ["Decimals", ["12,345,678,901,234,567.9100", "12,345,678,901,234,567.9000", "-0.5000"], ["C", "B", "A"]],
    ]) {
      const pivot = tile(page, title);
      const labels = pivot.locator("tbody tr th");
      await expect(labels).toHaveText(["A", "B", "C", "D"].slice(0, shown.length));
      await expect(pivot.locator("tbody td")).toHaveText(shown);
      const m = pivot.getByRole("columnheader", { name: "m" });
      await m.click();
      await expect(m).toHaveAttribute("aria-sort", "ascending");
      await expect(labels).toHaveText(ascending);
      await m.click();
      await expect(m).toHaveAttribute("aria-sort", "descending");
      // An empty cell stays last in both directions.
      await expect(labels).toHaveText(title === "Integers" ? ["A", "B", "C", "D"] : ["A", "B", "C"]);
    }
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pivot: every sort button has a name, also over a column of NULL or of blank text", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pivot-names-"));
  try {
    for (const [lang, prefix, names] of [["en", "", ["Row labels", "(empty)", "Column 2", "Column 3", "m"]], ["de", "locale: de-DE\n", ["Zeilenbeschriftungen", "(leer)", "Spalte 2", "Spalte 3", "m"]]]) {
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), `${prefix}title: Pivot names
sources:
  one: {read: "(SELECT 1 AS n)"}
tiles:
  - {type: pivot, title: Blank, sql: "SELECT * FROM (VALUES ('A', NULL, 4), ('A', '', 3), ('A', ' ', 2), ('A', 'm', 1), ('B', NULL, 1), ('B', '', 2), ('B', ' ', 3), ('B', 'm', 4)) t(r, c, v)"}
`);
      execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", `${lang}.html`]), { cwd: dir, stdio: "pipe" });
      const errors = [];
      page.on("pageerror", e => errors.push(String(e)));
      await page.goto(pathToFileURL(path.join(dir, `${lang}.html`)).href);
      const pivot = tile(page, "Blank");
      const labels = pivot.locator("tbody tr th");
      await expect(labels).toHaveText(["A", "B"]);
      // Five headers, five buttons, each found by a name of its own.
      for (const name of names) await expect(pivot.getByRole("columnheader").getByRole("button", { name, exact: true })).toHaveCount(1);
      // They sort their own column: A before B by the one-space column's values (2, 3), B before A by NULL's (4, 1).
      await pivot.getByRole("button", { name: names[3], exact: true }).click();
      await expect(labels).toHaveText(["A", "B"]);
      await pivot.getByRole("button", { name: names[1], exact: true }).click();
      await expect(labels).toHaveText(["B", "A"]);
      await expect(pivot.getByRole("columnheader").nth(1)).toHaveAttribute("aria-sort", "ascending");
      expect(errors).toEqual([]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pivot: a header sorts the rows by pointer and keyboard with totals pinned, heatmap cells keep 4.5:1, Download saves the rows as CSV", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pivot-upgrade-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), fs.readFileSync(path.join(root, "fixtures/hand/pivot-table.yaml"), "utf8").replace("    click: region\n", "    click: region\n    heatmap: true\n"));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", "page.html"]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const pivot = tile(page, "Region × month");
    const labels = pivot.locator("tbody tr th");
    const headers = pivot.getByRole("columnheader");
    const cell = (row, at) => pivot.getByRole("row", { name: new RegExp(`^${row}`) }).getByRole("cell").nth(at);
    await expect(labels).toHaveText(["EU", "US", "Total"]);
    await expect(headers).toHaveText(["region", "2025-01", "2025-02", "2025-03", "Total"]);

    // 2025-02: EU $300.00 before US $490.00, then the reverse, then the SQL's order; Total stays last both ways.
    const february = pivot.getByRole("columnheader", { name: "2025-02" });
    await february.click();
    await expect(february).toHaveAttribute("aria-sort", "ascending");
    await expect(labels).toHaveText(["EU", "US", "Total"]);
    await february.click();
    await expect(february).toHaveAttribute("aria-sort", "descending");
    await expect(labels).toHaveText(["US", "EU", "Total"]);
    await expect(cell("US", 1)).toHaveText("$490.00");
    await expect(headers).toHaveText(["region", "2025-01", /^2025-02/, "2025-03", "Total"]);
    await expect(pivot.locator("tbody tr").last().getByRole("cell")).toHaveText(["$700.00", "$790.00", "$770.50", "$2,260.50"]);
    await february.click();
    await expect(february).not.toHaveAttribute("aria-sort");
    await expect(labels).toHaveText(["EU", "US", "Total"]);

    // The corner sorts by the row label, from the keyboard; the focus stays on the header's button through each redraw.
    const corner = pivot.getByRole("columnheader", { name: "region" });
    await corner.getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect(corner).toHaveAttribute("aria-sort", "ascending");
    await page.keyboard.press("Enter");
    await expect(corner).toHaveAttribute("aria-sort", "descending");
    await expect(labels).toHaveText(["US", "EU", "Total"]);
    await expect(corner.getByRole("button")).toBeFocused();
    // A filter redraws the pivot under the sort: the one row left, the total after it.
    await pivot.getByRole("button", { name: "US", exact: true }).click();
    await expect(labels).toHaveText(["US", "Total"]);
    await expect(corner).toHaveAttribute("aria-sort", "descending");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(labels).toHaveText(["US", "EU", "Total"]);

    // Heatmap: the least cell (EU 2025-01, $250.00) and the greatest (US 2025-02, $490.00) differ, totals are not tinted,
    // and the greatest keeps its text at 4.5:1 in both schemes.
    const color = (locator, property = "color") => locator.evaluate((node, property) => getComputedStyle(node)[property], property);
    const [least, greatest] = [cell("EU", 0), cell("US", 1)];
    await expect(least).toHaveText("$250.00");
    expect(await color(least, "backgroundColor")).not.toBe(await color(greatest, "backgroundColor"));
    expect(await pivot.locator("tbody td").evaluateAll(cells => cells.filter(c => c.style.backgroundColor).map(c => c.textContent))).toEqual(["$450.00", "$490.00", "$470.50", "$250.00", "$300.00", "$300.00"]);
    // #442: so do the header's sort buttons, on the surface (a month) and on a total's tint.
    const backdrop = locator => locator.evaluate(node => {
      for (let at = node; at; at = at.parentElement) if (!/, 0\)$|^transparent$/.test(getComputedStyle(at).backgroundColor)) return getComputedStyle(at).backgroundColor;
    });
    for (const scheme of ["light", "dark"]) {
      if (scheme === "dark") await page.getByRole("checkbox", { name: /dark/i }).check();
      expect(await contrast(page, await color(greatest), await color(greatest, "backgroundColor")), scheme).toBeGreaterThanOrEqual(4.5);
      for (const name of ["region", "2025-02", "Total"]) {
        const button = pivot.getByRole("columnheader", { name }).getByRole("button");
        expect(await contrast(page, await color(button), await backdrop(button)), `${name} header, ${scheme}`).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Download: the pivot's rows as the SQL gives them.
    const saved = page.waitForEvent("download", { timeout: 20000 });
    await pivot.getByRole("combobox", { name: /download region × month/i }).selectOption("csv");
    const lines = fs.readFileSync(await (await saved).path(), "utf8").trim().split(/\r?\n/);
    expect(lines[0]).toBe("r,c,v,r_total,c_total");
    expect(lines).toHaveLength(13); // 2 regions × 3 months, 2 region totals, 3 month totals, the grand total
    expect(lines).toContain("EU,2025-02,300.00,false,false");
    expect(lines).toContain("Total,Total,2260.50,true,true");
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("table drops a delayed page after a newer sort intent", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-stale-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Tables\nsources:\n  sales: {read: "read_parquet('sales.parquet')"}\ntiles:\n  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue], page_size: 5}\n`);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", "page.html"]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const sales = page.getByRole("group", { name: /^Sales( ·|$)/ });
    const rows = sales.locator("table tbody tr");
    const values = () => rows.locator("td:last-child").allTextContents().then(xs => xs.map(x => Number(x.replaceAll(",", ""))));
    await expect(rows).toHaveCount(5);
    await sales.getByRole("button", { name: /next/i }).click();
    await expect.poll(values).toEqual([220, 180, 270, 140, 240]);

    // Patch the cached engine module only in this page, after initial rendering.
    await page.evaluate(async () => {
      const { engine } = JSON.parse(document.getElementById("dashboard").textContent);
      const { AsyncPreparedStatement } = await import(engine.module.url);
      const original = AsyncPreparedStatement.prototype.query;
      const gates = [];
      window.tableDelivery = { gates };
      AsyncPreparedStatement.prototype.query = async function (...args) {
        const result = await original.apply(this, args);
        const names = result.schema.fields.map(field => field.name);
        if (result.numRows === 5 && ["order_date", "region", "channel", "revenue"].every(name => names.includes(name)) && gates.length < 2) {
          let release;
          const revenues = result.toArray().map(row => Number(row.revenue) / 100); // fixture DECIMAL(10,2)
          const gate = { released: new Promise(resolve => { release = resolve; }), release, closed: false, revenues };
          gates.push(gate);
          const close = this.close;
          this.close = async function (...closeArgs) {
            const value = await close.apply(this, closeArgs);
            gate.closed = true;
            return value;
          };
          await gate.released;
        }
        return result;
      };
    });
    await sales.evaluate(node => {
      const samples = window.tableSamples = [];
      const sample = () => samples.push([...node.querySelectorAll("table tbody tr")].map(row => Number(row.lastElementChild.textContent.replaceAll(",", ""))));
      window.tableObserver = new MutationObserver(sample);
      window.tableObserver.observe(node, { childList: true, characterData: true, subtree: true });
      window.tableSampling = true;
      const frame = () => { if (window.tableSampling) { sample(); requestAnimationFrame(frame); } };
      frame();
    });
    await sales.getByRole("button", { name: /previous/i }).click();
    await page.waitForFunction(() => window.tableDelivery.gates.length >= 1);
    expect(await page.evaluate(() => window.tableDelivery.gates[0].revenues)).toEqual([100, 200, 150, 250, 120]);
    const header = sales.getByRole("columnheader", { name: /revenue/i });
    await header.click();
    await page.evaluate(() => window.tableDelivery.gates[0].release());
    await page.waitForFunction(() => window.tableDelivery.gates[0].closed);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect.poll(values).toEqual([220, 180, 270, 140, 240]);
    expect(await page.evaluate(() => window.tableSamples.every(row => JSON.stringify(row) === JSON.stringify([220, 180, 270, 140, 240])))).toBe(true);
    await page.waitForFunction(() => window.tableDelivery.gates.length >= 2);
    expect(await page.evaluate(() => window.tableDelivery.gates[1].revenues)).toEqual([100, 120, 140, 150, 160]);
    await page.evaluate(() => window.tableDelivery.gates[1].release());
    await page.waitForFunction(() => window.tableDelivery.gates[1].closed);
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(values).toEqual([100, 120, 140, 150, 160]);
    const samples = await page.evaluate(() => {
      window.tableSampling = false;
      window.tableObserver.disconnect();
      return window.tableSamples;
    });
    expect(samples.every(row => [[220, 180, 270, 140, 240], [100, 120, 140, 150, 160]].some(valid => JSON.stringify(row) === JSON.stringify(valid)))).toBe(true);
    expect(errors).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("table counts filters, pages tied dates without gaps and follows the theme", async ({ page }) => {
  const errors = await open(page);
  const table = tile(page, "Sales rows");
  const pivot = tile(page, "Region × month");
  await expect(table).not.toHaveAttribute("aria-busy", "true");
  await expect(table).toContainText("12 rows (filtered)");

  await pivot.getByRole("button", { name: "EU", exact: true }).click();
  await expect(tile(page, "Revenue").getByText("$850.00", { exact: true })).toBeVisible();
  await expect(pivot.getByRole("button", { name: /^(EU|US)$/ })).toHaveCount(1);
  await expect(table).toContainText("6 rows (filtered)");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(table).toContainText("12 rows (filtered)");

  await table.getByRole("combobox").filter({ has: page.locator('option[value="10"]') }).selectOption("10");
  await table.getByRole("columnheader", { name: /order_date/i }).click();
  const rows = table.locator("table tbody tr");
  await expect(rows).toHaveCount(10);
  await expect(rows.first().getByRole("cell").first()).toHaveText("2025-01-05");
  const revenues = async () => Promise.all((await rows.all()).map(async row => Number(await row.getByRole("cell").last().textContent())));
  expect(await revenues()).toEqual(expected.slice(0, 10));
  await table.getByRole("button", { name: /next/i }).click();
  await expect(rows).toHaveCount(2);
  expect(await revenues()).toEqual(expected.slice(10));

  const grid = table.locator("table");
  const background = () => grid.evaluate(node => {
    for (let current = node; current; current = current.parentElement) {
      const color = getComputedStyle(current).backgroundColor;
      if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
    }
  });
  const dark = page.getByRole("checkbox", { name: "Dark theme" });
  await dark.uncheck();
  const light = await background();
  await dark.check();
  await expect.poll(background).not.toBe(light);
  await dark.uncheck();
  await expect.poll(background).toBe(light);
  expect(errors).toEqual([]);
});
