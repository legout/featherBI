// Output-mode journeys (spec 0001 §Outputs): an --offline file over file:// with the network blocked, and a --split
// folder served by python3 -m http.server. Expected values are hand-computed in fixtures/hand/README.md.
import { execFileSync, spawn } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));


function build(args, cwd = root) {
  return execFileSync(cliCommand, cliArgs(["build", ...args]), { cwd, encoding: "utf8", stdio: "pipe" });
}

async function open(page, url) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(url);
  return errors;
}

const tile = (page, title) => page.getByRole("group", { name: title });
// True once any canvas of the tile holds a painted pixel.
const painted = chart =>
  chart.evaluate(node =>
    [...node.querySelectorAll("canvas")].some(c => {
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
      return false;
    }),
  );
// What the hand dashboard shows: the KPI, the pivot table and the table tile's count.
async function shown(page) {
  await expect(tile(page, "Revenue").getByText("$2,260.50", { exact: true })).toBeVisible();
  const pivot = tile(page, "Region × month");
  await expect(pivot).not.toHaveAttribute("aria-busy", "true");
  await expect(tile(page, "Sales rows")).not.toHaveAttribute("aria-busy", "true");
  return {
    kpi: await tile(page, "Revenue").locator(".stat-value").textContent(),
    pivot: await pivot.locator("table").innerText(),
    rows: await tile(page, "Sales rows").locator("h2").textContent(),
  };
}

// Every tile type on the hand data, so the offline file has to run the engine, ECharts and AG Grid; twice over two sources, as fixture 1.
const ALL_TILES = `
title: Offline hand
name: offline-hand
sources:
  sales:
    read: "read_parquet('sales.parquet')"
  targets:
    read: "read_xlsx('targets.xlsx')"
dims:
  region: {col: region}
  channel: {col: channel}
date: {col: order_date, default: last_12_months}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: echarts
    preset: bar
    title: Revenue vs target by region
    click: region
    exclude: [region]
    sql: >
      SELECT s.region AS x, SUM(s.revenue) AS y, 'revenue' AS series
      FROM sales s WHERE {{filters:sales AS s}} GROUP BY 1
      UNION ALL
      SELECT region, target, 'target' FROM targets WHERE {{filters:targets}}
      ORDER BY 3, 1
  - type: echarts
    preset: bar
    title: Revenue by channel
    sql: >
      SELECT channel AS x, SUM(revenue) AS y
      FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
  - type: echarts
    preset: bar
    title: Revenue by region
    click: region
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: pivot
    title: Region × month
    format: currency
    click: region
    sql: >-
      SELECT COALESCE(region, 'Total') AS r,
      COALESCE(strftime(order_date, '%Y-%m'), 'Total') AS c,
      SUM(revenue) AS v,
      GROUPING(region) = 1 AS r_total,
      GROUPING(strftime(order_date, '%Y-%m')) = 1 AS c_total
      FROM sales WHERE {{filters:sales}}
      GROUP BY GROUPING SETS (
        (region, strftime(order_date, '%Y-%m')),
        (region),
        (strftime(order_date, '%Y-%m')),
        ()
      )
      ORDER BY r_total, r, c_total, c
  - type: table
    title: Sales rows
    source: sales
    columns: [order_date, region, channel, revenue]
  - type: text
    title: Note
    markdown: "Twelve **rows** of sales."
`;

