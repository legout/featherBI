// Spec 0012 §4: the Vega-Lite tile — the page puts the query's rows in as the spec's `data.values`, a click on a mark
// filters, and `data` in the spec is a build error naming the tile. The example's rows are hand-written: Web 1200 + 1350
// + 1500 = 4050, App 800 + 900 + 960 = 2660, Store 600 + 640 + 680 = 1920, 8630 in total; the SQL orders by channel
// (App, Store, Web), and Vega-Lite draws the bars in that order.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { countHashWrites, hashWrites, pageHash } from "./hash-writes.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test.describe("editable Vega selections", () => {
  let dir, file;
  test.beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-editable-"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Editable Vega
name: editable-vega
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
  calendar: {read: "(SELECT (DATE '2025-02-20' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 19) t(i))"}
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
  quantities: {read: "(VALUES (10), (20), (30), (40), (NULL)) t(qty)"}
  ranked: {read: "(VALUES (1,70,1),(2,60,2),(4,50,3),(NULL,40,4),(3,30,5),(5,20,6),(6,10,7)) t(tick, amount, ord)"}
  ascending: {read: "(VALUES (1,50,1),(2,40,2),(NULL,30,3),(3,20,4),(4,10,5)) t(tick, amount, ord)"}
  ordinal_dates: {read: "(VALUES (DATE '2025-01-01',50,1),(DATE '2025-01-02',40,2),(NULL,30,3),(DATE '2025-01-03',20,4),(DATE '2025-01-04',10,5)) t(day, amount, ord)"}
  categories: {read: "(VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4)) t(category, amount)"}
  missing_categories: {read: "(VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4), (NULL, 5)) t(category, amount)"}
  region_sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('D', 'DE', 4)) t(category, region, amount)"}
dims:
  category: {col: category}
  region: {col: region}
date: {col: day, default: all}
ranges:
  x: {col: x}
  y: {col: y}
  qty: {col: qty}
  tick: {col: tick}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - type: vega
    title: Daily sales
    select: {x: date}
    sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Calendar total, sql: "SELECT SUM(amount) AS value FROM calendar WHERE {{filters:calendar}}"}
  - type: vega
    title: Calendar days
    select: {x: date}
    sql: "SELECT day, amount FROM calendar WHERE {{filters:calendar}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Points
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
  - type: vega
    title: Authored interval
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
  - type: vega
    title: Authored scale
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
        - {name: viewport, select: {type: interval, encodings: [x], translate: false}, bind: scales}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
  - {type: kpi, title: Ranked total, sql: "SELECT SUM(amount) AS value FROM ranked WHERE {{filters:ranked}}"}
  - type: vega
    title: Ranked numbers
    select: {x: tick}
    sql: "SELECT tick, amount, ord FROM ranked WHERE {{filters:ranked}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: tick, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Ascending total, sql: "SELECT SUM(amount) AS value FROM ascending WHERE {{filters:ascending}}"}
  - type: vega
    title: Ascending numbers
    select: {x: tick}
    sql: "SELECT tick, amount, ord FROM ascending WHERE {{filters:ascending}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: tick, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Ordinal date total, sql: "SELECT SUM(amount) AS value FROM ordinal_dates WHERE {{filters:ordinal_dates}}"}
  - type: vega
    title: Ordinal dates
    select: {x: date}
    sql: "SELECT day, amount, ord FROM ordinal_dates WHERE {{filters:ordinal_dates}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Quantity rows, sql: "SELECT COUNT(*) AS value FROM quantities WHERE {{filters:quantities}}"}
  - type: vega
    title: Quantities
    select: {x: qty}
    sql: "SELECT qty FROM quantities WHERE {{filters:quantities}} ORDER BY qty"
    spec:
      mark: point
      encoding:
        x: {field: qty, type: quantitative}
  - {type: kpi, title: Category total, sql: "SELECT SUM(amount) AS value FROM categories WHERE {{filters:categories}}"}
  - type: vega
    title: Category points
    select: {x: category}
    sql: "SELECT category, amount FROM categories WHERE {{filters:categories}} ORDER BY category"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Missing category total, sql: "SELECT SUM(amount) AS value FROM missing_categories WHERE {{filters:missing_categories}}"}
  - type: vega
    title: Categories with null
    select: {x: category}
    sql: "SELECT category, amount FROM missing_categories WHERE {{filters:missing_categories}} ORDER BY category"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Region total, sql: "SELECT SUM(amount) AS value FROM region_sales WHERE {{filters:region_sales}}"}
  - type: vega
    title: Region bars
    select: {x: category}
    sql: "SELECT category, amount FROM region_sales WHERE {{filters:region_sales}} ORDER BY category"
    spec:
      mark: bar
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
`);
    file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
  });
  const buildTicks = limit => {
      fs.writeFileSync(path.join(dir, `ticks-${limit}.yaml`), `title: Precise Vega ticks
