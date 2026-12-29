// Spec 0006 acceptance 1, 3 and 5 for the default design (classic-bi) and 2, 3, 4 and 7 for the other three: the hand
// acceptance fixture with one `size: large` chart, one `size: wide` table and an Orders KPI placed after the first chart
// (README: 12 rows), built with the real CLI and opened over file://. Values: fixtures/hand/README.md. Tabs of the
// default design (acceptance 4): sections.spec.mjs.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const OTHER_DESIGNS = ["market-desk", "timetable-board", "visible-grid"];
const TITLES = ["Revenue", "Revenue vs target by region", "Orders", "Revenue by channel", "Region × month", "Sales rows", "Revenue by region \\(SQL\\)", "Note"]; // config order
const FOCUS = `title: Focus
name: focus
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
ranges:
  revenue: {col: revenue}
layout: tabs
sections:
  - title: Overview
    tiles:
      - {type: kpi, title: Revenue, format: currency, sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"}
      - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue]}
      - {type: control, title: Bounds, controls: [revenue]}
  - title: Detail
    tiles:
      - {type: kpi, title: Orders, sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"}
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "design-"));
  for (const file of ["sales.parquet", "targets.xlsx"]) fs.copyFileSync(`${root}fixtures/hand/${file}`, path.join(tmp, file));
  fs.writeFileSync(path.join(tmp, "focus.yaml"), FOCUS);
  const yaml = fs.readFileSync(`${root}fixtures/hand/acceptance.yaml`, "utf8");
  const edits = [
    ["    title: Revenue vs target by region\n", "    title: Revenue vs target by region\n    size: large\n"],
    ["    title: Sales rows\n", "    title: Sales rows\n    size: wide\n"],
    // A KPI after a chart: on a narrow screen it stays there, on a desktop it joins the KPI row.
    ["  - type: echarts\n    preset: bar\n    title: Revenue by channel\n", '  - type: kpi\n    title: Orders\n    sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"\n  - type: echarts\n    preset: bar\n    title: Revenue by channel\n'],
  ];
  let large = yaml;
  for (const [was, now] of edits) {
    expect(large.split(was).length).toBe(2);
    large = large.replace(was, now);
  }
  fs.writeFileSync(path.join(tmp, "dashboard.yaml"), large); // no `design`: the default
  fs.writeFileSync(path.join(tmp, "market.yaml"), `design: market-desk\n${large}`); // only for the --shell build
  const sections = fs.readFileSync(`${root}fixtures/hand/sections.yaml`, "utf8");
  expect(sections).toContain("\nlayout: tabs\n");
  // Spec 0011 acceptance 2: examples/sales-ecommerce (three `medium` charts, the donut last), the tabs of the hand
  // sections and the unchanged acceptance fixture (six `medium` tiles), in each design.
  const sales = fs.readFileSync(`${root}examples/sales-ecommerce/dashboard.yaml`, "utf8");
  const resize = sales.replace("    title: Daily revenue\n", "    title: Daily revenue\n    size: small\n").replace("    title: Revenue by category\n", "    title: Revenue by category\n    size: small\n");
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/sales-ecommerce/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  for (const [name, config] of [["sales", sales], ["resize", resize], ["tabs", sections], ["plain", yaml]]) fs.writeFileSync(path.join(tmp, `default-${name}.yaml`), config);
  for (const design of OTHER_DESIGNS) {
    fs.writeFileSync(path.join(tmp, `${design}-sales.yaml`), `design: ${design}\n${sales}`);
    fs.writeFileSync(path.join(tmp, `${design}-plain.yaml`), `design: ${design}\n${yaml}`);
    fs.writeFileSync(path.join(tmp, `${design}.yaml`), `design: ${design}\n${large}`);
    fs.writeFileSync(path.join(tmp, `${design}-tabs.yaml`), `design: ${design}\n${sections}`);
  }
  // examples/acme-theme: a theme with round corners (`radius: 0.5rem`), over each design.
  for (const file of ["theme.yaml", "Inter-Regular.woff2", "logo.svg"]) fs.copyFileSync(`${root}examples/acme-theme/${file}`, path.join(tmp, file));
  for (const design of OTHER_DESIGNS) fs.writeFileSync(path.join(tmp, `${design}-acme.yaml`), `design: ${design}\ntheme: ./theme.yaml\n${large}`);
  // The same pivot and the same note at each size: size is the tile's own, whatever its type (spec 0006 §3). The pivot
  // is revenue by day and region: nine days and a total row (README), so it is tall by its own content.
  const head = yaml.slice(0, yaml.indexOf("  - type: echarts\n"));
  const daily = size => `  - type: pivot\n    title: Pivot ${size}\n    size: ${size}\n    format: currency\n    sql: >-\n      SELECT COALESCE(strftime(order_date, '%Y-%m-%d'), 'Total') AS r, COALESCE(region, 'Total') AS c, SUM(revenue) AS v,\n      GROUPING(order_date) = 1 AS r_total, GROUPING(region) = 1 AS c_total\n      FROM sales WHERE {{filters:sales}}\n      GROUP BY GROUPING SETS ((order_date, region), (order_date), (region), ())\n      ORDER BY r_total, r, c_total, c\n`;
  const sized = ["medium", "wide", "large"].map(daily).join("") + ["medium", "wide", "large"].map(size => `  - type: text\n    title: Note ${size}\n    size: ${size}\n    markdown: "Twelve **rows** of sales."\n`).join("");
  // And one wide chart: the hand fixture's Revenue by channel.
  const chart = yaml.slice(yaml.indexOf("  - type: echarts\n    preset: bar\n    title: Revenue by channel\n"), yaml.indexOf("  - type: pivot\n"));
  expect(chart).toContain("    title: Revenue by channel\n");
  const wideChart = chart.replace("    title: Revenue by channel\n", "    title: Chart wide\n    size: wide\n");
  for (const design of OTHER_DESIGNS) fs.writeFileSync(path.join(tmp, `${design}-sized.yaml`), `design: ${design}\n${head}${sized}${wideChart}`);
  // Spec 0006 acceptance 7: the real `theme: corporate` over timetable-board, on the six-pair page of the layout case.
  fs.writeFileSync(path.join(tmp, "timetable-board-plain.yaml"), `design: timetable-board\ntheme: corporate\n${yaml}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config, ...args) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", config, "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) }); // a table title also carries its row count
