// Spec 0017 §3 and §4, the `explorer` design: acceptance 5 (main table), 6 (Query open on load), 7 (responsive),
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
const TITLES = ["Revenue", "Sales rows", "Revenue by region", "Note"]; // config order
const EXPLORER = `title: Hand explorer
name: hand-explorer
design: explorer
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
  channel: {col: channel}
date: {col: order_date, default: all}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: table
    title: Sales rows
    source: sales
    columns: [order_date, region, channel, revenue]
  - type: echarts
    preset: bar
    title: Revenue by region
    click: region
    exclude: [region]
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: text
    title: Note
    markdown: "Twelve **rows** of sales."
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "explorer-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.writeFileSync(path.join(tmp, "explorer.yaml"), EXPLORER);
  fs.writeFileSync(path.join(tmp, "tab.yaml"), `query: tab\n${EXPLORER}`);
  fs.writeFileSync(path.join(tmp, "off.yaml"), `query: false\n${EXPLORER}`);
  fs.writeFileSync(path.join(tmp, "long.yaml"), `title: Long\nname: long\ndesign: explorer\nsources:\n  big: {read: "range(300) t(id)"}\ntiles:\n  - {type: table, title: Long rows, source: big, columns: [id]}\n`);
  fs.writeFileSync(path.join(tmp, "corporate.yaml"), `theme: corporate\n${EXPLORER}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(config, ...args) {
  const out = path.join(tmp, `${config}${args.join("").replace(/[^a-z]/gi, "")}.html`);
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
const queryPane = page => page.getByRole("region", { name: "Query" });
const editor = page => page.getByRole("textbox", { name: "SQL statement" });
const launcher = page => page.getByRole("button", { name: "Query", exact: true });
const noOverflow = (page, width) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

test.describe("desktop 1440×900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("explorer: the table is the main surface, KPIs above, other tiles below, filters open on the left, Query open beside it", async ({ page }) => {
    const errors = watch(page);
    await page.goto(built("explorer.yaml"));
    await settled(page);
    // Acceptance 6: the Query pane is open after load beside the table, without taking the focus.
    await expect(editor(page)).toBeVisible();
    await expect(page.evaluate(() => document.activeElement === document.body)).resolves.toBe(true);
    const [table, kpi, chart, note, pane] = await Promise.all([tile(page, "Sales rows"), tile(page, "Revenue"), tile(page, "Revenue by region"), tile(page, "Note"), queryPane(page)].map(l => l.boundingBox()));
    expect(pane.x).toBeGreaterThanOrEqual(table.x + table.width);
    // Acceptance 5: full width of the content column, top in the first viewport, at least 28rem, rows scroll inside.
    const grid = await tile(page, "Sales rows").locator("xpath=..").boundingBox();
    expect(Math.abs(table.width - grid.width)).toBeLessThanOrEqual(1);
    expect(table.y).toBeLessThan(900);
    expect(table.height).toBeGreaterThanOrEqual(28 * 16);
    await expect(tile(page, "Sales rows").locator("table tbody tr").first()).toBeVisible();
    expect(await tile(page, "Sales rows").locator("table").evaluate(node => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) if (getComputedStyle(parent).overflowY === "auto") return true;
      return false;
    })).toBe(true);
    expect(kpi.y + kpi.height).toBeLessThanOrEqual(table.y);
    expect(chart.y).toBeGreaterThanOrEqual(table.y + table.height);
    expect(note.y).toBeGreaterThanOrEqual(table.y + table.height);
    // The filter panel is open on the left; the active-filter chips stand above the main table.
    const region = await filterButton(page, "region").boundingBox();
    expect(region.x + region.width).toBeLessThanOrEqual(table.x);
    await setFilter(page, "region", "EU");
    await revenueIs(page, "$850.00");
    const chip = await page.getByLabel("Active filters").getByText("region: EU").boundingBox();
    expect(chip.y + chip.height).toBeLessThanOrEqual(table.y + 1);
    expect(chip.x).toBeGreaterThanOrEqual(table.x - 1);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await revenueIs(page, "$2,260.50");
    // Closing Query gives the table the width and returns the focus to the launcher.
    await queryPane(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(queryPane(page)).toBeHidden();
    await expect(launcher(page)).toBeFocused();
    expect((await tile(page, "Sales rows").boundingBox()).width).toBeGreaterThan(table.width);
    expect(errors).toEqual([]);
  });

  test("explorer: denser table rows than classic-bi", async ({ page }) => {
    await page.goto(built("explorer.yaml"));
    await settled(page);
    const row = () => tile(page, "Sales rows").locator("table tbody tr").first().evaluate(n => n.getBoundingClientRect().height);
    const explorer = await row();
    fs.writeFileSync(path.join(tmp, "classic.yaml"), EXPLORER.replace("design: explorer", "design: classic-bi"));
    await page.goto(built("classic.yaml"));
    await settled(page);
    expect(explorer).toBeLessThan(await row());
  });

  test("explorer: `query: tab` shows the dashboard first, `query: false` has no launcher", async ({ page }) => {
    await page.goto(built("tab.yaml"));
    await settled(page);
    await expect(editor(page)).toBeHidden();
    await expect(tile(page, "Sales rows")).toBeVisible();
    await launcher(page).click();
    await expect(editor(page)).toBeVisible();
    await page.goto(built("off.yaml"));
    await settled(page);
    await expect(launcher(page)).toHaveCount(0);
  });

  test("explorer: --shell wins and gets the design name; a theme keeps the layout", async ({ page }) => {
    await page.goto(built("explorer.yaml", "--shell", `${root}tests/fixtures/plain-shell.js`));
    await expect(page.getByText("Design: explorer", { exact: true })).toBeVisible();
    // Opening Query on load is the default shell's: another shell's Query (here a modal dialog) stays closed and the focus
    // stays on the page. The launcher shows once the panel is ready; the default shell opens it right after that.
    await expect(page.getByRole("button", { name: "Query", exact: true })).toBeVisible();
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => ({ open: document.querySelector("dialog").open, focus: document.activeElement.tagName }))).toEqual({ open: false, focus: "BODY" });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(built("corporate.yaml"));
    await settled(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim())).toBe("#1d4f91");
    const [kpi, table, chart] = await Promise.all([tile(page, "Revenue"), tile(page, "Sales rows"), tile(page, "Revenue by region")].map(l => l.boundingBox()));
    expect(kpi.y + kpi.height).toBeLessThanOrEqual(table.y);
    expect(chart.y).toBeGreaterThanOrEqual(table.y + table.height);
  });
});

