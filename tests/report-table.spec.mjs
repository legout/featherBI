// Regression journeys for issue 415, on built file:// dashboards.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
async function dashboard(page, yaml, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-review-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", "page.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    await use(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const sales = `title: Tables
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue], page_size: 10}
`;
const table = page => page.getByRole("group", { name: /^Sales( ·|$)/ });

test("sort activation preserves keyboard focus", async ({ page }) => dashboard(page, sales, async () => {
  const header = table(page).getByRole("columnheader", { name: /region/i });
  const button = header.getByRole("button", { name: "region", exact: true });
  await expect(table(page).locator("tbody tr")).toHaveCount(10);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(button).toBeFocused();
  const focusStyle = await button.evaluate(el => {
    const style = getComputedStyle(el);
    return style.outlineStyle !== "none" || style.boxShadow !== "none";
  });
  expect(focusStyle).toBe(true);
}));

test("independent table can page after an unrelated parameter change", async ({ page }) => dashboard(page, `title: Parameters
sources:
  sales: {read: "read_parquet('sales.parquet')"}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
tiles:
  - {type: kpi, title: Grown, sql: "SELECT {{param:growth}} AS value"}
  - {type: table, title: Large, sql: "SELECT id FROM range(1500) t(id)", page_size: 50}
`, async () => {
  const large = page.getByRole("group", { name: /^Large( ·|$)/ });
  const rows = large.locator("tbody tr");
  await expect(rows.first()).toHaveText("0");
  await page.getByRole("spinbutton", { name: "Growth" }).fill("20");
  await page.getByRole("spinbutton", { name: "Growth" }).press("Tab");
  await expect(page.getByRole("group", { name: "Grown" })).toContainText("20");
  await large.getByRole("button", { name: /next/i }).click();
  await expect(rows.first()).toHaveText("50", { timeout: 10000 });
  await expect(large.locator("table")).not.toHaveAttribute("aria-busy", "true");
}));

test("navigation while a filter shrinks the count never paints an invalid page", async ({ page }) => dashboard(page, sales.replace("tiles:\n", "dims:\n  region: {col: region}\ntiles:\n"), async () => {
  const rows = table(page).locator("tbody tr");
  await expect(rows).toHaveCount(10);
  await page.evaluate(async () => {
    const { engine } = JSON.parse(document.getElementById("dashboard").textContent);
    const { AsyncPreparedStatement } = await import(engine.module.url);
    const original = AsyncPreparedStatement.prototype.query;
    window.filterGate = { entered: 0, release: [] };
    AsyncPreparedStatement.prototype.query = async function (...args) {
      const result = await original.apply(this, args);
      if (window.filterGate.entered < 2 && result.numRows === 6 && result.schema.fields.some(field => field.name === "region")) {
        const index = window.filterGate.entered++;
        await new Promise(resolve => { window.filterGate.release[index] = resolve; });
      }
      return result;
    };
  });
  await setFilter(page, "region", "EU");
  await page.waitForFunction(() => window.filterGate.entered === 1);
  const next = table(page).getByRole("button", { name: /next/i });
  const navigated = await next.isEnabled();
  console.log(`Next during recount enabled: ${navigated}`);
  await table(page).evaluate(group => {
    window.invalidPages = [];
    new MutationObserver(() => {
      const range = group.querySelector('[aria-live="polite"]')?.textContent ?? "";
      if (!group.querySelector("tbody tr") || /11\s*[–-]\s*6\s+of\s+6/.test(range)) window.invalidPages.push(range);
    }).observe(group, { childList: true, subtree: true, characterData: true });
  });
  if (navigated) await next.click();
  await page.evaluate(() => window.filterGate.release[0]());
  if (navigated) {
    await page.waitForFunction(() => window.filterGate.entered === 2 || [...document.querySelectorAll('table')].some(table => table.querySelectorAll('tbody tr').length === 6 && table.getAttribute('aria-busy') !== 'true'));
    if (await page.evaluate(() => window.filterGate.entered === 2)) {
      const enabled = await next.isEnabled();
      console.log(`Corrective result held; Next enabled: ${enabled}`);
      if (enabled) await next.click();
      await page.evaluate(() => window.filterGate.release[1]());
    }
  }
  await expect(rows).toHaveCount(6, { timeout: 10000 });
  await expect(table(page)).toContainText(/1\s*[–-]\s*6\s+of\s+6/);
  await expect(table(page)).toContainText(/page\s+1\s*\/\s*1/i);
  await expect(next).toBeDisabled();
  await expect(table(page).locator("table")).not.toHaveAttribute("aria-busy", "true");
  expect(await page.evaluate(() => window.invalidPages)).toEqual([]);
}));

test("using an available pager before opening data does not throw", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await dashboard(page, `title: Empty
sources:
  sales:
    open: {sample: sales.parquet, start: empty}
    read: "read_parquet({{file}})"
tiles:
  - {type: table, title: Sales, source: sales, columns: [region, revenue], page_size: 10}
`, async () => {
    await expect(table(page)).toContainText("Open data to see this tile");
    const size = table(page).getByRole("combobox", { name: /rows per page/i });
    if (await size.isVisible() && await size.isEnabled()) await size.selectOption("25");
    await expect.poll(() => errors).toEqual([]);
  });
});

test("report print retains headings and current page rows without pager", async ({ page }) => dashboard(page, `title: Print
design: report
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Numbers, sql: "SELECT id FROM range(50) t(id)", page_size: 50}
`, async () => {
  const numbers = page.getByRole("group", { name: /^Numbers( ·|$)/ });
  await expect(numbers.locator("tbody tr")).toHaveCount(50);
  await page.emulateMedia({ media: "print" });
  await expect(numbers.getByRole("columnheader", { name: "id" }).getByText("id")).toBeVisible();
  await expect(numbers.getByText(/rows per page/i)).toBeHidden();
  const clipped = await numbers.locator("tbody tr").last().evaluate(node => {
    const row = node.getBoundingClientRect();
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
      if (["hidden", "clip", "auto", "scroll"].includes(style.overflowY) && row.bottom > box.bottom + 1) return true;
    }
    return false;
  });
  expect(clipped).toBe(false);
}));