const revenueIs = (page, amount) => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
const settled = async page => {
  await revenueIs(page, "$2,260.50");
  for (const title of TITLES) await expect(tile(page, title)).not.toHaveAttribute("aria-busy", "true");
};

const box = locator => locator.boundingBox();
// Spec 0011 §2. A tile's grid is its parent. Polled: the shell decides after the grid's width has changed.
const spansItsGrid = (page, title) =>
  expect.poll(async () => {
    const [at, grid] = [await box(tile(page, title)), await box(tile(page, title).locator("xpath=.."))];
    return Math.max(Math.abs(at.x - grid.x), Math.abs(at.x + at.width - grid.x - grid.width));
  }, `${title}: px between its edges and its grid's`).toBeLessThanOrEqual(1);
const shareARow = (page, left, right) =>
  expect.poll(async () => {
    const [a, b] = [await box(tile(page, left)), await box(tile(page, right))];
    return a.y === b.y && b.x >= a.x + a.width;
  }, `${left}, then ${right}, in one row`).toBe(true);
const controls = page => [filterButton(page, "region"), filterButton(page, "channel"), page.getByLabel("From"), page.getByLabel("To"), page.getByRole("button", { name: "Reset", exact: true })];
// A real mouse click on the revenue bar of a region, at the pixel the chart library reports for it (the revenue bar is
// 20 px left of the pair's middle).
async function clickRevenueBar(page, region) {
  const chart = tile(page, "Revenue vs target by region");
  await chart.scrollIntoViewIfNeeded();
  const at = await chart.getByRole("img").evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const frame = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point);
    return { x: frame.x + x - 20, y: frame.y + y };
  }, [region, 400]);
  await page.mouse.click(at.x, at.y);
}
// The statements a page sent to the engine worker (no product hook: the page's own messages), as in sections.spec.mjs.
const recordSql = context =>
  context.addInitScript(() => {
    window.__sql = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      const [message] = args;
      if (typeof message?.type === "string" && Array.isArray(message.data)) window.__sql.push(...message.data.filter(part => typeof part === "string"));
      return post.apply(this, args);
    };
  });
const queried = page => page.evaluate(() => window.__sql.join("\n"));
// Where spec 0006 §1 puts the filters of a design, against the boxes of the tiles.
const FILTERS_AT = {
  "market-desk": (at, tiles) => expect(at.x + at.width, "left of the tiles").toBeLessThanOrEqual(Math.min(...tiles.map(t => t.x))),
  "timetable-board": (at, tiles) => expect(at.y + at.height, "in a bar above the tiles").toBeLessThanOrEqual(Math.min(...tiles.map(t => t.y))),
  "visible-grid": (at, tiles) => expect(at.x + at.width, "in a column left of the tiles").toBeLessThanOrEqual(Math.min(...tiles.map(t => t.x))),
};

