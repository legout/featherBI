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
