// Spec 0018 §3 and acceptance 5, plan 0018 T3: values in a text tile. The hand sales fixture over file://. Values:
// fixtures/hand/README.md (revenue 2,260.50; EU 850.00); growth 10 % → "10.0 %".
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = `title: Hand values
name: hand-values
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
date: {col: order_date, default: all}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
tiles:
  - type: text
    title: Summary
    values:
      rev: {sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency}
      grow: {sql: "SELECT {{param:growth}} AS value", format: {decimals: 1, unit: "%"}}
      none: {sql: "SELECT NULL::DOUBLE AS value"}
      word: {sql: "SELECT '**x**' AS value"}
      risky: {sql: "SELECT CASE WHEN {{param:growth}} = 50 THEN error('boom') ELSE 1 END AS value"}
    markdown: "Revenue: **{{value:rev}}**. Planned growth {{value:grow}}. Missing {{value:none}}. Word {{value:word}}. Risky {{value:risky}}."
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "values-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.writeFileSync(path.join(tmp, "values.yaml"), config);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(...args) {
  const out = path.join(tmp, `values${args.length ? "-x" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", "values.yaml", "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
const summary = page => page.getByRole("group", { name: "Summary", exact: true });
const growth = page => page.getByRole("spinbutton", { name: "Growth", exact: true });

test.use({ viewport: { width: 1440, height: 900 } });

test("a text tile shows its values as text, follows the filters and parameters, and shows – for NULL and a failed query", async ({ page }) => {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(built());
  const text = summary(page).locator("p");
  await expect(text).toHaveText("Revenue: $2,260.50. Planned growth 10.0 %. Missing –. Word **x**. Risky 1.");
  await expect(summary(page).locator("strong")).toHaveText("$2,260.50"); // the bold around the placeholder stays
  await expect(summary(page).locator("strong")).toHaveCount(1); // a value that looks like Markdown is literal
  await setFilter(page, "region", "EU");
  await expect(text).toContainText("Revenue: $850.00.");
  await growth(page).fill("20");
  await growth(page).press("Tab");
  await expect(text).toContainText("Planned growth 20.0 %.");
  expect(errors).toEqual([]);
  // A failing value query: the tile's error, and – in its place; the other values stay.
  await growth(page).fill("50");
  await growth(page).press("Tab");
  await expect(text).toContainText("Planned growth 50.0 %.");
  await expect(text).toContainText("Risky –.");
  await expect(page.getByRole("alert").filter({ hasText: "Summary" })).toBeVisible();
  // Back to a working value: the error goes.
  await growth(page).fill("20");
  await growth(page).press("Tab");
  await expect(text).toContainText("Risky 1.");
  await expect(page.getByRole("alert").filter({ hasText: "Summary" })).toHaveCount(0);
});

test("a value shows … before its first result", async ({ page }) => {
  // Hold the engine's start, so the tile is painted before any query answers.
  await page.addInitScript(() => {
    const original = Worker;
    window.__release = null;
    const gate = new Promise(resolve => (window.__release = resolve));
    window.Worker = class extends original {
      postMessage(...args) {
        gate.then(() => super.postMessage(...args));
      }
    };
  });
  await page.goto(built());
  await expect(summary(page).locator("p")).toHaveText("Revenue: …. Planned growth …. Missing …. Word …. Risky ….");
  await page.evaluate(() => window.__release());
  await expect(summary(page).locator("p")).toContainText("Revenue: $2,260.50.");
});
