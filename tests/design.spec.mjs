// Spec 0006 acceptance 1, 3 and 5 for the default design (classic-bi) and 2, 3, 4 and 7 for the other three: the hand
// acceptance fixture with one `size: large` chart, one `size: wide` table and an Orders KPI placed after the first chart
// (README: 12 rows), built with the real CLI and opened over file://. Values: fixtures/hand/README.md. Tabs of the
// default design (acceptance 4): sections.spec.mjs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const OTHER_DESIGNS = ["market-desk", "timetable-board", "visible-grid"];
const TITLES = ["Revenue", "Revenue vs target by region", "Orders", "Revenue by channel", "Region × month", "Sales rows", "Revenue by region \\(SQL\\)", "Note"]; // config order

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "design-"));
  for (const file of ["sales.parquet", "targets.xlsx"]) fs.copyFileSync(`${root}fixtures/hand/${file}`, path.join(tmp, file));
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
  for (const design of OTHER_DESIGNS) {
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
  fs.writeFileSync(path.join(tmp, "corporate.yaml"), `design: timetable-board\ntheme: corporate\n${large}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config, ...args) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync("node", [`${root}skill/featherbi/scripts/featherbi.mjs`, "build", config, "--out", out, ...args], { cwd: tmp, stdio: "pipe" });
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
const controls = page => [page.getByRole("combobox", { name: "region" }), page.getByRole("combobox", { name: "channel" }), page.getByLabel("From"), page.getByLabel("To"), page.getByRole("button", { name: "Reset", exact: true })];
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
    test(`${design}: every tile, the filters and Explore are shown; EU in the revenue bar gives $850.00 and Reset $2,260.50; large and wide tiles are larger than a medium one`, async ({ page }) => {
      const errors = watch(page);
      await page.goto(built(`${design}.yaml`));
      await settled(page);
      for (const title of TITLES) await expect(tile(page, title)).toBeVisible();
      await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeVisible();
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
      await expect(page.getByRole("combobox", { name: "region" })).toHaveValue(/./); // the select shows the clicked region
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
        expect((await box(context)).y + (await box(context)).height).toBeLessThanOrEqual((await box(page.getByRole("combobox", { name: "region" }))).y);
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

    // Spec 0005 acceptance 7 in this design.
    test(`${design}: tabs query only when open, carry a filter and the hash, and switch by keyboard`, async ({ page, context }) => {
      await recordSql(context);
      const errors = watch(page);
      await page.goto(built(`${design}-tabs.yaml`));
      const tab = (name, on = page) => on.getByRole("tablist").getByRole("tab", { name, exact: true });
      const orders = (on, count) => expect(tile(on, "Orders").getByText(count, { exact: true })).toBeVisible();
      await expect(page.getByRole("tab")).toHaveText(["Overview", "Detail"]);
      await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
      await revenueIs(page, "$2,260.50");
      await expect(tile(page, "Orders")).toBeHidden();
      expect(await queried(page)).toContain("SUM(revenue) AS value");
      expect(await queried(page)).not.toContain("COUNT(*)"); // the Orders KPI of the closed tab
      await page.getByRole("combobox", { name: "region" }).selectOption("EU");
      await revenueIs(page, "$850.00");
      expect(await queried(page)).not.toContain("COUNT(*)");
      await tab("Detail").click();
      await expect(tab("Detail")).toHaveAttribute("aria-selected", "true");
      await orders(page, "6"); // README: EU, 6 rows
      await expect(tile(page, "Revenue")).toBeHidden();
      expect(page.url()).toMatch(/#region=EU&tab=2$/);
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
      expect(errors).toEqual([]);
    });
  }

  test("theme corporate with timetable-board: the theme's colour tokens and corners, the design's filter bar above the tiles", async ({ page }) => {
    const errors = watch(page);
    const token = name => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);
    // The design's own primary is not the theme's.
    await page.goto(built("timetable-board.yaml"));
    await revenueIs(page, "$2,260.50");
    expect(await token("--color-primary")).not.toBe("#1d4f91");
    await page.goto(built("corporate.yaml"));
    await settled(page);
    // themes/corporate.yaml, light.
    for (const [name, value] of [["--color-primary", "#1d4f91"], ["--color-base-100", "#ffffff"], ["--color-base-200", "#f3f5f8"], ["--color-base-content", "#1f2a37"], ["--color-neutral", "#27313f"], ["--color-accent", "#0f766e"], ["--radius-box", "0"]]) expect(await token(name), name).toBe(value);
    const tiles = [await box(tile(page, "Revenue")), await box(tile(page, "Revenue vs target by region"))];
    for (const control of controls(page)) {
      await expect(control).toBeVisible();
      FILTERS_AT["timetable-board"](await box(control), tiles);
    }
    expect(errors).toEqual([]);
  });
});

test.describe("narrow 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const design of ["default", ...OTHER_DESIGNS])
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
    const reading = () => page.evaluate(() => [...document.querySelectorAll("main [role=group]")].map(group => document.getElementById(group.getAttribute("aria-labelledby")).textContent));
    // Polled: the tiles move on the media query's change event, which may come after setViewportSize returns.
    const inOrder = titles => expect.poll(reading).toEqual(titles.map(title => expect.stringMatching(new RegExp(`^${title}( ·|$)`))));
    await inOrder(TITLES);
    // Wider, the KPIs read first, as their row is shown; narrow again, config order is back, with the same tiles.
    await page.setViewportSize({ width: 1440, height: 900 });
    await inOrder(["Revenue", "Orders", ...TITLES.filter(title => !["Revenue", "Orders"].includes(title))]);
    await page.setViewportSize({ width: 390, height: 844 });
    await inOrder(TITLES);
    await revenueIs(page, "$2,260.50");
    const region = page.getByRole("combobox", { name: "region" });
    const disclosure = page.getByRole("button", { name: /^Filters/ });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(region).toBeHidden();
    await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    for (const control of controls(page)) await expect(control).toBeVisible();
    await region.selectOption("EU");
    await revenueIs(page, "$850.00");
    await expect(region).toBeVisible(); // the panel stays open over a filter change
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
});