test("default design: global Min and Max keep room for their text at 320 px with doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(built("focus.yaml", "--offline"));
  await revenueIs(page, "$2,260.50");
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const range = page.getByRole("complementary", { name: "Filters", exact: true }).getByRole("group", { name: "revenue", exact: true });
  const textFits = async (input, text) => {
    const measured = await input.evaluate((node, text) => {
      const style = getComputedStyle(node);
      const context = document.createElement("canvas").getContext("2d");
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return {
        text: context.measureText(text).width,
        room: node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
      };
    }, text);
    expect(measured.room, `${text}: rendered text ${measured.text}px in ${measured.room}px`).toBeGreaterThanOrEqual(measured.text);
  };
  for (const name of ["revenue minimum", "revenue maximum"]) {
    const input = range.getByRole("spinbutton", { name, exact: true });
    await textFits(input, await input.getAttribute("placeholder"));
  }
  for (const [name, value] of [["revenue minimum", "150"], ["revenue maximum", "200"]]) {
    const input = range.getByRole("spinbutton", { name, exact: true });
    await input.fill(value);
    // At 200% text one digit is about one font-size wide. Padding and borders must leave at least that much content room.
    expect(await input.evaluate(node => {
      const style = getComputedStyle(node);
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    }), name).toBeGreaterThan(32);
    await expect(input).toHaveValue(value);
  }
  const maximum = range.getByRole("spinbutton", { name: "revenue maximum", exact: true });
  await maximum.fill("230.5");
  await expect(maximum).toBeFocused();
  await textFits(maximum, "230.5");
  await page.keyboard.press("Tab");
  await expect(maximum).toHaveValue("230.5");
  await textFits(maximum, "230.5");
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe("#revenue=150..230.5");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("a range typed in a control tile is applied on blur after crossing the layout breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(built("focus.yaml", "--offline"));
  await revenueIs(page, "$2,260.50");
  const input = tile(page, "Bounds").getByRole("spinbutton", { name: "revenue minimum", exact: true });
  await input.focus();
  await page.keyboard.type("150");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(input).toBeFocused();
  await page.keyboard.press("Tab");
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe("#revenue=150..");
  await expect(input).toHaveValue("150");
  await revenueIs(page, "$1,900.50");
});

