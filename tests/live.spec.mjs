// Spec 0019 §8. The hand totals are independent of the live readers.
import { expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";
import { delta, lake } from "./lake.mjs";

const tile = (page, name) => page.getByRole("group", { name, exact: true });
const total = (page, name) => tile(page, name).locator(".stat-value");
const fixed = { read: "(SELECT 42 AS revenue)" };

async function build({ dir }, sources, dims = { region: { col: "region" } }, ...args) {
  const tiles = Object.keys(sources).map(name => ({
    type: "kpi", title: name, format: "currency", sql: `SELECT sum(revenue) AS value FROM "${name}" WHERE {{filters:${name}}}`,
  }));
  return buildPage(dir, { title: "Sales", sources, dims, show_sql: true, tiles }, ...args);
}

async function buildPage(dir, config, ...args) {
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
  await expect(page.getByRole("region", { name: "Query" }).locator("tbody tr")).toHaveCount(12);
  expect(errors).toEqual([]);
});

test("a live Parquet source table pages the twelve sales rows", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  const { dir, url } = server;
  const config = {
    title: "Live table", sources: { sales: { live: { parquet: `${url}/sales.parquet?sig=REVIEWONLY` } } }, // a signed link
    tiles: [{ type: "table", title: "Sales rows", source: "sales", columns: ["order_date", "region", "channel", "revenue"], page_size: 5 }],
  };
  await page.goto(await buildPage(dir, config));
  const table = page.getByRole("group", { name: /^Sales rows( ·|$)/ });
  await expect(table.locator("table tbody tr")).toHaveCount(5);
  await expect(table).toContainText(/1\s*[–-]\s*5\s+of\s+12/);
  await table.getByRole("button", { name: /next/i }).click();
  await expect(table).toContainText(/6\s*[–-]\s*10\s+of\s+12/);
  await table.getByRole("button", { name: /next/i }).click();
  await expect(table.locator("table tbody tr")).toHaveCount(2);
  expect(errors).toEqual([]);
  // #437: the source fails after it was loaded. Whatever the engine then says, on a sort, a page and in the Query panel,
  // the page shows it without the source's address and its signature; the rest of the engine's line stays, and the
  // console keeps the whole error.
  const { failures } = server;
  const secret = /REVIEWONLY|127\.0\.0\.1|sales\.parquet|sig=/;
  const shown = () => page.evaluate(() => document.body.innerText + [...document.querySelectorAll("[title], [aria-label]")].map(node => `${node.title} ${node.ariaLabel}`).join(" "));
  expect(await shown()).not.toMatch(secret);
  const failed = async () => {
    await expect(table.getByRole("alert")).toHaveText(/^Tile “Sales rows” could not be computed\. .* Error: .*…/);
    expect(await shown()).not.toMatch(secret);
  };
  failures.set("/sales.parquet?sig=REVIEWONLY", 503);
  await table.getByRole("columnheader", { name: /revenue/i }).getByRole("button", { name: "revenue", exact: true }).click();
  await failed();
  await table.getByRole("button", { name: /previous/i }).click();
  await failed();
  await page.getByRole("button", { name: "Query", exact: true }).click();
  await expect(page.getByRole("region", { name: "Query" }).getByRole("alert")).toHaveText(/Error: .*…/);
  expect(await shown()).not.toMatch(secret);
  expect(errors.join("\n")).toContain("sales.parquet?sig=REVIEWONLY");
  // The source answers again: the next sort shows the rows and takes the message away.
  failures.delete("/sales.parquet?sig=REVIEWONLY");
  await table.getByRole("columnheader", { name: /revenue/i }).getByRole("button", { name: "revenue", exact: true }).click();
  await expect(table.locator("table tbody tr")).not.toHaveCount(0);
  await expect(table.getByRole("alert")).toHaveCount(0);
});

test("Delta applies the delete after the checkpoint, then isolates protocol and log failures", async ({ page }) => {
  const { url, sql, failures } = server;
  const { checkpoint, commit, first } = delta(server);
  const sources = { sales: { live: { delta: `${url}/logs` } }, fixed };
  const errors = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  for (const withCheckpoint of [false, true]) {
    if (withCheckpoint) {
      checkpoint();
      failures.set("/logs/_delta_log/00000000000000000000.json", 403); // no need for pre-checkpoint history
    }
    const [truth] = JSON.parse(sql("SELECT count(*) AS n, sum(revenue) AS total FROM delta_scan('logs')"));
    expect(truth).toEqual({ n: 8, total: "1100.00" });
    failures.set(`/logs/${first}`, 403); // not active
    await page.goto(await build(server, sources));
    await expect(total(page, "sales")).toHaveText("$1,100.00");
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await page.getByRole("textbox", { name: "SQL statement" }).click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText("SELECT * FROM sales");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByRole("region", { name: "Query" }).locator("tbody tr")).toHaveCount(8);
  }
  expect(errors).toEqual([]);
  const failed = async reason => {
    await page.reload();
    await expect(total(page, "fixed")).toHaveText("$42.00");
    await expect(page.getByRole("alert")).toHaveText(reason);
    await expect(tile(page, "sales")).toContainText("Not read");
    await expect(build(server, sources)).rejects.toThrow(reason);
  };
  for (const [file, status] of [["_last_checkpoint", 403], ["00000000000000000001.checkpoint.parquet", 404], ["00000000000000000002.json", 403]]) {
    failures.set(`/logs/_delta_log/${file}`, status);
    await failed(new RegExp(`sales.*${status}`));
    failures.clear();
  }
  failures.set("/logs/eu.parquet", 403);
  await failed(/sales.*403/);
  failures.clear();
  for (const feature of ["deletionVectors", "columnMapping", "futureReader"]) {
    commit(3, { protocol: { minReaderVersion: 3, minWriterVersion: 7, readerFeatures: [feature] } });
    await failed(new RegExp(`sales.*${feature}`));
  }
});

