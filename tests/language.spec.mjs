// Spec 0018 §5 and acceptance 7, plan 0018 T5: the page's own words in the locale's language. The hand sales fixture over
// file://. Values: fixtures/hand/README.md (revenue 2,260.50).
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid", "report", "explorer"];
const body = `sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
date: {col: order_date, default: all}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: echarts
    preset: bar
    title: By region
    click: region
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: table
    title: Rows
    source: sales
    columns: [order_date, region, revenue]
`;
const configs = {
  ...Object.fromEntries(DESIGNS.map(design => [`de-${design}`, `title: Umsatz\nname: umsatz\ndesign: ${design}\nlocale: de-DE\n${body}`])),
  "de-pages": `title: Seiten\nname: seiten\nlocale: de-DE\nsources:\n  numbers: {read: "range(60) t(id)"}\ntiles:\n  - {type: table, title: Zahlen, source: numbers, columns: [id]}\n`,
  "de-AT": `title: Umsatz\nname: umsatz\nlocale: de-AT\n${body}`,
  "fr-FR": `title: Ventes\nname: ventes\nlocale: fr-FR\n${body}`,
  labels: `title: Umsatz\nname: umsatz\nlocale: de-DE\nlabels: {reset: "Alles zurücksetzen"}\n${body}`,
  // 201 ids: more than the link carries (spec 0013 §4), so the panel names the dimension and its count.
  many: `title: Punkte
name: punkte
locale: de-DE
sources:
  points:
    read: "(SELECT 'p' || lpad(i::VARCHAR, 3, '0') AS id FROM range(201) t(i))"
dims:
  id: {col: id}
tiles:
  - type: kpi
    title: Points
    sql: "SELECT COUNT(*) AS value FROM points WHERE {{filters:points}}"
`,
};

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "language-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  for (const [name, text] of Object.entries(configs)) fs.writeFileSync(path.join(tmp, `${name}.yaml`), text);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(name) {
  const out = path.join(tmp, `${name}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
async function open(page, name) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(built(name));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) });

test("de-DE: default pagination and its controls speak German", async ({ page }) => {
  const errors = await open(page, "de-pages");
  const table = tile(page, "Zahlen");
  const rows = table.locator("table tbody tr");
  await expect(rows).toHaveCount(25);
  await expect(table).toContainText(/1\s*[–-]\s*25\s+von\s+60/i);
  await expect(table).toContainText(/Seite\s+1\s*\/\s*3/i);
  const previous = table.getByRole("button", { name: /vorherige|zurück/i });
  const next = table.getByRole("button", { name: /nächste|weiter/i });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(table).toContainText(/26\s*[–-]\s*50\s+von\s+60/i);
  await previous.click();
  await expect(table).toContainText(/1\s*[–-]\s*25\s+von\s+60/i);
  expect(errors).toEqual([]);
});

test("de-DE: the filter panel, header status, chart toolbar, Download and a filter round speak German; numbers are German", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, "de-classic-bi");
  await expect(page.locator("html")).toHaveAttribute("lang", "de-DE");
  await expect(tile(page, "Revenue").getByText("2.260,50 $", { exact: true })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Filter" });
  await expect(panel.getByRole("heading", { name: "Filter" })).toBeVisible();
  await expect(panel.getByLabel("Von", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Bis", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zurücksetzen", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^region Alle$/ })).toBeVisible();
  await expect(page.getByText("Stand", { exact: true })).toBeVisible();
  await expect(page.getByText("Zeitraum", { exact: true })).toBeVisible();
  // The chart toolbar and Download.
  await expect(tile(page, "By region").getByRole("button", { name: "Auswahl aufheben" })).toBeVisible();
  await expect(tile(page, "By region").getByRole("button", { name: "By region einklappen" })).toBeVisible();
  await expect(tile(page, "By region").getByRole("combobox", { name: "By region herunterladen" })).toHaveValue("");
  await expect(tile(page, "By region").getByRole("combobox", { name: "By region herunterladen" }).locator("option").first()).toHaveText("Download"); // the German word too; "Herunterladen" does not fit the select (spec 0005 acceptance 1 keeps its width)
  await expect(tile(page, "Rows")).toHaveAccessibleName(/^Rows · 12 Zeilen \(gefiltert\)$/);
  // A filter round's status sentence, and the chip's remove name.
  await page.getByRole("button", { name: /^region / }).click();
  await page.getByRole("listbox", { name: "region" }).getByRole("option", { name: "EU", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: "Filter angewendet: region EU." })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "region: EU entfernen" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("de-AT uses the German texts; fr-FR keeps English texts with French formats", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, "de-AT");
  await expect(page.getByRole("button", { name: "Zurücksetzen", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de-AT");
  await page.goto(built("fr-FR"));
  await expect(page.getByRole("button", { name: "Reset", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(tile(page, "Revenue").getByText(/^2\s?260,50\s\$US$/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("de-DE: past 200 values the note names the dimension and its count in German (review of #357)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, "many");
  await expect(tile(page, "Points").getByText("201", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^id / }).click();
  await page.getByRole("button", { name: "Alle auswählen", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Nicht im Link: id (201 Werte).", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("labels: one key changes one text", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, "labels");
  await expect(page.getByRole("button", { name: "Alles zurücksetzen", exact: true })).toBeVisible();
  await expect(page.getByLabel("Von", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const design of DESIGNS) {
  test(`de ${design}: 320 px with doubled text has no horizontal scroll, also with the filters open`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }));
    const errors = await open(page, `de-${design}`);
    await expect(tile(page, "Revenue").getByText("2.260,50 $", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const disclosure = page.getByRole("button", { name: /^Filter( \(\d+\))?$/ }); // the disclosure, not "Filter einklappen"
    if (await disclosure.isVisible()) await disclosure.click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
  });
}
