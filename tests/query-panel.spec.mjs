// Spec 0012 §2: the query panel on a dashboard with only a KPI and a table (it needs no chart tile of its own).
import { execFileSync } from "node:child_process";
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
    await expect(page.locator("script[src*='gridjs'], link[href*='gridjs']")).toHaveCount(0); // nothing of the panel before it opens

    await page.getByRole("button", { name: "Query" }).click();
    const panel = page.getByRole("dialog", { name: "Query" });
    const editor = panel.getByRole("textbox", { name: "SQL statement" });
    await expect(panel.locator("tbody tr")).toHaveCount(12); // the first statement: the 12 rows

    // Completion after a dot: orders.ch offers channel.
    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("SELECT orders.ch");
    const option = page.locator(".cm-tooltip-autocomplete").getByText("channel", { exact: true });
    await expect(option).toBeVisible();
    await option.click();
    await page.keyboard.type(", SUM(revenue) AS total FROM orders GROUP BY 1");
    await expect(editor).toHaveText("SELECT orders.channel, SUM(revenue) AS total FROM orders GROUP BY 1");
    await page.keyboard.press("Control+Enter");
    await expect(panel.locator("tbody tr")).toHaveText(["Online1,020.00", "Retail1,240.50"]);

    // The chart view: a canvas, drawn from the same rows.
    await panel.getByRole("button", { name: "Chart", exact: true }).click();
    await expect(panel.locator("canvas")).toHaveCount(1);
    const box = await panel.locator("canvas").boundingBox(); // a zero-height canvas is a chart nobody can see (#282)
    expect(box.height).toBeGreaterThan(100);
    expect(box.width).toBeGreaterThan(100);
    await panel.getByRole("button", { name: "Table", exact: true }).click();

    // A placeholder runs under the page's filters, and the line says so.
    await panel.getByRole("button", { name: "Close" }).click();
    await setFilter(page, "region", "EU");
    await page.getByRole("button", { name: "Query" }).click();
    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("SELECT region, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1;");
    await page.keyboard.press("Control+Enter");
    await expect(panel.locator("tbody tr")).toHaveText(["EU850.00"]);
    await expect(panel.getByText("Runs with the page's filters on orders.")).toBeVisible();

    // A failed statement shows the engine's message and keeps the last result.
    await page.keyboard.press("Control+A");
    await page.keyboard.type("SELEC nothing");
    await page.keyboard.press("Control+Enter");
    await expect(panel.getByRole("alert")).toContainText("syntax error");
    await expect(panel.locator("tbody tr")).toHaveText(["EU850.00"]);

    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