// #442. A4 at 96 px per inch is 794 px wide, 718 px between the default margins. The four columns' sums are worked out
// here: i = 1, 2, 3 gives 6, and each further column adds 3 × 10.
test("report print shows every column, value and footer on A4 with summaries, a pinned and a widened column, and no Query pane in German", async ({ page }) => dashboard(page, `title: Druck
design: report
locale: de-DE
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - type: table
    title: Mengen
    sql: "SELECT i AS firstqty, i + 10 AS middleqty, i + 20 AS subtotal, i + 30 AS finalqty FROM range(1, 4) t(i)"
    summaries: charts
    fields: {firstqty: {freeze: left}}
    footer: {firstqty: sum, middleqty: sum, subtotal: sum, finalqty: sum}
`, async () => {
  await page.setViewportSize({ width: 718, height: 1043 });
  const tile = page.getByRole("group", { name: /^Mengen( ·|$)/ });
  await expect(tile.locator("tbody tr")).toHaveCount(3);
  // On the screen the bars need room: the table scrolls inside its tile.
  await expect(tile.getByRole("columnheader", { name: /^middleqty/ }).getByRole("button", { name: /Zeilen$/ }).first()).toBeVisible();
  await tile.getByRole("button", { name: "Optionen für subtotal", exact: true }).click();
  await tile.getByRole("menuitem", { name: "Breiter", exact: true }).click();
  await tile.getByRole("menuitem", { name: "Breiter", exact: true }).click();
  await page.keyboard.press("Escape");
  expect(await tile.getByRole("table").evaluate(node => node.scrollWidth > node.parentElement.clientWidth)).toBe(true);
  const printed = async () => {
    await expect(tile.getByRole("columnheader")).toHaveText([/^firstqty/, /^middleqty/, /^subtotal/, /^finalqty/]);
    await expect(tile.locator("tbody td")).toHaveText(["1", "11", "21", "31", "2", "12", "22", "32", "3", "13", "23", "33"]);
    await expect(tile.locator("tfoot td")).toHaveText(["Summe6", "Summe36", "Summe66", "Summe96"]);
    // Every header, value and sum lies whole on the paper's width, and none is cut by a box around it.
    expect(await tile.getByRole("table").evaluate(node => [...node.querySelectorAll("th[data-column] > button, tbody td, tfoot td")].filter(cell => {
      const box = cell.getBoundingClientRect();
      if (box.width <= 0 || box.left < 0 || box.right > document.documentElement.clientWidth) return true;
      for (let parent = cell.parentElement; parent; parent = parent.parentElement) {
        const [style, frame] = [getComputedStyle(parent), parent.getBoundingClientRect()];
        if (style.overflowX !== "visible" && (box.right > frame.right + 1 || box.left < frame.left - 1)) return true;
      }
      return false;
    }).map(cell => cell.textContent))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  };
  await page.emulateMedia({ media: "print" });
  await printed();
  // Without the summaries the same holds; and the Query pane that covers the dashboard on the screen is not on the paper.
  await page.emulateMedia({ media: "screen" });
  await tile.getByRole("button", { name: "Spaltenübersichten", exact: true }).click();
  await expect(tile.getByRole("columnheader", { name: /^middleqty/ }).getByRole("group")).toHaveCount(0);
  await page.getByRole("button", { name: "Abfrage", exact: true }).click();
  const pane = page.locator("section").filter({ has: page.getByRole("heading", { name: "Abfrage", exact: true }) });
  await expect(pane).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(pane).toBeHidden();
  await printed();
}));

for (const { design, size, lastPage } of [
  { design: "classic-bi", size: 10, lastPage: 100000 },
  { design: "market-desk", size: 1, lastPage: 1000000 },
]) {
  test(`long page indicator reflows at doubled text: ${design}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }));
    await dashboard(page, `title: Tables
design: ${design}
locale: de-DE
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Large, sql: "SELECT id FROM range(1000000) t(id)", page_size: ${size}}
`, async () => {
      const large = page.getByRole("group", { name: /^Large( ·|$)/ });
      const rows = large.locator("tbody tr");
      await expect(rows).toHaveCount(size);
      const jump = large.getByRole("spinbutton", { name: "Seitenzahl" });
      await jump.fill(String(lastPage));
      await jump.press("Enter");
      const cell = rows.last().getByRole("cell").first();
      await expect(cell).toHaveText(/^999[.\s]?999$/);
      const indicator = large.getByText(new RegExp(`^Seite\\s+${lastPage}\\s*/\\s*${lastPage}$`));
      await expect(indicator).toBeVisible();
      const next = large.getByRole("button", { name: "Nächste Seite" });
      const previous = large.getByRole("button", { name: "Vorherige Seite" });
      await expect(next).toBeDisabled();
      await indicator.scrollIntoViewIfNeeded();
      const indicatorVisible = await indicator.evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].every(rect => {
          if (!rect.width || !rect.height || rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight) return false;
          for (let parent = node.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
            if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX) && (rect.left < box.left || rect.right > box.right)) return false;
            if (["hidden", "clip", "auto", "scroll"].includes(style.overflowY) && (rect.top < box.top || rect.bottom > box.bottom)) return false;
          }
          return true;
        });
      });
      await cell.scrollIntoViewIfNeeded();
      const bodyVisible = await cell.evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect(), view = node.closest(".fb-table-view").getBoundingClientRect();
        const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
        return rect.width > 0 && rect.height > 0 && rect.left >= Math.max(0, view.left) && rect.right <= Math.min(innerWidth, view.right) && rect.top >= Math.max(0, view.top) && rect.bottom <= Math.min(innerHeight, view.bottom) && node.contains(hit);
      });
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      await previous.click();
      await expect(jump).toHaveValue(String(lastPage - 1));
      expect.soft(indicatorVisible, "the whole page indicator must be visible").toBe(true);
      expect.soft(bodyVisible, "a whole body value must be visible and unobscured").toBe(true);
      expect.soft(width, "document must not scroll horizontally").toBeLessThanOrEqual(320);
    });
  });
}

test("wrapped pager at doubled text leaves a body value reachable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }));
  await dashboard(page, sales.replace("title: Tables", "title: Tables\ndesign: market-desk\nlocale: de-DE"), async () => {
    const cell = table(page).locator("tbody tr").last().getByRole("cell").first();
    await expect(cell).toHaveText("05.03.2025");
    await cell.scrollIntoViewIfNeeded();
    const reachable = await cell.evaluate(node => {
      const r = node.getBoundingClientRect();
      for (let y = Math.max(0, Math.ceil(r.top)); y < Math.min(innerHeight, r.bottom); y += 2)
        for (let x = Math.max(0, Math.ceil(r.left)); x < Math.min(innerWidth, r.right); x += 2) {
          const hit = document.elementFromPoint(x, y);
          if (hit && (node === hit || node.contains(hit))) return true;
        }
      return false;
    });
    expect(reachable).toBe(true);
  });
  await dashboard(page, `title: Tables
design: market-desk
locale: de-DE
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Large, sql: "SELECT id FROM range(1500) t(id)", page_size: 10}
`, async () => {
    const large = page.getByRole("group", { name: /^Large( ·|$)/ });
    await expect(large.locator("tbody tr")).toHaveCount(10);
    const jump = large.getByRole("spinbutton", { name: "Seitenzahl" });
    await jump.fill("150");
    await jump.press("Enter");
    const cell = large.locator("tbody tr").last().getByRole("cell").first();
    await expect(cell).toHaveText(/1[.\s]?499/);
    await cell.scrollIntoViewIfNeeded();
    const line = await cell.evaluate(node => {
      const text = document.createRange();
      text.selectNodeContents(node.querySelector("div"));
      const r = text.getBoundingClientRect();
      const view = node.closest(".fb-table-view").getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return { readable: r.height > 0 && r.top >= Math.max(0, view.top) && r.bottom <= Math.min(innerHeight, view.bottom) && r.left >= Math.max(0, view.left) && r.right <= Math.min(innerWidth, view.right) && node.contains(hit), height: r.height, viewportHeight: view.height };
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(line.readable, `a whole body text line must be visible and unobscured: ${JSON.stringify(line)}`).toBe(true);
  });
});
