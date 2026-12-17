// Spec 0018 §4 and acceptance 6, plan 0018 T4: shown SQL. The hand sales fixture over file://. Values:
// fixtures/hand/README.md (revenue 2,260.50; EU 850.00).
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const tiles = `tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: kpi
    title: Orders
    show_sql: false
    sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"
  - type: echarts
    preset: bar
    title: By region
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: text
    title: Summary
    values:
      rev: {sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency}
      rows: {sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"}
    markdown: "Revenue {{value:rev}} over {{value:rows}} rows."
  - type: control
    title: Inputs
    controls: [channel]
`;
const head = `title: Hand SQL
name: hand-sql
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
  channel: {col: channel}
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "show-sql-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.writeFileSync(path.join(tmp, "on.yaml"), `${head}show_sql: true\n${tiles}`);
  fs.writeFileSync(path.join(tmp, "off.yaml"), `${head}${tiles}`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(name, ...args) {
  const out = path.join(tmp, `${name}${args.length ? "-plain" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const entry = (page, title) => tile(page, title).getByRole("button", { name: "SQL", exact: true });

test.use({ viewport: { width: 1440, height: 900 } });

test("show_sql: the Revenue entry shows the statement as it ran, Copy copies it, Escape closes it and returns the focus", async ({ page, context, browserName }) => {
  const errors = watch(page);
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(built("on"));
  await expect(tile(page, "Revenue").getByText("$2,260.50", { exact: true })).toBeVisible();
  await setFilter(page, "region", "EU");
  await expect(tile(page, "Revenue").getByText("$850.00", { exact: true })).toBeVisible();
  await entry(page, "Revenue").click();
  await expect(entry(page, "Revenue")).toHaveAttribute("aria-expanded", "true");
  const panel = tile(page, "Revenue").getByRole("region", { name: "SQL" });
  const expected = `SELECT SUM(revenue) AS value FROM sales WHERE "region" = 'EU'`;
  await expect(panel.locator("pre")).toHaveText(expected);
  await panel.getByRole("button", { name: "Copy SQL" }).click();
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await panel.locator("pre").focus();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(entry(page, "Revenue")).toBeFocused();
  // Escape right after opening, with the focus still on the entry, closes it too.
  await entry(page, "Revenue").press("Enter");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(entry(page, "Revenue")).toBeFocused();
  // The entry again closes an open panel too.
  await entry(page, "Revenue").click();
  await expect(panel).toBeVisible();
  await entry(page, "Revenue").click();
  await expect(panel).toBeHidden();
  // A tile with show_sql: false has none; a control tile has none; a chart has its entry beside Download.
  await expect(entry(page, "Orders")).toHaveCount(0);
  await expect(entry(page, "Inputs")).toHaveCount(0);
  await expect(entry(page, "By region")).toBeVisible();
  // A text tile lists each `values` query, by name.
  await entry(page, "Summary").click();
  const text = tile(page, "Summary").getByRole("region", { name: "SQL" });
  await expect(text.locator("pre")).toHaveText([`SELECT SUM(revenue) AS value FROM sales WHERE "region" = 'EU'`, `SELECT COUNT(*) AS value FROM sales WHERE "region" = 'EU'`]);
  await expect(text.getByRole("button", { name: "Copy rev" })).toBeVisible();
  await expect(text.getByRole("button", { name: "Copy rows" })).toBeVisible();
  // A collapsed tile remembers whether its SQL panel was open; expanding never opens a previously closed panel.
  const summary = tile(page, "Summary");
  await summary.getByRole("button", { name: "Collapse Summary" }).click();
  await expect(text).toBeHidden();
  await summary.getByRole("button", { name: "Expand Summary" }).click();
  await expect(text).toBeVisible();
  await entry(page, "Summary").click();
  await summary.getByRole("button", { name: "Collapse Summary" }).click();
  await summary.getByRole("button", { name: "Expand Summary" }).click();
  await expect(text).toBeHidden();
  expect(errors).toEqual([]);
});

test("without show_sql no tile has a SQL entry or a SQL panel", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("off"));
  await expect(tile(page, "Revenue").getByText("$2,260.50", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "SQL", exact: true })).toHaveCount(0);
  await expect(page.locator("[id$='-sql']")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("shell v7: the plain shell gets the statements through the handle's sql slot", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("on", "--shell", `${root}tests/fixtures/plain-shell.js`));
  await expect(page.getByText("Plain shell", { exact: true })).toBeVisible();
  await expect(tile(page, "Revenue").locator("pre")).toHaveText("SELECT SUM(revenue) AS value FROM sales WHERE TRUE");
  await expect(tile(page, "Orders").locator("pre")).toHaveCount(0);
  expect(errors).toEqual([]);
});