test("--offline: with every non-file: request blocked, every tile renders; on the alternative engine the KPI renders", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outputs-offline-"));
  try {
    for (const f of ["sales.parquet", "targets.xlsx"]) fs.copyFileSync(path.join(root, "fixtures/hand", f), path.join(dir, f));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), ALL_TILES);
    const html = path.join(dir, "offline.html");
    expect(build(["dashboard.yaml", "--offline", "--out", html], dir)).toMatch(/\(\d+(\.\d+)? MB\)/); // the size is reported

    const network = [];
    // Every request that leaves the file is blocked and recorded.
    await page.route(
      target => !target.href.startsWith("file:"),
      route => {
        network.push(route.request().url());
        return route.abort();
      },
    );
    const errors = await open(page, pathToFileURL(html).href);

    await expect(tile(page, "Revenue").getByText("$2,260.50", { exact: true })).toBeVisible();
    const chart = tile(page, "Revenue by region");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    await expect.poll(() => painted(chart)).toBe(true);
    const pivot = tile(page, "Region × month");
    await expect(pivot.getByRole("row", { name: /^EU/ }).getByRole("cell").nth(1)).toHaveText("$300.00");
    // The comparison chart and the channel chart carry their series in the accessible description (spec 0001 acceptance 1).
    const bars = tile(page, "Revenue vs target by region");
    await expect.poll(() => painted(bars)).toBe(true);
    await expect(bars.getByRole("img")).toHaveAttribute("aria-label", /representing revenue\..*for EU is 0, 850,.*for US is 1, 1410\.5\..*representing target\..*for EU is 0, 800,.*for US is/s);
    await expect(tile(page, "Revenue by channel").getByRole("img")).toHaveAttribute("aria-label", /for Online is 0, 1020,.*for Retail is 1, 1240\.5\./s);
    const table = tile(page, "Sales rows");
    await expect(table).toContainText("12 rows (filtered)");
    await expect(table.locator('[role="row"][aria-rowindex="2"]').getByRole("gridcell").first()).toHaveText("2025-01-05");
    await expect(tile(page, "Note").locator("strong")).toHaveText("rows");

    // Filters still run in the inlined engine; Explore then opens on the EU rows (six in the README).
    await pivot.getByRole("button", { name: "EU", exact: true }).click();
    await expect(tile(page, "Revenue").getByText("$850.00", { exact: true })).toBeVisible();
    // Download (spec 0012 §1): the table's rows under the EU filter, as CSV and as Excel; the Excel extension comes from the file.
    for (const format of ["csv", "xlsx"]) {
      const downloaded = page.waitForEvent("download", { timeout: 20000 });
      await page.getByRole("combobox", { name: "Download Sales rows" }).selectOption(format);
      downloaded.catch(() => {});
      await expect.poll(async () => (await page.getByRole("alert").allTextContents()).join("|"), { timeout: 30000 }).toBe("");
      const file = await downloaded.catch(async e => { throw new Error(`${format}: ${e.message.split("\n")[0]} alerts=${await page.getByRole("alert").allTextContents()} errors=${errors}`); });
      expect(file.suggestedFilename()).toBe(`Offline hand - Sales rows.${format}`);
      const saved = path.join(dir, file.suggestedFilename());
      await file.saveAs(saved);
      const bytes = fs.readFileSync(saved);
      if (format === "csv") expect(bytes.toString().trim().split("\n")).toHaveLength(7); // header and the six EU rows
      else expect(bytes.subarray(0, 2).toString()).toBe("PK"); // a zip, as an xlsx is
    }

    await page.getByRole("button", { name: "Explore" }).click();
    const viewer = page.locator("perspective-viewer");
    await expect(viewer).toBeVisible();
    await expect.poll(() => viewer.evaluate(async el => (await el.getView()).num_rows())).toBe(6);

    expect(network).toEqual([]); // nothing outside the file was even requested
    expect(errors).toEqual([]);

    // Explore off, on the alternative engine: the engine module imports apache-arrow whatever the config says, so Arrow must
    // still be inlined, and Haybarn reads its snapshot through the Parquet extension the page inlines instead of its CDN.
    fs.writeFileSync(path.join(dir, "plain.yaml"), `${ALL_TILES}explore: false\nengine: haybarn\n`);
    const plain = path.join(dir, "offline-plain.html");
    build(["plain.yaml", "--offline", "--out", plain], dir);
    const plainErrors = await open(page, pathToFileURL(plain).href);
    await expect(tile(page, "Revenue").getByText("$2,260.50", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore" })).toHaveCount(0);
    expect(network).toEqual([]);
    expect(plainErrors).toEqual([]);

  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("--split served by http.server shows the acceptance 1 values: totals, EU click, channel Online, Reset", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outputs-split-"));
  let server;
  try {
    build(["fixtures/hand/acceptance.yaml"]); // the default build: fixtures/hand/dist/hand-acceptance.html
    const folder = path.join(dir, "hand-acceptance");
    build(["fixtures/hand/acceptance.yaml", "--split", "--out", folder]);
    expect(fs.readdirSync(folder).sort()).toEqual(["index.html", "sales.parquet", "targets.parquet"]); // one Parquet per snapshot table

    // The default build over file:// is the reference.
    const referenceErrors = await open(page, pathToFileURL(path.join(root, "fixtures/hand/dist/hand-acceptance.html")).href);
    const reference = await shown(page);
    expect(reference.kpi).toBe("$2,260.50");
    expect(reference.pivot).toContain("$300.00"); // EU × 2025-02
    expect(reference.rows).toBe("Sales rows · 12 rows (filtered)");
    expect(referenceErrors).toEqual([]);

    const port = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
    server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", folder], { stdio: "ignore" });
    const origin = `http://127.0.0.1:${port}`;
    await expect
      .poll(() => fetch(`${origin}/index.html`).then(r => r.ok, () => false), { timeout: 30_000 })
      .toBe(true);

    const requests = [];
    page.on("request", request => requests.push(request.url()));
    const errors = await open(page, `${origin}/index.html`);
    expect(await shown(page)).toEqual(reference);
    expect(requests).toContain(`${origin}/sales.parquet`); // the snapshot is fetched relative to the page
    // Acceptance 1 on the split page; values from fixtures/hand/README.md.
    const kpi = amount => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
    const bars = tile(page, "Revenue vs target by region").getByRole("img");
    const pivotRow = region => tile(page, "Region × month").getByRole("row", { name: new RegExp(`^${region}`) });
    await expect.poll(() => painted(tile(page, "Revenue vs target by region"))).toBe(true);
    await expect(bars).toHaveAttribute("aria-label", /representing revenue\..*for EU is 0, 850,.*for US is 1, 1410\.5\..*representing target\..*for EU is 0, 800,.*for US is 1, 1500\./s);
    const chart = tile(page, "Revenue vs target by region");
    const at = await bars.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const box = node.getBoundingClientRect();
      const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, ["EU", 400]);
      return { x: box.x + x, y: box.y + y };
    });
    await chart.scrollIntoViewIfNeeded();
    await page.mouse.click(at.x - 20, at.y); // the EU revenue bar (target bar sits to its right)
    await kpi("$850.00");
    await expect(pivotRow("EU").getByRole("cell").nth(1)).toHaveText("$300.00");
    await expect(pivotRow("US")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Sales rows" })).toContainText("6 rows (filtered)");
    await expect(bars).toHaveAttribute("aria-label", /representing revenue\..*for EU is 0, 850.*representing target\..*for EU is 0, 800/s);
    await setFilter(page, "channel", "Online");
    await kpi("$360.00");
    await expect(bars).toHaveAttribute("aria-label", /representing target\..*for EU is 0, 800,.*for US is 1, 1500\./s);
    await page.getByRole("button", { name: "Reset" }).click();
    await kpi("$2,260.50");
    await expect(pivotRow("US")).toHaveCount(1);
    await expect(page.getByRole("group", { name: "Sales rows" })).toContainText("12 rows (filtered)");
    expect(errors).toEqual([]);
  } finally {
    server?.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