// #443 (WCAG 2.4.7): crossing the layout breakpoint moves every tile to another parent, and a moved node loses the focus.
// The control the reader was on has it afterwards, in sight; an open menu stays open under it. By element (the same node
// is the active one) and by geometry (its middle is in the window, and nothing lies over it there). Larger text in the
// browser crosses the same media query (its rem is the browser's text size, which a test cannot set), so the resize stands for it.
test("a focused control keeps the focus, in sight, when a resize moves the tiles to the other layout", async ({ page }) => {
  const errors = watch(page);
  const [wide, narrow] = [{ width: 1440, height: 900 }, { width: 320, height: 800 }];
  await page.setViewportSize(wide);
  await page.goto(built("focus.yaml", "--offline"));
  await revenueIs(page, "$2,260.50");
  const sales = tile(page, "Sales");
  await expect(sales.locator("tbody tr")).toHaveCount(12); // the hand fixture's twelve orders
  const inSight = locator => expect.poll(() => locator.evaluate(node => {
    const at = node.getBoundingClientRect();
    const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
    const hit = document.elementFromPoint(x, y);
    return { active: document.activeElement === node, ring: node.matches(":focus-visible"), inWindow: at.width > 0 && x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight, uncovered: node.contains(hit) };
  }), { timeout: 10_000 }).toEqual({ active: true, ring: true, inWindow: true, uncovered: true });
  const layout = () => page.evaluate(() => document.querySelector("[data-kpi]").parentElement.id === "section-0"); // stacked: the tiles lie in the tab panel itself
  const cross = async (to, stacked) => {
    await page.setViewportSize(to);
    await expect.poll(layout).toBe(stacked);
  };
  const controls = {
    "a table header control": sales.getByRole("columnheader", { name: /revenue/ }).getByRole("button").first(),
    "a table cell": sales.locator("tbody tr").nth(1).locator("td").nth(1),
    "a range input in a control tile": tile(page, "Bounds").getByRole("spinbutton", { name: "revenue minimum" }),
  };
  for (const [name, control] of Object.entries(controls)) {
    await test.step(name, async () => {
      await control.focus();
      await inSight(control);
      await cross(narrow, true);
      await inSight(control);
      await cross(wide, false);
      await inSight(control);
    });
  }
  await test.step("an open column menu", async () => {
    await sales.getByRole("button", { name: "Options for region", exact: true }).focus();
    await page.keyboard.press("Enter");
    const item = page.getByRole("menu", { name: "Options for region" }).getByRole("menuitem", { name: "Sort ascending", exact: true });
    await inSight(item);
    await cross(narrow, true);
    await inSight(item);
    await cross(wide, false);
    await inSight(item);
    await page.keyboard.press("Escape");
    await expect(sales.getByRole("button", { name: "Options for region", exact: true })).toBeFocused();
  });
  // The review's case: four KPIs above two tables. In the stacked layout the second table lies far below the window, and
  // its menu, opened at the last item, is brought back with it: all of the menu inside the window, the item in sight. The
  // Columns list is placed by the same rule.
  await test.step("the last item of a menu, and the Columns list, of a second table below four KPIs", async () => {
    fs.writeFileSync(path.join(tmp, "below.yaml"), `title: Below
name: below
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
${["Revenue", "Orders", "Smallest", "Largest"].map((title, i) => `  - {type: kpi, title: ${title}, sql: "SELECT ${["SUM(revenue)", "COUNT(*)", "MIN(revenue)", "MAX(revenue)"][i]} AS value FROM sales"}`).join("\n")}
  - {type: table, title: First, source: sales, columns: [order_date, region, channel, revenue]}
  - {type: table, title: Second, source: sales, columns: [order_date, region, channel, revenue]}
`);
    await page.setViewportSize(wide);
    await page.goto(built("below.yaml", "--offline"));
    const second = tile(page, "Second");
    await expect(second.locator("tbody tr")).toHaveCount(12);
    const inside = panel => expect.poll(() => panel.evaluate(node => {
      const at = node.getBoundingClientRect();
      return at.height > 0 && at.left >= 0 && at.top >= 0 && at.right <= innerWidth && at.bottom <= innerHeight ? "inside" : `${Math.round(at.left)},${Math.round(at.top)} to ${Math.round(at.right)},${Math.round(at.bottom)} in ${innerWidth}×${innerHeight}`;
    }), { timeout: 10_000 }).toBe("inside");
    const sizes = [{ width: 390, height: 844 }, { width: 320, height: 844 }, wide];
    const through = async (panel, control) => {
      await inside(panel);
      await inSight(control);
      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); // the layout has followed
        await inside(panel);
        await inSight(control);
      }
    };
    await second.getByRole("button", { name: "Options for revenue", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    const menu = page.getByRole("menu", { name: "Options for revenue" });
    await through(menu, menu.getByRole("menuitem").last());
    await page.keyboard.press("Escape");
    await second.getByRole("button", { name: "Columns" }).focus();
    await page.keyboard.press("Enter");
    const list = second.getByRole("group", { name: "Columns", exact: true });
    await list.getByRole("checkbox").last().focus();
    await through(list, list.getByRole("checkbox").last());
    await page.keyboard.press("Escape");
    // The recheck's case: six more tables below, so the page can be scrolled until the button is above the window while
    // its list or menu is open. A resize then places the panel again: inside the window, not above it with its button.
    fs.writeFileSync(path.join(tmp, "above.yaml"), fs.readFileSync(path.join(tmp, "below.yaml"), "utf8").replace("name: below", "name: above") + Array.from({ length: 6 }, (_, i) => `  - {type: table, title: More ${i + 1}, source: sales, columns: [order_date, region, channel, revenue]}\n`).join(""));
    await page.goto(built("above.yaml", "--offline"));
    await expect(second.locator("tbody tr")).toHaveCount(12);
    const buttonAbove = async (button, panel, control) => {
      await page.setViewportSize(sizes[0]);
      await button.evaluate(node => scrollBy(0, node.getBoundingClientRect().top - 190));
      await button.focus();
      await page.keyboard.press("Enter");
      await control().focus();
      await inside(panel);
      await page.mouse.move(370, 820); // outside the panel: the page scrolls, not the list
      await page.mouse.wheel(0, 500);
      await expect.poll(() => button.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThan(0);
      for (const size of sizes.slice(1)) {
        await page.setViewportSize(size);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        await inside(panel);
        await inSight(control());
      }
      await page.keyboard.press("Escape");
    };
    await buttonAbove(second.getByRole("button", { name: "Columns" }), list, () => list.getByRole("checkbox").last());
    await buttonAbove(second.getByRole("button", { name: "Options for revenue", exact: true }), menu, () => menu.getByRole("menuitem").last());
    await page.setViewportSize(wide);
    await page.goto(built("focus.yaml", "--offline"));
    await revenueIs(page, "$2,260.50");
    await expect(sales.locator("tbody tr")).toHaveCount(12);
  });
  await test.step("a collapsed tile's own button", async () => {
    const collapse = sales.getByRole("button", { name: /^(Collapse|Expand) Sales/ });
    await collapse.focus();
    await page.keyboard.press("Enter");
    await expect(collapse).toHaveAttribute("aria-expanded", "false");
    await cross(narrow, true);
    await inSight(collapse);
    await cross(wide, false);
    await inSight(collapse);
    await expect(collapse).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
  });
  await test.step("a reader outside the tiles notices nothing", async () => {
    await page.evaluate(() => document.activeElement.blur());
    const outside = () => page.evaluate(() => [document.activeElement === document.body, scrollY]);
    expect(await outside()).toEqual([true, 0]);
    await cross(narrow, true);
    expect(await outside()).toEqual([true, 0]);
    await cross(wide, false);
    expect(await outside()).toEqual([true, 0]);
  });
  expect(errors).toEqual([]);
});

// 1024×768 is the narrowest viewport with the filter panel docked.
for (const [width, height] of [[1440, 900], [1024, 768]]) {
  test(`default design at ${width}×${height}: the KPIs and the filters are in the first viewport, the filters in a side panel; large and wide tiles are larger than a medium one`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = watch(page);
    await page.goto(built("dashboard.yaml"));
    await settled(page);
    const kpi = await box(tile(page, "Revenue"));
    const large = await box(tile(page, "Revenue vs target by region"));
    const medium = await box(tile(page, "Revenue by channel"));
    const wide = await box(tile(page, "Sales rows"));
    const orders = await box(tile(page, "Orders"));
    expect(kpi.y + kpi.height).toBeLessThanOrEqual(height);
    // The KPI row: the KPI configured after the first chart sits beside Revenue, above that chart.
    expect(orders.y).toBe(kpi.y);
    expect(orders.x).toBeGreaterThanOrEqual(kpi.x + kpi.width);
    expect(large.y).toBeGreaterThanOrEqual(orders.y + orders.height);
    // Every filter control is visible without a click or a scroll, right of the tiles.
    for (const control of controls(page)) {
      await expect(control).toBeVisible();
      const at = await box(control);
      expect(at.y + at.height).toBeLessThanOrEqual(height);
      for (const tileBox of [kpi, large, medium, wide]) expect(at.x).toBeGreaterThanOrEqual(tileBox.x + tileBox.width);
    }
    for (const bigger of [large, wide]) expect(bigger.width * bigger.height).toBeGreaterThan(medium.width * medium.height * 1.2);
    expect(errors).toEqual([]);
  });
}

