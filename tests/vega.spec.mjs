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

const root = fileURLToPath(new URL("..", import.meta.url));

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
    await expect(daily.locator(".mark-rect.role-brush, svg").first()).toBeVisible();
    const tick = async name => { const box = await daily.locator("g.role-axis-label text", { hasText: name }).first().boundingBox(); return box.x + box.width / 2; };
    const [feb, mar] = [await tick("February"), await tick("March")];
    const half = (mar - feb) / 56;
    const plot = await daily.locator("g.mark-line path").first().boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(feb + half, y);
    await page.mouse.down();
    await page.mouse.move((feb + mar) / 2, y, { steps: 5 });
    await page.mouse.move(mar - half, y, { steps: 5 });
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-01-05"); // nothing is applied before the release
    await page.mouse.up();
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
    expect((await daily.locator("svg").count())).toBe(1); // the same view: no second embed
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");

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

    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("`data` in a vega spec is refused naming the tile", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-error-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(
      path.join(dir, "dashboard.yaml"),
      `title: Bad vega
name: bad-vega
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
tiles:
  - type: vega
    id: bad
    title: Bad vega
    sql: "SELECT region AS r FROM sales WHERE {{filters:sales}}"
    spec:
      data: {values: []}
      mark: bar
      encoding: {x: {field: r, type: nominal}}
`,
    );
    const build = () => execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "x.html")]), { cwd: dir, stdio: "pipe" });
    expect(build).toThrow(/tile "bad".*`spec` must not set `data`/s);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a vega `select` naming an encoding the spec lacks is refused naming the tile and role", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-select-error-"));
  try {
    for (const file of ["make.sql"]) fs.copyFileSync(path.join(root, "examples/selection", file), path.join(dir, file));
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Bad select
name: bad-select
sources:
  orders: {read: "read_parquet('orders.parquet')"}
dims:
  channel: {col: channel}
tiles:
  - type: vega
    id: bad
    title: Bad select
    select: {color: channel}
    sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
    spec:
      mark: bar
      encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}
`);
    const build = () => execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "x.html")]), { cwd: dir, stdio: "pipe" });
    expect(build).toThrow(/tile "bad".*role "color": the spec has no `color` encoding with a `field`/s);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