test("Delta metadata adds a typed column without writing files and survives the final removal", async ({ page }) => {
  const { dir, url, sql } = server;
  const { checkpoint, commit } = delta(server);
  checkpoint();
  const version0 = path.join(dir, "logs/_delta_log/00000000000000000000.json");
  const { metaData } = fs.readFileSync(version0, "utf8").trim().split("\n").map(JSON.parse).find(a => a.metaData);
  const schema = JSON.parse(metaData.schemaString);
  schema.fields.push({ name: "note", type: "string", nullable: true, metadata: {} });
  commit(3, { metaData: { ...metaData, schemaString: JSON.stringify(schema) } });
  const statement = "SELECT count(*) FILTER (WHERE note IS NULL AND typeof(note) = 'VARCHAR') AS value";
  const config = {
    title: "Sales", sources: { sales: { live: { delta: `${url}/logs` } } },
    tiles: [{ type: "kpi", title: "Missing notes", sql: statement + " FROM sales" }],
  };
  for (const count of [8, 0]) {
    if (!count) commit(4, ...["eu.parquet", "extra.parquet"].map(path => ({ remove: { path, deletionTimestamp: Date.now(), dataChange: true } })));
    expect(JSON.parse(sql(statement + " FROM delta_scan('logs')"))).toEqual([{ value: count }]);
    await page.goto(await buildPage(dir, config));
    await expect(total(page, "Missing notes")).toHaveText(String(count));
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("--offline inlines only the needed extensions and still reads the lake", async ({ page }) => {
  const { dir, url, sql } = server;
  const requests = new Set();
  page.on("request", request => {
    if (/^https?:/.test(request.url())) requests.add(new URL(request.url()).origin);
  });
  const extensions = () => page.evaluate(() => {
    const { engine } = JSON.parse(document.getElementById("dashboard").textContent);
    return Object.entries({ ...engine.extensions, ...engine.later })
      .map(([name, entry]) => entry.data?.startsWith("data:application/wasm;base64,") ? name : "external").sort();
  });
  await build(server, { fixed }, {}, "--offline");
  const control = path.join(dir, "snapshot.html");
  fs.renameSync(path.join(dir, "page.html"), control);
  await page.goto(pathToFileURL(control).href);
  await expect(total(page, "fixed")).toHaveText("$42.00");
  expect(await extensions()).toEqual(["excel", "parquet"]);
  expect(requests.size).toBe(0);

  const href = await build(server, { sales: { live: { parquet: `${url}/sales.parquet` } }, fixed }, {}, "--offline");
  sql("COPY (FROM 'sales.parquet' WHERE region='EU') TO 'eu.parquet'");
  fs.renameSync(path.join(dir, "eu.parquet"), path.join(dir, "sales.parquet"));
  await page.goto(href);
  await expect(total(page, "sales")).toHaveText("$850.00");
  expect(await extensions()).toEqual(["excel", "httpfs", "parquet"]);
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText(/sales.*network.*CORS/i);
  await expect(tile(page, "sales")).toContainText("Not read");
  await expect(total(page, "fixed")).toHaveText("$42.00");
  expect([...requests]).toEqual([url]);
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

test("a DuckLake attachment must not turn a blocked Parquet request into a 404", async ({ page }) => {
  const { url, failures } = server;
  const href = await build(server, {
    orders: { live: { ducklake: `${url}/web.ducklake`, table: "sales" } },
    sales: { live: { parquet: `${url}/sales.parquet` } }, fixed,
  });
  failures.set("/sales.parquet", "cors");
  await page.goto(href);
  await expect(total(page, "fixed")).toHaveText("$42.00");
  await expect(total(page, "orders")).toHaveText("$2,260.50");
  await expect(tile(page, "sales")).toContainText("Not read");
  await expect(page.getByRole("alert")).toHaveText(/sales.*network.*CORS/i);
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
