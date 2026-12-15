// Spec 0019 §8. The hand totals are independent of the live readers.
import { expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";
import { lake } from "./lake.mjs";

const tile = (page, name) => page.getByRole("group", { name, exact: true });
const total = (page, name) => tile(page, name).locator(".stat-value");
const fixed = { read: "(SELECT 42 AS revenue)" };

async function build({ dir }, sources, dims = { region: { col: "region" } }, ...args) {
  const tiles = Object.keys(sources).map(name => ({
    type: "kpi", title: name, format: "currency", sql: `SELECT sum(revenue) AS value FROM "${name}" WHERE {{filters:${name}}}`,
  }));
  const config = { title: "Sales", sources, dims, show_sql: true, tiles };
  fs.writeFileSync(path.join(dir, "page.yaml"), JSON.stringify(config));
  await promisify(execFile)(cliCommand, cliArgs(["build", "page.yaml", "--out", "page.html", ...args]), { cwd: dir });
  return pathToFileURL(path.join(dir, "page.html")).href;
}

let server;
test.beforeEach(async () => { server = await lake(); });
test.afterEach(() => server?.close());

test("live views from file:// filter on the lake and supply Query @firefox", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  const { url } = server;
  const sources = {
    sales: { live: { parquet: `${url}/sales.parquet` } },
    orders: { live: { ducklake: `${url}/web.ducklake`, table: "sales" } },
    events: { live: { iceberg: `${url}/ice` } },
  };
  await page.goto(await build(server, sources));
  for (const name of Object.keys(sources)) await expect(total(page, name)).toHaveText("$2,260.50");
  await expect(page.getByText("Live", { exact: true }).first()).toBeVisible();
  await setFilter(page, "region", "EU");
  for (const name of Object.keys(sources)) await expect(total(page, name)).toHaveText("$850.00");
  await tile(page, "orders").getByRole("button", { name: "SQL" }).click();
  await expect(tile(page, "orders").getByRole("region", { name: "SQL" })).toContainText(`"region" = 'EU'`);
  await page.getByRole("button", { name: "Query", exact: true }).click();
  await expect(page.locator(".gridjs-tbody tr")).toHaveCount(12);
  expect(errors).toEqual([]);
});

test("reload reads the new file and reports a changed contract without losing the snapshot", async ({ page }) => {
  const { dir, url, sql } = server;
  const href = await build(server, { sales: { live: { parquet: `${url}/sales.parquet` } }, fixed });
  sql("COPY (FROM 'sales.parquet' WHERE region='EU') TO 'eu.parquet'");
  fs.renameSync(path.join(dir, "eu.parquet"), path.join(dir, "sales.parquet"));
  await page.goto(href);
  await expect(total(page, "sales")).toHaveText("$850.00");
  sql("COPY (SELECT 1 AS id) TO 'sales.parquet'");
  await page.reload();
  await expect(total(page, "fixed")).toHaveText("$42.00");
  await expect(page.getByRole("alert")).toHaveText(/sales.*order_date/i);
  await expect(tile(page, "sales")).toContainText("Not read");
});

test("a readable DuckLake catalog with denied data fails once even without filter scans", async ({ page }) => {
  const { dir, url, failures } = server;
  const href = await build(server, { orders: { live: { ducklake: `${url}/web.ducklake`, table: "sales" } }, fixed }, {});
  const file = fs.readdirSync(path.join(dir, "data"), { recursive: true }).find(f => f.endsWith(".parquet"));
  failures.set(`/data/${file}`, 403);
  await page.goto(href);
  await expect(total(page, "fixed")).toHaveText("$42.00");
  await expect(page.getByRole("alert")).toHaveText(/orders.*403/i);
  await expect(tile(page, "orders")).toContainText("Not read");
  await expect(page.getByText("Not read", { exact: true })).toHaveCount(2); // status and KPI
});

test("one alert per failed source; a snapshot remains usable", async ({ page }) => {
  const { url, failures } = server;
  const source = key => ({ live: { parquet: `${url}/sales.parquet?${key}` } });
  const href = await build(server, { blocked: source("a"), denied: source("b"), missing: source("c"), fixed });
  failures.set("/sales.parquet?a", "cors");
  failures.set("/sales.parquet?b", 403);
  failures.set("/sales.parquet?c", 404);
  await page.goto(href);
  await expect(total(page, "fixed")).toHaveText("$42.00");
  const alerts = page.getByRole("alert");
  await expect(alerts).toHaveCount(3);
  for (const re of [/blocked.*CORS/i, /denied.*403/i, /missing.*404/i]) await expect(alerts.filter({ hasText: re })).toHaveCount(1);
});