test("explorer: 390 px, then 320 px, then doubled text keep the order, the filters and Query, without horizontal scroll", async ({ page }) => {
  const errors = watch(page);
  const controls = [filterButton(page, "region"), filterButton(page, "channel"), page.getByLabel("From"), page.getByLabel("To"), page.getByRole("button", { name: "Reset", exact: true })];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(built("explorer.yaml"));
  await settled(page);
  await expect(editor(page)).toBeHidden(); // open on load from `lg` only
  await noOverflow(page, 390);
  let bottom = 0;
  for (const title of TITLES) {
    const at = await tile(page, title).boundingBox();
    expect(at.y, `${title} is below the tile before it`).toBeGreaterThanOrEqual(bottom);
    bottom = at.y + at.height;
  }
  await launcher(page).click();
  await expect(editor(page)).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(tile(page, "Sales rows")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await noOverflow(page, 320);
  const disclosure = page.getByRole("button", { name: /^Filters/ });
  await disclosure.click();
  for (const control of controls) await expect(control).toBeVisible();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await noOverflow(page, 320);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await expect(disclosure).toBeHidden();
  for (const control of controls) await expect(control).toBeVisible();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await noOverflow(page, 1280);
  expect(errors).toEqual([]);
});

// Issue #394: the keyboard focus of a populated, scrollable table viewport is painted at the table's edge, over the rows.
// Pixels, not computed style: an outline on the inner viewport is hidden behind its rows.
for (const [name, size, rootFont, reducedMotion] of [["desktop", { width: 1440, height: 900 }, "", "no-preference"], ["320 px, doubled text, reduced motion", { width: 320, height: 700 }, "32px", "reduce"]]) {
  test(`explorer: Tab from Download to the table paints a focus ring on a populated table viewport, not on a mouse click (${name})`, { tag: "@firefox" }, async ({ page }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion });
    await page.goto(built("long.yaml"));
    const long = tile(page, "Long rows");
    await expect(long.locator("table tbody tr").first()).toBeVisible();
    if (rootFont) await page.evaluate(f => { document.documentElement.style.fontSize = f; }, rootFont);
    await long.locator("table").evaluate(node => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (["auto", "scroll"].includes(getComputedStyle(parent).overflowY)) {
          parent.setAttribute("data-test-table-viewport", "");
          break;
        }
      }
    });
    const viewport = long.locator("[data-test-table-viewport]");
    const grid = viewport;
    await grid.scrollIntoViewIfNeeded();
    // Pixels of the grid's four edge bands (3 px) that differ between two screenshots, read back through a canvas.
    const edgeDiff = async (a, b) => page.evaluate(async ([x, y]) => {
      const draw = async data => { const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode(); const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d"); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
      const [p, q] = [await draw(x), await draw(y)];
      const sides = [0, 0, 0, 0];
      for (let j = 0; j < p.height; j++) for (let i = 0; i < p.width; i++) {
        const k = (j * p.width + i) * 4;
        if (p.data[k] === q.data[k] && p.data[k + 1] === q.data[k + 1] && p.data[k + 2] === q.data[k + 2]) continue;
        if (j < 3) sides[0]++; if (j >= p.height - 3) sides[1]++; if (i < 3) sides[2]++; if (i >= p.width - 3) sides[3]++;
      }
      return sides.map((n, s) => n / (s < 2 ? p.width : p.height));
    }, [a, b]);
    const shot = async () => (await grid.screenshot({ animations: "disabled" })).toString("base64");
    const download = long.getByRole("combobox", { name: "Download Long rows" });
    await download.focus();
    await page.mouse.move(0, 0);
    const blurred = await shot();
    // The table's own controls (search, + Filter: spec 0021 §2) lie between Download and the viewport: a few real Tab presses.
    for (let presses = 0; presses < 6 && !(await viewport.evaluate(n => n === document.activeElement)); presses++) await page.keyboard.press("Tab");
    await expect(viewport).toBeFocused();
    // Every side of the table shows the ring (about 1 changed pixel per edge pixel, 3 px band of a 2 px ring).
    for (const covered of await edgeDiff(blurred, await shot())) expect(covered).toBeGreaterThan(0.9);
    // Keyboard scrolling still works and the ring stays on the table, not the rows that scroll beneath it.
    await page.keyboard.press("PageDown");
    await expect.poll(() => viewport.evaluate(n => n.scrollTop)).toBeGreaterThan(0);
    // The browser animates the key's scroll over several frames, and goes on with it after a script sets the position:
    // the scroll has ended when the position is the same over ten frames in a row.
    await viewport.evaluate(n => new Promise(done => {
      let [last, still] = [n.scrollTop, 0];
      const frame = () => {
        still = n.scrollTop === last ? still + 1 : 0;
        last = n.scrollTop;
        if (still >= 10) done();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }));
    const scrolledFocused = await shot();
    await viewport.evaluate(n => n.blur());
    for (const covered of await edgeDiff(await shot(), scrolledFocused)) expect(covered).toBeGreaterThan(0.9);
    // A mouse click on the viewport focuses it without the ring.
    await viewport.evaluate(n => { n.scrollTop = 0; });
    await download.focus();
    await page.mouse.move(0, 0);
    const before = await shot();
    // A real click at a point of the first cell that is in view, below the header and above the footer: locator.click()
    // would first scroll a cell that is cut off at the viewport's edge into view, and that scroll is not the page's.
    const point = await long.locator("table tbody td").first().evaluate(td => {
      const view = td.closest("[data-test-table-viewport]");
      const [cell, box, head, foot] = [td, view, view.querySelector("thead"), view.querySelector("tfoot")].map(n => n.getBoundingClientRect());
      const left = Math.max(cell.left, box.left), right = Math.min(cell.right, box.left + view.clientWidth);
      const top = Math.max(cell.top, box.top, head.bottom), bottom = Math.min(cell.bottom, box.top + view.clientHeight, foot.height ? foot.top : Infinity);
      const at = { x: (left + right) / 2, y: (top + bottom) / 2 };
      return { ...at, onCell: left < right && top < bottom && td.contains(document.elementFromPoint(at.x, at.y)) };
    });
    expect(point.onCell).toBe(true);
    await page.mouse.click(point.x, point.y);
    expect(await viewport.evaluate(n => [n.scrollTop, n.scrollLeft])).toEqual([0, 0]);
    await page.mouse.move(0, 0);
    // (A clicked row may tint a few edge pixels; a ring would change nearly all of them.)
    for (const covered of await edgeDiff(before, await shot())) expect(covered).toBeLessThan(0.3);
  });
}

// Issue #340: 320 px and doubled text together.
test("explorer: 320 px with doubled text has no horizontal scroll, also with the filters open", async ({ page }) => {
  const noOverflow = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(built("explorer.yaml"));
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

test("explorer defaults to 50 rows per page", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("long.yaml"));
  const table = tile(page, "Long rows");
  await expect(table.locator("table tbody tr")).toHaveCount(50);
  await expect(table).toContainText(/1\s*[–-]\s*50\s+of\s+300/);
  expect(errors).toEqual([]);
});

test("explorer --offline: Query open on load and the EU journey with every non-file: request blocked", { tag: "@firefox" }, async ({ page }) => {
  const errors = watch(page);
  await page.route(url => !/^(file|data|blob):/.test(url.toString()), route => route.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  const href = built("explorer.yaml", "--offline");
  expect(fs.readFileSync(fileURLToPath(href), "utf8").toLowerCase().includes("tabulator")).toBe(false);
  await page.goto(href);
  await settled(page);
  await expect(tile(page, "Sales rows").locator("table tbody tr")).toHaveCount(12);
  await expect(editor(page)).toBeVisible();
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  expect(errors).toEqual([]);
});