sources:
  ticks: {read: "(SELECT 1000000000000000::BIGINT + i AS tick, i AS value FROM generate_series(0, ${limit}) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [1000000000000000, ${1000000000000000 + limit}]}}
        y: {field: value, type: quantitative}
`);
      execFileSync(cliCommand, cliArgs(["build", `ticks-${limit}.yaml`, "--offline", "--out", `ticks-${limit}.html`]), { cwd: dir, stdio: "pipe" });
  };
  test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tile = (page, name) => page.getByRole("group", { name, exact: true });
  const dayX = async (page, index) => {
    const marks = tile(page, "Daily sales").locator("g.mark-symbol path");
    await expect(marks).toHaveCount(10);
    const box = await marks.nth(index - 1).boundingBox();
    return box.x + box.width / 2;
  };
  const dayY = async page => {
    const box = await tile(page, "Daily sales").locator("g.mark-line path").first().boundingBox();
    return box.y + box.height / 2;
  };
  test("Vega date selection previews a move and applies a form change once", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    const sales = tile(page, "Sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(sales.getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await expect.soft(sales.getByText("12", { exact: true })).toBeVisible();
    expect.soft((await pageHash(page))).toBe("#date=2025-01-03..2025-01-05");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(chart.getByText(/2025-01-05|01\/05\/2025|Jan(?:uary)? 5,? 2025/)).toBeVisible({ timeout: 5000 });
    await expect.soft(chart.getByText(/2025-01-07|01\/07\/2025|Jan(?:uary)? 7,? 2025/)).toBeVisible({ timeout: 5000 });
    await page.mouse.up();
    await expect.soft(sales.getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-01-05..2025-01-07");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeVisible({ timeout: 5000 });
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("date minimum", { exact: true }).fill("2025-01-05");
    await form.getByLabel("date maximum", { exact: true }).fill("2025-01-08");
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect.soft(sales.getByText("26", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(2);
  });
  test("Vega date selection resizes one edge without moving the other", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 5), to = await dayX(page, 7), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.mouse.up();
    await expect.soft(tile(page, "Sales").getByText("25", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-01-03..2025-01-07");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
  test("a newer external filter wins over a held Vega selection move", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.evaluate(() => { location.hash = "date=2025-01-08..2025-01-09"; });
    await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
    await page.mouse.up();
    await page.getByRole("heading", { name: "Editable Vega" }).click();
    await expect.soft(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-01-08..2025-01-09");
    expect.soft(await hashWrites(page)).toBe(0);

    await page.goto(pathToFileURL(file).href + "#category=B");
    const bars = tile(page, "Region bars");
    await expect(bars.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible();
    await bars.scrollIntoViewIfNeeded();
    const marks = bars.locator("g.role-mark.marks path");
    await expect(marks).toHaveCount(4);
    const [b, d] = await Promise.all([1, 3].map(i => marks.nth(i).boundingBox()));
    const barY = b.y + b.height - 2;
    await page.mouse.move(b.x + b.width / 2, barY);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width / 2, barY, { steps: 8 });
    await page.evaluate(() => { location.hash = "#category=B&region=NL"; });
    await expect(marks).toHaveCount(3, { timeout: 5000 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#category=B&region=NL");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a Vega selection form respects a newer dimension filter", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#category=B&category=C&category=D");
    const bars = tile(page, "Region bars");
    await expect(bars.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Region total").getByText("9", { exact: true })).toBeVisible();
    await bars.getByRole("button", { name: "Edit selection", exact: true }).click();
    const form = bars.getByRole("group", { name: "Edit selection", exact: true });
    const maximum = form.getByLabel("category maximum", { exact: true });
    const selected = () => maximum.evaluate(node => node.tagName === "SELECT" ? node.selectedOptions[0]?.label : node.value);
    expect(await selected()).toBe("D");
    await page.evaluate(() => { location.hash = "#category=B&category=C&category=D&region=NL"; });
    await expect(bars.locator("g.role-mark.marks path")).toHaveCount(3, { timeout: 5000 });
    if (await form.isVisible()) {
      expect.soft(await selected()).not.toBe("D");
      await form.getByRole("button", { name: "Apply", exact: true }).click();
      expect.soft(new URLSearchParams((await pageHash(page)).slice(1)).getAll("category")).not.toContain("D");
    }
  });
  test("an open Vega selection form never applies a category a newer filter removed", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#category=B");
    const bars = tile(page, "Region bars");
    await expect(bars.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible();
    await bars.getByRole("button", { name: "Edit selection", exact: true }).click();
    const form = bars.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("category maximum", { exact: true }).selectOption({ label: "D" });
    await page.evaluate(() => { location.hash = "#category=B&region=NL"; });
    await expect(bars.locator("g.role-mark.marks path")).toHaveCount(3, { timeout: 5000 });
    if (await form.isVisible()) await form.getByRole("button", { name: "Apply", exact: true }).click();
    expect.soft((await pageHash(page))).toBe("#category=B&region=NL");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a newer date wins when a held Vega replacement continues moving", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const seven = await dayX(page, 7), eight = await dayX(page, 8), nine = await dayX(page, 9), y = await dayY(page);
    await page.mouse.move(seven, y);
    await page.mouse.down();
    await page.mouse.move(eight, y, { steps: 8 });
    await page.evaluate(() => { location.hash = "date=2025-01-01..2025-01-02"; });
    await expect(tile(page, "Sales").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
    await page.mouse.move(nine, y, { steps: 8 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect.soft((await pageHash(page))).toBe("#date=2025-01-01..2025-01-02");
    expect.soft(await hashWrites(page)).toBe(0);
  });
  test("cancelled Vega moves stay cancelled after an unrelated click", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.evaluate(() => document.addEventListener("pointerdown", event => { window.brushPointer = event.pointerId; }, true));
    for (const cancel of ["return", "Escape", "pointercancel"]) {
      await page.evaluate(() => { location.hash = "date=2025-01-03..2025-01-05"; window.rangeChanges = []; });
      await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
      await page.mouse.move(from, y);
      await page.mouse.down();
      await page.mouse.move(to, y, { steps: 8 });
      if (cancel === "return") await page.mouse.move(from, y, { steps: 8 });
      if (cancel === "Escape") await page.keyboard.press("Escape");
      if (cancel === "pointercancel") await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointercancel", { pointerId: window.brushPointer, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, bubbles: true })), { x: to, y });
      await page.mouse.up();
      await page.getByRole("heading", { name: "Editable Vega" }).click();
      await expect.soft(tile(page, "Sales").getByText("12", { exact: true }), cancel).toBeVisible({ timeout: 5000 });
      expect.soft((await pageHash(page)), cancel).toBe("#date=2025-01-03..2025-01-05");
      expect.soft(await hashWrites(page), cancel).toBe(0);
    }
  });
  test("a second finger cancels a Vega selection move", async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    try {
      await countHashWrites(page);
      await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
      await expect(tile(page, "Daily sales").getByLabel("Vega visualization").locator("svg")).toBeVisible();
      await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
      const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      for (const second of ["plot", "header"]) {
        await page.evaluate(() => { location.hash = "date=2025-01-03..2025-01-05"; window.rangeChanges = []; });
        await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
        const heading = await page.getByRole("heading", { name: "Editable Vega" }).boundingBox();
        const other = second === "plot" ? { x: to + 30, y, id: 2 } : { x: heading.x + heading.width / 2, y: heading.y + heading.height / 2, id: 2 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: to, y, id: 1 }, other] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.getByRole("heading", { name: "Editable Vega" }).tap();
        await expect.soft(tile(page, "Sales").getByText("12", { exact: true }), second).toBeVisible();
        expect.soft((await pageHash(page)), second).toBe("#date=2025-01-03..2025-01-05");
        expect.soft(await hashWrites(page), second).toBe(0);
      }
    } finally { await context.close(); }
  });
  for (const fixture of [
    { name: "small", expression: "i * 1e-16", min: "0", max: "1e-15", initial: "2e-16..4e-16", expected: "3e-16..5e-16" },
    { name: "large", expression: "1000000000000 + i * 0.001", min: "1000000000000", max: "1000000000000.01", initial: "1000000000000.002..1000000000000.004", expected: "1000000000000.003..1000000000000.005" },
    { name: "tiny", expression: "i * 1e-102", min: "0", max: "1e-101", initial: "2e-102..4e-102", expected: "3e-102..5e-102" },
  ]) test(`Vega moving ${fixture.name} numeric steps preserves the range`, async ({ page }) => {
    await countHashWrites(page);
    fs.writeFileSync(path.join(dir, "step.yaml"), `title: Step ticks
sources:
  ticks: {read: "(SELECT ${fixture.expression} AS tick, i AS value FROM generate_series(0, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [${fixture.min}, ${fixture.max}]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "step.yaml", "--offline", "--out", "step.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(`${pathToFileURL(path.join(dir, "step.html")).href}#tick=${fixture.initial}`);
    const chart = tile(page, "Ticks");
    await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
    expect((await pageHash(page))).toBe(`#tick=${fixture.initial}`);
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(11);
    const [a, b] = await Promise.all([3, 4].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
    await page.mouse.up();
    const result = decodeURIComponent((await pageHash(page))).slice(6);
    if (fixture.name === "tiny") {
      expect.soft([fixture.initial, fixture.expected]).toContain(result);
      if (result === fixture.initial) expect.soft(await hashWrites(page)).toBe(0);
    } else expect.soft(result).toBe(fixture.expected);
    await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega moving a decimal range retains inclusive endpoints", async ({ page }) => {
    fs.writeFileSync(path.join(dir, "decimal.yaml"), `title: Decimal ticks
sources:
  ticks: {read: "(SELECT i / 10.0 AS tick, i AS value FROM generate_series(0, 10) t(i) UNION ALL SELECT 1.2345678901234567, 12)"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [0, 1]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "decimal.yaml", "--offline", "--out", "decimal.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(`${pathToFileURL(path.join(dir, "decimal.html")).href}#tick=0.4..0.6`);
    const chart = tile(page, "Ticks");
    await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
    expect((await pageHash(page))).toBe("#tick=0.4..0.6");
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(12);
    const [a, b] = await Promise.all([5, 7].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#tick=0.6..0.8");
    await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const fixture of [{ name: "decimal", expression: "i / 10.0", max: 1, expected: "0..1" }, { name: "integer", expression: "i", max: 10, expected: "0..10" }]) test(`a new Vega ${fixture.name} selection uses the intended endpoints`, async ({ page }) => {
    fs.writeFileSync(path.join(dir, "ordinary.yaml"), `title: Ordinary ticks
sources:
  ticks: {read: "(SELECT ${fixture.expression} AS tick, i AS value FROM generate_series(0, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [0, ${fixture.max}]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "ordinary.yaml", "--offline", "--out", "ordinary.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pathToFileURL(path.join(dir, "ordinary.html")).href);
    const chart = tile(page, "Ticks");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Rows").getByText("11", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("");
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(11);
    const [a, b] = await Promise.all([0, 10].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe(`#tick=${fixture.expected}`);
    await expect.soft(tile(page, "Rows").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const width of [1440, 390]) test(`a new Vega large-integer selection snaps to whole rows at ${width}px`, async ({ page }) => {
    buildTicks(100);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(pathToFileURL(path.join(dir, "ticks-100.html")).href);
    const chart = tile(page, "Ticks");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Rows").getByText("101", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("");
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(101);
    const [a, b] = await Promise.all([11, 22].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = Math.round(plot.y + plot.height / 2);
    await page.mouse.move(Math.round(a.x + a.width / 2), y);
    await page.mouse.down();
    await page.mouse.move(Math.round(b.x + b.width / 2), y, { steps: 8 });
    await page.mouse.up();
    expect.soft(decodeURIComponent(await pageHash(page))).toBe("#tick=1000000000000011..1000000000000022");
    await expect.soft(tile(page, "Rows").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const { limit, low, high, from, to } of [
    { limit: 1000, low: 111, high: 226, from: 168, to: 188 },
    { limit: 50, low: 11, high: 22, from: 16, to: 18 },
  ]) {
    test(`Vega moves large integer bounds exactly over ${limit} ticks`, async ({ page }) => {
      buildTicks(limit);
      await page.setViewportSize({ width: 1440, height: 900 });
      const base = 1000000000000000n;
      await page.goto(pathToFileURL(path.join(dir, `ticks-${limit}.html`)).href + `#tick=${base + BigInt(low)}..${base + BigInt(high)}`);
      const chart = tile(page, "Ticks");
      await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
      await expect(tile(page, "Rows").getByText(String(high - low + 1), { exact: true })).toBeVisible();
      await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled({ timeout: 5000 });
      const marks = chart.locator("g.mark-symbol path");
      await expect(marks).toHaveCount(limit + 1);
      const [a, b] = await Promise.all([from, to].map(i => marks.nth(i).boundingBox()));
      const x = box => box.x + box.width / 2;
      const plot = await chart.getByLabel("Vega visualization").boundingBox();
      const y = plot.y + plot.height / 2;
      await page.mouse.move(x(a), y);
      await page.mouse.down();
      await page.mouse.move(x(b), y, { steps: 8 });
      await page.mouse.up();
      const bounds = new URLSearchParams((await pageHash(page)).slice(1)).get("tick").split("..").map(BigInt);
      expect.soft(bounds[0]).toBeGreaterThan(base + BigInt(low));
      expect.soft(bounds[1] - bounds[0]).toBe(BigInt(high - low));
    });
  }
  for (const fixture of [{ width: 320, size: "200%", first: 9, last: 10, total: "19" }, { width: 1440, size: "100%", first: 29, last: 30, total: "59" }]) {
    test(`Vega visible left grip resizes an edge selection at ${fixture.width}px`, async ({ page }) => {
      const date = day => `2025-01-${String(day).padStart(2, "0")}`;
      if (fixture.last === 30) {
        const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
        fs.writeFileSync(path.join(dir, "thirty.yaml"), yaml);
        execFileSync(cliCommand, cliArgs(["build", "thirty.yaml", "--offline", "--out", "thirty.html"]), { cwd: dir, stdio: "pipe" });
      }
      await page.setViewportSize({ width: fixture.width, height: 900 });
      await page.goto(`${pathToFileURL(fixture.last === 30 ? path.join(dir, "thirty.html") : file).href}#date=${date(fixture.first)}..${date(fixture.last)}`);
      await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fixture.size);
      const chart = tile(page, "Daily sales");
      await expect(tile(page, "Sales").getByText(fixture.total, { exact: true })).toBeVisible();
      await chart.scrollIntoViewIfNeeded();
      const marks = chart.locator("g.mark-symbol path");
      await expect(marks).toHaveCount(fixture.last);
      const [a, b] = await Promise.all([fixture.first - 1, fixture.last - 1].map(i => marks.nth(i).boundingBox()));
      const grips = await chart.locator("i").evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect(), s = getComputedStyle(node);
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: s.visibility === "visible" };
      }).filter(r => r.visible && r.width > 0 && r.height > r.width));
      const left = a.x + a.width / 2, right = b.x + b.width / 2;
      expect(grips).toHaveLength(1);
      const [grip] = grips;
      expect(Math.abs(grip.x - left)).toBeLessThan(Math.abs(grip.x - right));
      await page.mouse.move(grip.x, grip.y);
      const cursor = await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, grip);
      await page.mouse.down();
      await page.mouse.move(grip.x - (b.x - a.x), grip.y, { steps: 8 });
      await page.mouse.up();
      expect.soft(cursor).toMatch(/resize/);
      await expect.soft(tile(page, "Sales").getByText(String(fixture.first - 1 + fixture.first + fixture.last), { exact: true })).toBeVisible({ timeout: 5000 });
      expect.soft((await pageHash(page))).toBe(`#date=${date(fixture.first - 1)}..${date(fixture.last)}`);
    });
  }
  for (const { width, size, last } of [{ width: 1440, size: "100%", last: 10 }, { width: 390, size: "100%", last: 30 }, { width: 320, size: "200%", last: 10 }]) test(`a single Vega day at the plot edge moves without growing at ${width}px`, async ({ page }) => {
    const date = day => `2025-01-${String(day).padStart(2, "0")}`;
    if (last === 30) {
      const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
      fs.writeFileSync(path.join(dir, "thirty.yaml"), yaml);
      execFileSync(cliCommand, cliArgs(["build", "thirty.yaml", "--offline", "--out", "thirty.html"]), { cwd: dir, stdio: "pipe" });
    }
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${pathToFileURL(last === 30 ? path.join(dir, "thirty.html") : file).href}#date=${date(last)}..${date(last)}`);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText(String(last), { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe(`#date=${date(last)}..${date(last)}`);
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(last);
    const [a, b] = await Promise.all([last - 1, last - 2].map(i => marks.nth(i).boundingBox()));
    const from = a.x + a.width / 2, to = b.x + b.width / 2, y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe(`#date=${date(last - 1)}..${date(last - 1)}`);
    await expect.soft(tile(page, "Sales").getByText(String(last - 1), { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a single category on a Vega point scale moves to the next category", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#category=B");
    const chart = tile(page, "Category points");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Category total").getByText("2", { exact: true })).toBeVisible();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const [b, c] = await Promise.all([1, 2].map(i => marks.nth(i).boundingBox()));
    const x = box => box.x + box.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x(b), y);
    await page.mouse.down();
    await page.mouse.move(x(c), y, { steps: 8 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#category=C");
    await expect.soft(tile(page, "Category total").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const fixture of [{ title: "Ranked numbers", total: "Ranked total", initial: "130", count: 7, target: 4 }, { title: "Ascending numbers", total: "Ascending total", initial: "90", count: 5, target: 3 }]) test(`Vega ${fixture.title} with a missing category cannot be edited`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(pathToFileURL(file).href + "#tick=1..2");
    const chart = tile(page, fixture.title), total = tile(page, fixture.total);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText(fixture.initial, { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#tick=1..2");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator("g.role-axis-label text").getByText("null", { exact: true })).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    if (await edit.count()) await expect.soft(edit).toBeDisabled({ timeout: 5000 });
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(fixture.count);
    const [a, b] = await Promise.all([1, fixture.target].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const from = { x: a.x + a.width / 2, y: plot.y + plot.height / 2 };
    await page.mouse.move(from.x, from.y);
    expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, from)).not.toMatch(/move|resize/);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, from.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(decodeURIComponent(await pageHash(page))).not.toContain("NaN");
    await expect.soft(total.getByText(/^[\d,]+$/, { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a Vega ordinal date selection with a missing category cannot be edited", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-01-01..2025-01-02");
    const chart = tile(page, "Ordinal dates"), total = tile(page, "Ordinal date total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("90", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-01..2025-01-02");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator("g.role-axis-label text").getByText("null", { exact: true })).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    if (await edit.count()) await expect.soft(edit).toBeDisabled({ timeout: 5000 });
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(5);
    const [a, b] = await Promise.all([1, 3].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const from = { x: a.x + a.width / 2, y: plot.y + plot.height / 2 };
    await page.mouse.move(from.x, from.y);
    expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, from)).not.toMatch(/move|resize/);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, from.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(decodeURIComponent(await pageHash(page))).not.toContain("NaN");
    await expect.soft(total.getByText(/^[\d,]+$/, { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a Vega text category selection remains editable with a missing category", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#category=B");
    const chart = tile(page, "Categories with null");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Missing category total").getByText("2", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#category=B");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator("g.role-axis-label text").getByText("null", { exact: true })).toBeVisible();
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(5);
    const [b, c] = await Promise.all([1, 2].map(i => marks.nth(i).boundingBox()));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#category=C");
    await expect.soft(tile(page, "Missing category total").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega ignores null coordinates when clamping a moved range", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#qty=10..30");
    const chart = tile(page, "Quantities");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Quantity rows").getByText("3", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const [ten, twenty] = await Promise.all([0, 1].map(i => marks.nth(i).boundingBox()));
    const center = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    const from = center(twenty), to = center(ten);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#qty=10..30");
    await expect.soft(tile(page, "Quantity rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega rectangle moves both axes atomically", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, "Points"), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    await total.evaluate(node => {
      window.totalValues = [];
      new MutationObserver(() => window.totalValues.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
    });
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 });
    await expect.soft(total.getByText("11", { exact: true })).toBeVisible();
    expect.soft(await hashWrites(page)).toBe(0);
    await page.mouse.up();
    await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#x=2..3&y=2..3");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    const values = await page.evaluate(() => window.totalValues);
    expect.soft(values.every(value => (value.match(/[\d,]+/g) || []).every(number => ["11", "110"].includes(number)))).toBe(true);
  });
  test.describe("Vega presses outside the plot", () => {
    test.use({ hasTouch: true });
    for (const input of ["mouse", "touch"]) test(`a ${input} swipe below a Vega scatter plot leaves its selection unchanged`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      await countHashWrites(page);
      await page.goto(pathToFileURL(file).href + "#x=1..4&y=0..3");
      const chart = tile(page, "Points");
      await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
      await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
      expect(await pageHash(page)).toBe("#x=1..4&y=0..3");
      await chart.scrollIntoViewIfNeeded();
      const frame = await chart.locator("g.role-frame path").first().boundingBox();
      const marks = chart.locator("g.mark-symbol path");
      const [a, b] = await Promise.all([0, 1].map(i => marks.nth(i).boundingBox()));
      const start = { x: Math.round(b.x + b.width / 2), y: Math.round(frame.y + frame.height + 11) };
      const end = { x: start.x, y: Math.round(start.y - (a.y - b.y)) };
      if (input === "mouse") {
        await page.mouse.move(start.x, start.y); await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up();
      } else {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      }
      expect.soft(await pageHash(page)).toBe("#x=1..4&y=0..3");
      await expect.soft(tile(page, "Total").getByText("111", { exact: true })).toBeVisible({ timeout: 5000 });
      expect.soft(await hashWrites(page)).toBe(0);
    });
  });
  test("a drag from a Vega line chart axis label leaves its selection unchanged", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-01..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-01..2025-01-05");
    await chart.scrollIntoViewIfNeeded();
    const label = chart.locator("g.role-axis-label text").getByText("8", { exact: true });
    await expect(label).toBeVisible();
    const box = await label.boundingBox();
    const first = await dayX(page, 1), second = await dayX(page, 2);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 2 * (second - first), start.y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-01..2025-01-05");
    await expect.soft(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await hashWrites(page)).toBe(0);
  });
  test("Vega selection moving at the data edge preserves width", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-08..2025-01-09");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
    const eight = await dayX(page, 8), nine = await dayX(page, 9), ten = await dayX(page, 10), y = await dayY(page);
    await page.mouse.move((eight + nine) / 2, y);
    await page.mouse.down();
    await page.mouse.move(ten, y, { steps: 8 });
    await page.mouse.up();
    await expect.soft(tile(page, "Sales").getByText("19", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-01-09..2025-01-10");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
  test("ordinary Vega month selection reaches the intended days", async ({ page }) => {
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, "Calendar days");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Calendar total").getByText("190", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(19);
    const boxes = await Promise.all([4, 8].map(i => marks.nth(i).boundingBox()));
    const line = await chart.locator("g.mark-line path").first().boundingBox();
    const y = line.y + line.height / 2;
    const quarterDay = (boxes[1].x - boxes[0].x) / 16;
    await page.mouse.move(boxes[0].x + boxes[0].width / 2 + quarterDay, y);
    await page.mouse.down();
    await page.mouse.move(boxes[1].x + boxes[1].width / 2 + quarterDay, y, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Calendar total").getByText("35", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega date selection moves across a month in whole days", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-02-24..2025-02-28");
    const chart = tile(page, "Calendar days");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Calendar total").getByText("35", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(19);
    const boxes = await Promise.all([6, 13].map(i => marks.nth(i).boundingBox()));
    const line = await chart.locator("g.mark-line path").first().boundingBox();
    const y = line.y + line.height / 2;
    await page.mouse.move(boxes[0].x + boxes[0].width / 2, y);
    await page.mouse.down();
    await page.mouse.move(boxes[1].x + boxes[1].width / 2, y, { steps: 8 });
    await page.mouse.up();
    await expect.soft(tile(page, "Calendar total").getByText("70", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-03-03..2025-03-07");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
  for (const title of ["Authored interval", "Authored scale"]) {
  test(`${title} moves its linked authored interval`, async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, title), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 });
    await page.mouse.up();
    await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#x=2..3&y=2..3");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    await expect.soft.poll(() => marks.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity)), { timeout: 5000 }).toEqual(["0.3", "1", "1", "0.3"]);
  });
  test(`${title} accepts an ordinary rectangle`, async ({ page }) => {
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, title);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Total").getByText("1,111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    const dx = (c.x - b.x) * 0.1, dy = (b.y - c.y) * 0.1;
    await page.mouse.move(a.x - dx, a.y + dy);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y - dy, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  }
  test("authored Vega scale zoom leaves the selection unchanged", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, "Authored scale"), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const mark = marks.nth(1);
    const before = await mark.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await mark.boundingBox()).x, { timeout: 5000 }).not.toBe(before.x);
    await page.getByRole("heading", { name: "Editable Vega" }).click();
    await expect.soft(total.getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
    const params = new URLSearchParams((await pageHash(page)).slice(1));
    expect.soft(params.get("x")).toBe("1..2");
    expect.soft(params.get("y")).toBe("1..2");
  });
  test("ordinary Vega rectangle selects the intended points", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, "Points");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Total").getByText("1,111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    const dx = (c.x - b.x) * 0.1, dy = (b.y - c.y) * 0.1;
    await page.mouse.move(a.x - dx, a.y + dy);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y - dy, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("ordinary Vega date selection reaches the intended days", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href);
    await expect(tile(page, "Daily sales").getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("55", { exact: true })).toBeVisible();
    const from = await dayX(page, 3), to = await dayX(page, 5), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
});

test("a vega tile draws over its rows offline, and a click on a bar filters the dashboard", async ({ page }) => {
  const dir = path.join(root, "examples/vega-lite");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "vega-"));
  try {
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    const file = path.join(out, "vega.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    fs.rmSync(path.join(dir, "revenue.parquet")); // the page must not need the source

    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href);

    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$8,630.00")).toBeVisible();
    const bars = page.getByRole("group", { name: "Revenue by channel", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(3); // App, Store, Web, in SQL order
    await expect(page.getByRole("group", { name: "Revenue by month and channel", exact: true }).locator("svg g[class*='mark-'] path").first()).toBeVisible();

    const web = await bars.nth(2).boundingBox(); // the third bar is Web
    await page.mouse.click(web.x + web.width / 2, web.y + web.height / 2);
    await expect(kpi.getByText("$4,050.00")).toBeVisible(); // Web alone: 1200 + 1350 + 1500
    await expect(page).toHaveURL(/#channel=Web$/);
    await expect(bars).toHaveCount(1); // the tile follows its own filter, like a chart tile

    expect(requests).toEqual([]); // nothing left to fetch: the three UMD files are inlined
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(path.join(dir, "revenue.parquet"), { force: true });
  }
});

// Spec 0013 acceptance 6: examples/selection/vega.yaml over the twelve orders (Feb 790.00, Jan–Feb 1,490.00, Online 1,020.00).
test("a vega tile's selection sets the filters and follows them, and an author `pick` is the one selection", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-select-"));
  try {
    for (const file of ["make.sql", "vega.yaml"]) fs.copyFileSync(path.join(root, "examples/selection", file), path.join(dir, file));
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    const file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "vega.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href);
    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();

    // Drag February: from the February tick (1 Feb) to the March tick (1 Mar), half a day inside each end.
    const daily = page.getByRole("group", { name: "Daily revenue", exact: true });
    const chart = daily.getByLabel("Vega visualization", { exact: true }).locator("svg"); // the Vega view only: the Clear button has a decorative svg too
    await expect(chart).toHaveCount(1);
    const dragFebruary = async (release = "inside") => {
      const tick = async name => { const box = await daily.locator("g.role-axis-label text", { hasText: name }).first().boundingBox(); return box.x + box.width / 2; };
      const [feb, mar] = [await tick("February"), await tick("March")];
      const half = (mar - feb) / 56;
      const from = await page.getByLabel("From", { exact: true }).inputValue();
      const plot = await daily.locator("g.mark-line path").first().boundingBox();
      const y = plot.y + plot.height / 2;
      await page.mouse.move(feb + half, y);
      await page.mouse.down();
      await page.mouse.move((feb + mar) / 2, y, { steps: 5 });
      await page.mouse.move(mar - half, y, { steps: 5 });
      if (release === "outside") await page.mouse.move(mar - half, plot.y + plot.height + 150, { steps: 3 });
      await expect(page.getByLabel("From", { exact: true })).toHaveValue(from); // the filter is applied on release, not while dragging
      await page.mouse.up();
    };
    await dragFebruary();
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    await expect(kpi.getByText("$790.00")).toBeVisible();
    await expect(page).toHaveURL(/#date=2025-02-01\.\.2025-02-28$/);
    const rect = daily.locator("g.mark-rect.role-brush path, g.mark-rect path").first();

    // Typing January 1 – February 28 moves the brush (wider now) and keeps the same view.
    const before = await rect.boundingBox();
    await page.getByLabel("From", { exact: true }).fill("2025-01-01");
    await page.getByLabel("From", { exact: true }).press("Enter");
    await expect(kpi.getByText("$1,490.00")).toBeVisible();
    await expect.poll(async () => (await rect.boundingBox()).width).toBeGreaterThan(before.width * 1.5);
    await expect(chart).toHaveCount(1); // the same view: no second embed
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");

    // Another filter changes the rows (Online only): the live view is updated in place, and the next drag is still a gesture.
    await chart.evaluate(node => { node.dataset.live = "yes"; });
    await page.evaluate(() => { location.hash = "channel=Online"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(chart.and(page.locator("svg[data-live=yes]"))).toHaveCount(1); // the node that was there, not a second embed
    await dragFebruary("outside"); // released below the chart: the completed drag is applied all the same
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    await expect(kpi.getByText("$340.00")).toBeVisible(); // Online in February: 120 + 220
    await expect(page).toHaveURL(/channel=Online/);
    await expect(page).toHaveURL(/date=2025-02-01\.\.2025-02-28/);
    await expect(chart.and(page.locator("svg[data-live=yes]"))).toHaveCount(1);

    // The author's `pick` is the only selection parameter; a click on Online sets channel.
    await page.getByRole("button", { name: /Reset/ }).click();
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    const bars = page.getByRole("group", { name: "Revenue by channel", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(2); // Online, Retail
    await bars.nth(0).scrollIntoViewIfNeeded();
    const online = await bars.nth(0).boundingBox();
    await page.mouse.click(online.x + online.width / 2, online.y + online.height / 2);
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(page).toHaveURL(/#channel=Online$/);
    await expect(bars).toHaveCount(2); // the tile is not filtered by its own selection

    // A set restored from the address shades every selected mark (one tuple per value), a single value only its own.
    const opacities = () => bars.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
    await page.evaluate(() => { location.hash = "channel=Online&channel=Retail"; });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);
    await page.evaluate(() => { location.hash = "channel=Online"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "0.35"]);
    await page.getByRole("button", { name: /Reset/ }).click();
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);

    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0013 §5 over a CLI-built page: the three selection tiles of one dashboard share the filters. Sixteen states, revenue
// 10 x alphabetical position, so Baden-Württemberg + Bayern + Berlin = 10 + 20 + 30 = 60 and Bayern + Berlin = 50.
const selectionPage = async (page, tiles) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-cat-"));
  fs.copyFileSync(path.join(root, "examples/selection/make.sql"), path.join(dir, "make.sql"));
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Vega sets
name: vega-sets
sources:
  orders: {read: "read_parquet('orders.parquet')"}
  states: {read: "read_parquet('states.parquet')"}
dims:
  channel: {col: channel}
  state: {col: state}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM orders WHERE {{filters:orders}}"
  - type: kpi
    title: State revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM states WHERE {{filters:states}}"
${tiles}`);
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", path.join(dir, "out.html")]), { cwd: dir, stdio: "pipe" });
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(path.join(dir, "out.html")).href);
  return { dir, errors };
};

test("a categorical vega axis brushes a set, from a generated or the author's interval, and follows a restored one", async ({ page }) => {
  const tile = (title, params) => `  - type: vega
    title: ${title}
    select: {x: state}
    sql: "SELECT state, SUM(revenue) AS revenue FROM states WHERE {{filters:states}} GROUP BY 1 ORDER BY 1"
    spec:
${params}      mark: bar
      encoding:
        x: {field: state, type: nominal}
        y: {field: revenue, type: quantitative}
`;
  const { dir, errors } = await selectionPage(page, tile("Generated", "") + tile("Authored", "      params:\n        - {name: span, select: {type: interval, encodings: [x]}}\n"));
  try {
    const state = page.getByRole("group", { name: "State revenue", exact: true });
    await expect(state.getByText("$1,360.00")).toBeVisible();
    const generated = page.getByRole("group", { name: "Generated", exact: true });
    const authored = page.getByRole("group", { name: "Authored", exact: true });
    const bars = generated.locator("g.role-mark.marks path");
    await expect(bars).toHaveCount(16);
    const [first, third] = [await bars.nth(0).boundingBox(), await bars.nth(2).boundingBox()];
    const y = first.y + first.height - 1; // inside the plot, on the baseline
    await page.mouse.move(first.x + first.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(third.x, y, { steps: 5 });
    await page.mouse.move(third.x + third.width / 2, y, { steps: 5 });
    await page.mouse.up();
    await expect(state.getByText("$60.00")).toBeVisible(); // the first three states, one set
    await expect(page).toHaveURL(/state=Baden-W%C3%BCrttemberg&state=Bayern&state=Berlin$/);
    // The author's own interval is the one that shows it: from the left of the first bar to the right of the third.
    const brush = authored.locator("g.span_brush_bg path");
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBeGreaterThan(third.x + third.width - first.x - 8);
    expect(await authored.locator("g[class*='featherbi_x']").count()).toBe(0); // no second parameter next to it

    // Restoring two states moves the span; the brush spans exactly their bands.
    await page.evaluate(() => { location.hash = "state=Bayern&state=Berlin"; });
    await expect(state.getByText("$50.00")).toBeVisible();
    const second = await bars.nth(1).boundingBox();
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBeLessThan(third.x + third.width - second.x + 8);

    // A disjoint set restored from the address marks exactly its states: Bayern between them stays unselected.
    const opacities = tile => tile.locator("g.role-mark.marks path").evaluateAll(nodes => nodes.slice(0, 3).map(node => getComputedStyle(node).opacity));
    await page.evaluate(() => { location.hash = "state=Baden-W%C3%BCrttemberg&state=Berlin"; });
    await expect(state.getByText("$40.00")).toBeVisible();
    await expect.poll(() => opacities(generated)).toEqual(["1", "0.35", "1"]);
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBe(0);
    await expect.poll(() => opacities(authored)).toEqual(["1", "0.35", "1"]);
    await page.evaluate(() => { location.hash = "state=Bayern&state=Berlin"; });
    await expect(state.getByText("$50.00")).toBeVisible();
    await expect.poll(() => opacities(generated)).toEqual(["0.35", "1", "1"]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a layered vega spec's top-level author `pick` is the one selection and shades a restored set", async ({ page }) => {
  const { dir, errors } = await selectionPage(page, `  - type: vega
    title: Layered
    select: {color: channel}
    sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [channel]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: channel, type: nominal}
            y: {field: revenue, type: quantitative}
            color: {field: channel, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
        - mark: {type: rule, color: gray}
          encoding: {y: {field: revenue, type: quantitative, aggregate: mean}}
  - type: vega
    title: Pick states
    select: {color: state}
    sql: "SELECT state, SUM(revenue) AS revenue FROM states WHERE {{filters:states}} GROUP BY 1 ORDER BY 1"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [state, revenue]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: state, type: nominal}
            y: {field: revenue, type: quantitative}
            color: {field: state, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
  - type: vega
    title: Channel regions
    select: {color: channel}
    sql: "SELECT channel, region, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1, 2 ORDER BY 1, 2"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [channel, region]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: region, type: nominal}
            xOffset: {field: channel}
            y: {field: revenue, type: quantitative}
            color: {field: channel, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
`);
  try {
    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    const bars = page.getByRole("group", { name: "Layered", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(2);
    const opacities = () => bars.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
    const online = await bars.nth(0).boundingBox();
    await page.mouse.click(online.x + online.width / 2, online.y + online.height / 2);
    await expect(kpi.getByText("$1,020.00")).toBeVisible(); // the author's pick, not a generated one on the rule layer
    await expect.poll(opacities).toEqual(["1", "0.35"]);
    await page.evaluate(() => { location.hash = "channel=Online&channel=Retail"; });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);

    // A point projected on two fields: a click picks its own state; a restored set gets a complete tuple per state.
    const states = page.getByRole("group", { name: "Pick states", exact: true }).locator("g.mark-rect path");
    const stateOpacities = () => states.evaluateAll(nodes => nodes.slice(0, 3).map(node => getComputedStyle(node).opacity));
    const stateKpi = page.getByRole("group", { name: "State revenue", exact: true });
    const first = await states.nth(0).boundingBox();
    await page.mouse.click(first.x + first.width / 2, first.y + first.height - 1);
    await expect(stateKpi.getByText("$10.00")).toBeVisible();
    await expect.poll(stateOpacities).toEqual(["1", "0.35", "0.35"]);
    await page.evaluate(() => { location.hash = "state=Baden-W%C3%BCrttemberg&state=Berlin"; });
    await expect(stateKpi.getByText("$40.00")).toBeVisible();
    await expect.poll(stateOpacities).toEqual(["1", "0.35", "1"]);

    // Clicking a tuple then restoring the same channel must select every region in that channel.
    await page.getByRole("button", { name: /Reset/ }).click();
    const regions = page.getByRole("group", { name: "Channel regions", exact: true });
    const mark = (channel, region) => regions.locator(`g.mark-rect path[aria-label*="channel: ${channel}"][aria-label*="region: ${region}"]`);
    const onlineEU = mark("Online", "EU");
    const onlineUS = mark("Online", "US");
    const retailEU = mark("Retail", "EU");
    const retailUS = mark("Retail", "US");
    await expect(regions.locator("g.mark-rect path")).toHaveCount(4);
    await onlineEU.click();
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(page).toHaveURL(/#channel=Online$/);
    await page.evaluate(() => { location.hash = "channel=Online&state=Berlin"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible(); // Online EU 360 + US 660
    await expect(page).toHaveURL(/#channel=Online&state=Berlin$/);
    await expect(onlineEU).toHaveCSS("opacity", "1");
    await expect(retailEU).toHaveCSS("opacity", "0.35");
    await expect(retailUS).toHaveCSS("opacity", "0.35");
    await expect(onlineUS).toHaveCSS("opacity", "1");
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("editable vega range: the endpoint form applies an inclusive date interval", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-edit-"));
  try {
    for (const file of ["make.sql", "vega.yaml"]) fs.copyFileSync(path.join(root, "examples/selection", file), path.join(dir, file));
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    const file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "vega.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(file).href + "#date=2025-02-01..2025-02-28");
    const check = expect.configure({ timeout: 5000 });
    const daily = page.getByRole("group", { name: "Daily revenue", exact: true });
    await expect(daily.getByLabel("Vega visualization", { exact: true }).locator("svg")).toBeVisible();
    await expect(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$790.00", { exact: true })).toBeVisible();
    await check(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await check(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    const edit = daily.getByRole("button", { name: "Edit selection", exact: true });
    await check(edit).toBeVisible();
    await edit.click();
    const form = daily.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("date minimum", { exact: true }).fill("2025-02-01");
    await form.getByLabel("date maximum", { exact: true }).fill("2025-03-15");
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await check(page.getByRole("group", { name: "Revenue", exact: true }).getByText("$1,170.00", { exact: true })).toBeVisible(); // February 340 + 450, March 15 380
    await check(page).toHaveURL(/#date=2025-02-01\.\.2025-03-15$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0022 §2, §5 (#422): an author's scale binding with Vega's default translation. A drag that starts on the selection
// edits it and does not also pan the view.
test("a drag on the selection edits it and does not pan an authored scale binding", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-pan-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Authored pan
name: authored-pan
sources:
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Authored pan
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
        - {name: viewport, select: {type: interval, encodings: [x]}, bind: scales}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
`);
    const file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = page.getByRole("group", { name: "Authored pan", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("11", { exact: true })).toBeVisible(); // the engine starts first
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    await expect.poll(() => marks.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity)), { timeout: 5000 }).toEqual(["1", "1", "0.3", "0.3"]);
    const centre = async i => { const b = await marks.nth(i).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const [a, b, c] = await Promise.all([0, 1, 2].map(centre));
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 });
    await page.mouse.up();
    await expect(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect((await pageHash(page))).toBe("#x=2..3&y=2..3");
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    // The points stand where they stood: the view did not move with the drag.
    expect(await Promise.all([0, 1, 2].map(centre))).toEqual([a, b, c]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