test.describe("desktop 1440×900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("--shell wins over `design`, and the shell gets the design name and the tile sizes", async ({ page }) => {
    const errors = watch(page);
    await page.goto(built("market.yaml", "--shell", `${root}tests/fixtures/plain-shell.js`));
    await expect(page.getByText("Plain shell", { exact: true })).toBeVisible();
    await expect(page.getByText("Design: market-desk", { exact: true })).toBeVisible();
    await revenueIs(page, "$2,260.50");
    // Without `size` a KPI is small and every other tile medium.
    await expect(tile(page, "Revenue")).toHaveAttribute("data-size", "small");
    await expect(tile(page, "Revenue vs target by region")).toHaveAttribute("data-size", "large");
    await expect(tile(page, "Revenue by channel")).toHaveAttribute("data-size", "medium");
    expect(errors).toEqual([]);
  });

  for (const design of OTHER_DESIGNS) {
    test(`${design}: every tile and the filters are shown; EU in the revenue bar gives $850.00 and Reset $2,260.50; large and wide tiles are larger than a medium one`, async ({ page }) => {
      const errors = watch(page);
      await page.goto(built(`${design}.yaml`));
      await settled(page);
      for (const title of TITLES) await expect(tile(page, title)).toBeVisible();
      const [kpi, large, medium, wide] = [await box(tile(page, "Revenue")), await box(tile(page, "Revenue vs target by region")), await box(tile(page, "Revenue by channel")), await box(tile(page, "Sales rows"))];
      expect(kpi.y + kpi.height).toBeLessThanOrEqual(900);
      for (const bigger of [large, wide]) expect(bigger.width * bigger.height).toBeGreaterThan(medium.width * medium.height * 1.2);
      // Every filter control is visible without a click or a scroll, where the design puts its filters.
      for (const control of controls(page)) {
        await expect(control).toBeVisible();
        const at = await box(control);
        expect(at.y + at.height).toBeLessThanOrEqual(900);
        FILTERS_AT[design](at, [kpi, large, medium, wide]);
      }
      await clickRevenueBar(page, "EU");
      await revenueIs(page, "$850.00");
      await expect(filterButton(page, "region")).toHaveText("EU"); // the control shows the clicked region
      if (design === "market-desk") {
        // The context rail right of the tiles names the active filter.
        const context = page.getByRole("complementary", { name: "Context" });
        await expect(context.getByText("region: EU")).toBeVisible();
        expect((await box(context)).x).toBeGreaterThanOrEqual(large.x + large.width);
        // A date range alone is a filter too: the rail names it and does not say "None" (README: March is 770.50).
        await page.getByRole("button", { name: "Reset", exact: true }).click();
        await expect(context.getByText("Dates 2025-01-05 – 2025-03-25")).toBeVisible(); // README: the whole period
        await page.getByLabel("From").fill("2025-03-01");
        await revenueIs(page, "$770.50");
        await expect(context.getByText("2025-03-01 – 2025-03-25")).toBeVisible();
        await expect(context.getByText("None", { exact: true })).toBeHidden();
      }
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      await revenueIs(page, "$2,260.50");
      // 1024×768, the narrowest docked width: large and wide still take more room than medium.
      await page.setViewportSize({ width: 1024, height: 768 });
      const area = async title => (at => at.width * at.height)(await box(tile(page, title)));
      for (const bigger of ["Revenue vs target by region", "Sales rows"]) await expect.poll(async () => (await area(bigger)) / (await area("Revenue by channel")), bigger).toBeGreaterThan(1.2);
      if (design === "market-desk") {
        // No room for two rails and two columns of tiles: the context lies under the header, over the filters and the
        // tiles, and still names the active filters and the data status; two medium tiles stand side by side.
        const context = page.getByRole("complementary", { name: "Context" });
        await expect.poll(async () => (await box(context)).y + (await box(context)).height).toBeLessThanOrEqual((await box(tile(page, "Revenue"))).y);
        expect((await box(context)).y + (await box(context)).height).toBeLessThanOrEqual((await box(filterButton(page, "region"))).y);
        for (const text of ["Active filters", "Dates 2025-01-05 – 2025-03-25", "Data as of 03/25/2025"]) await expect(context.getByText(text)).toBeVisible();
        expect((await box(tile(page, "Region × month"))).y).toBe((await box(tile(page, "Revenue by channel"))).y);
        for (const control of controls(page)) expect((await box(control)).x + (await box(control)).width).toBeLessThanOrEqual((await box(tile(page, "Revenue"))).x);
      }
      // The design's own corners are square; a theme's `radius` reaches the tiles (spec 0006 §2).
      const corner = title => tile(page, title).evaluate(node => getComputedStyle(node).borderTopLeftRadius);
      for (const title of ["Revenue", "Revenue vs target by region"]) expect(await corner(title), title).toBe("0px");
      await page.goto(built(`${design}-acme.yaml`));
      await revenueIs(page, "$2,260.50");
      for (const title of ["Revenue", "Revenue vs target by region"]) expect(await corner(title), title).toBe("8px"); // 0.5rem
      // Still 1024×768: a pivot and a note, each with the same content at every size, are larger at wide and large.
      await page.goto(built(`${design}-sized.yaml`));
      await revenueIs(page, "$2,260.50");
      for (const kind of ["Pivot", "Note"]) {
        await expect(tile(page, `${kind} large`)).not.toHaveAttribute("aria-busy", "true");
        if (kind === "Pivot") expect((await box(tile(page, "Pivot medium"))).height, "the pivot's own height: no minimum height makes a larger tile larger").toBeGreaterThan(448); // 28rem
        for (const size of ["wide", "large"]) expect((await area(`${kind} ${size}`)) / (await area(`${kind} medium`)), `${kind} ${size}`).toBeGreaterThan(1.2);
      }
      if (design === "market-desk") {
        // Outside the fold a wide chart keeps the design's compact height (16rem): on a desktop and on a phone.
        const chart = tile(page, "Chart wide").getByRole("img");
        for (const [width, height] of [[1440, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await expect.poll(async () => (await box(chart)).height, `at ${width}`).toBe(256);
        }
      }
      expect(errors).toEqual([]);
    });

  }

  for (const design of ["default", ...OTHER_DESIGNS])
  test(`${design} design: a medium tile alone in the last row spans its grid, also after a resize and in each tab; pairs of medium tiles keep sharing a row`, async ({ page, context }) => {
    // market-desk also carries the tabs journey of spec 0005 acceptance 7 (tabs are shared shell code: sections.spec
    // covers the default design); timetable-board also carries spec 0006 acceptance 7 (`theme: corporate`).
    if (design === "market-desk") await recordSql(context);
    const errors = watch(page);
    const token = name => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);
    await page.goto(built(`${design}-sales.yaml`));
    await expect(tile(page, "Orders").getByText("1,000", { exact: true })).toBeVisible(); // examples/sales-ecommerce/README.md
    await expect(tile(page, "Revenue by channel")).not.toHaveAttribute("aria-busy", "true");
    // The design's own primary is not the corporate theme's.
    if (design === "timetable-board") expect(await token("--color-primary")).not.toBe("#1d4f91");
    const closed = async () => {
      await spansItsGrid(page, "Revenue by channel");
      await shareARow(page, "Daily revenue", "Revenue by category");
      expect((await box(tile(page, "Revenue by channel"))).y, "the last tile is under the row before it").toBeGreaterThan((await box(tile(page, "Daily revenue"))).y);
    };
    await closed();
    await page.setViewportSize({ width: 1024, height: 768 });
    await closed();
    await page.setViewportSize({ width: 1440, height: 900 });
    await closed();
    if (design === "default") {
      // small + small + medium share a row when wide, wrap when narrower, then share it again without a stale forced span.
      await page.goto(built("default-resize.yaml"));
      const names = ["Daily revenue", "Revenue by category", "Revenue by channel"];
      const together = () => expect.poll(async () => new Set(await Promise.all(names.map(async name => (await box(tile(page, name))).y))).size).toBe(1);
      await together();
      await page.setViewportSize({ width: 1024, height: 768 });
      await expect.poll(async () => (await box(tile(page, names[2]))).y > (await box(tile(page, names[0]))).y).toBe(true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await together();
    }
    // Each tab of the hand sections has one medium tile: it is its grid's whole last row.
    await page.goto(built(`${design}-tabs.yaml`));
    await revenueIs(page, "$2,260.50");
    await spansItsGrid(page, "Revenue by region");
    if (design === "market-desk") {
      const tab = (name, on = page) => on.getByRole("tablist").getByRole("tab", { name, exact: true });
      const orders = (on, count) => expect(tile(on, "Orders").getByText(count, { exact: true })).toBeVisible();
      await expect(page.getByRole("tab")).toHaveText(["Overview", "Detail"]);
      await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
      await expect(tile(page, "Orders")).toBeHidden();
      expect(await queried(page)).toContain("SUM(revenue) AS value");
      expect(await queried(page)).not.toContain("COUNT(*)"); // the Orders KPI of the closed tab
      await setFilter(page, "region", "EU");
      await revenueIs(page, "$850.00");
      expect(await queried(page)).not.toContain("COUNT(*)");
      await tab("Detail").click();
      await expect(tab("Detail")).toHaveAttribute("aria-selected", "true");
      await orders(page, "6"); // README: EU, 6 rows
      await expect(tile(page, "Revenue")).toBeHidden();
      expect(page.url()).toMatch(/#region=EU&tab=2$/);
      await expect(tile(page, "Revenue by channel")).toBeVisible();
      await spansItsGrid(page, "Revenue by channel");
      // The same URL in a fresh page opens tab 2 with EU; tab 1 does not query there.
      const fresh = await context.newPage();
      await fresh.goto(page.url());
      await expect(tab("Detail", fresh)).toHaveAttribute("aria-selected", "true");
      await orders(fresh, "6");
      expect(await queried(fresh)).not.toContain("SUM(revenue) AS value");
      await fresh.close();
      await page.bringToFront();
      await tab("Detail").focus();
      for (const [key, name, hash] of [["ArrowLeft", "Overview", /#region=EU$/], ["ArrowRight", "Detail", /#region=EU&tab=2$/], ["Home", "Overview", /#region=EU$/], ["End", "Detail", /#region=EU&tab=2$/]]) {
        await page.keyboard.press(key);
        await expect(tab(name)).toHaveAttribute("aria-selected", "true");
        await expect(tab(name)).toBeFocused();
        await expect(page.getByRole("tabpanel", { name })).toBeVisible();
        expect(page.url()).toMatch(hash);
      }
    } else {
      await page.getByRole("tab", { name: "Detail", exact: true }).click();
      await expect(tile(page, "Revenue by channel")).toBeVisible();
      await spansItsGrid(page, "Revenue by channel");
    }
    // An even count of medium tiles is untouched: the six of the acceptance fixture stay three pairs.
    await page.goto(built(`${design}-plain.yaml`));
    await revenueIs(page, "$2,260.50");
    await shareARow(page, "Revenue vs target by region", "Revenue by channel");
    await shareARow(page, "Region × month", "Sales rows");
    await shareARow(page, "Revenue by region \\(SQL\\)", "Note");
    if (design === "timetable-board") {
      // themes/corporate.yaml, light; the design's filter bar stays above the KPI and the chart.
      for (const [name, value] of [["--color-primary", "#1d4f91"], ["--color-base-100", "#ffffff"], ["--color-base-200", "#f3f5f8"], ["--color-base-content", "#1f2a37"], ["--color-neutral", "#27313f"], ["--color-accent", "#0f766e"], ["--radius-box", "0"]]) expect(await token(name), name).toBe(value);
      const tiles = [await box(tile(page, "Revenue")), await box(tile(page, "Revenue vs target by region"))];
      for (const control of controls(page)) {
        await expect(control).toBeVisible();
        FILTERS_AT["timetable-board"](await box(control), tiles);
      }
    }
    expect(errors).toEqual([]);
  });
});

// Spec 0011 acceptance 7: the smallest phone and a desktop with doubled text keep every filter available without page overflow.
for (const design of ["default", ...OTHER_DESIGNS])
test(`${design} design: 320 px and doubled text keep the filters reachable and operable without horizontal scroll`, async ({ page }) => {
  const errors = watch(page);
  const noOverflow = width => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(built(design === "default" ? "dashboard.yaml" : `${design}.yaml`));
  await settled(page);
  await noOverflow(320);
  const disclosure = page.getByRole("button", { name: /^Filters/ });
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  for (const control of controls(page)) {
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();
  }
  await setFilter(page, "region", "EU");
  await revenueIs(page, "$850.00");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  await noOverflow(320);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await expect(disclosure).toBeHidden(); // the desktop layout still docks or shows its filters
  for (const control of controls(page)) {
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();
  }
  await setFilter(page, "region", "EU");
  await setFilter(page, "channel", "Online");
  await revenueIs(page, "$360.00"); // hand README: EU Online, January through March
  await page.getByLabel("From").fill("2025-02-01");
  await page.getByLabel("To").fill("2025-02-28");
  await revenueIs(page, "$120.00"); // hand README: EU Online in February
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await revenueIs(page, "$2,260.50");
  await noOverflow(1280);
  expect(errors).toEqual([]);
});

// Issue #340: 320 px and doubled text together (spec 0011 acceptance 7, ADR 0007 Floor). A tile's title row and its
// toolbar must wrap inside the tile; the table scrolls in its own holder.
for (const design of ["default", ...OTHER_DESIGNS])
test(`${design} design: 320 px with doubled text has no horizontal scroll, also with the filters open`, async ({ page }) => {
  const noOverflow = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(built(design === "default" ? "dashboard.yaml" : `${design}.yaml`));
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

test.describe("narrow 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // The 320 px test checks overflow and the disclosure in every design; the stacking order is checked here in two.
  for (const design of ["default", "market-desk"])
  test(`${design} design: tiles stack in config order without horizontal overflow; the filters open from a disclosure`, async ({ page }) => {
    const errors = watch(page);
    await page.goto(built(design === "default" ? "dashboard.yaml" : `${design}.yaml`));
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    let bottom = 0;
    for (const title of TITLES) {
      const at = await tile(page, title).boundingBox();
      expect(at.y, `${title} is below the tile before it`).toBeGreaterThanOrEqual(bottom);
      bottom = at.y + at.height;
    }
    // Reading order is the document's order, not only the painted one: a screen reader meets the tiles in config order.
    const reading = () => page.evaluate(() => [...document.querySelectorAll("main [role=group][aria-labelledby]")].map(group => document.getElementById(group.getAttribute("aria-labelledby")).textContent));
    // Polled: the tiles move on the media query's change event, which may come after setViewportSize returns.
    const inOrder = titles => expect.poll(reading).toEqual(titles.map(title => expect.stringMatching(new RegExp(`^${title}( ·|$)`))));
    await inOrder(TITLES);
    // Wider, the KPIs read first, as their row is shown; narrow again, config order is back, with the same tiles.
    await page.setViewportSize({ width: 1440, height: 900 });
    await inOrder(["Revenue", "Orders", ...TITLES.filter(title => !["Revenue", "Orders"].includes(title))]);
    await page.setViewportSize({ width: 390, height: 844 });
    await inOrder(TITLES);
    await revenueIs(page, "$2,260.50");
    const region = filterButton(page, "region");
    const disclosure = page.getByRole("button", { name: /^Filters/ });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(region).toBeHidden();
    await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    for (const control of controls(page)) await expect(control).toBeVisible();
    await setFilter(page, "region", "EU");
    await revenueIs(page, "$850.00");
    await expect(region).toBeVisible(); // the panel stays open over a filter change
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
});
