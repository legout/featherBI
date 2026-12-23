// Spec 0015 acceptance 1–6 (plan 0015 T2): a viewer opens their own files in a built page. Every expected figure is the
// hand arithmetic of fixtures/open/README.md (or, for the files written here, the sums in the comments), never a query result.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtures = path.join(root, "fixtures/open");
const WORKBOOKS = ["2026_07_Ofendaten.xlsx", "2026_08_Ofendaten.xlsx"];
const WEEKS = ["week_2026_29.csv", "week_2026_30.csv", "week_2026_31.csv", "week_2026_32.csv"];
// The fixture dashboard's own `read` of the raw workbook (fixtures/open/dashboard.yaml).
const EXCEL_READ = `(SELECT CASE WHEN datum ~ '^[0-9]+$' THEN DATE '1899-12-30' + datum::INTEGER ELSE STRPTIME(datum, '%d.%m.%Y')::DATE END AS datum, ofen, schicht, gas_m3::DOUBLE AS gas_m3 FROM read_xlsx({{file}}, sheet='Daten', range='A3:D99', header=true, all_varchar=true) WHERE try_cast(gas_m3 AS DOUBLE) IS NOT NULL)`;

// A scratch folder with the fixture files and a dashboard; `build` returns the page's URL.
async function scratch(use, files = [...WORKBOOKS, ...WEEKS]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-data-"));
  try {
    for (const file of files) fs.copyFileSync(path.join(fixtures, file), path.join(dir, file));
    const build = (yaml, ...flags) => {
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), yaml);
      execFileSync(cliCommand, cliArgs(["build", path.join(dir, "dashboard.yaml"), "--out", path.join(dir, "page.html"), ...flags]), { cwd: root, stdio: "pipe" });
      return pathToFileURL(path.join(dir, "page.html")).href;
    };
    await use(dir, build);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The workbook source `ofen`, sampled with July; `start` is `sample` or `empty`.
const excelDashboard = (start = "sample", extra = "") => `title: Ofendaten
name: ofendaten
sources:
  ofen:
    open: {sample: [2026_07_Ofendaten.xlsx], start: ${start}, label: Ofendaten, combine: "SELECT DISTINCT * FROM {{rows}}"}
    read: >-
      ${EXCEL_READ}
dims:
  ofen: {col: ofen}
date: {col: datum, default: all}
tiles:
  - {type: kpi, title: Gas gesamt, sql: "SELECT SUM(gas_m3) AS value FROM ofen WHERE {{filters:ofen}}"}
${extra}`;

const kpi = (page, title) => page.getByRole("group", { name: title, exact: true }).locator(".stat-value");
const chooser = (page, label) => page.locator(`input[type=file][aria-label="Open data: ${label}"]`);
const status = page => page.getByRole("list", { name: "Data status" }).or(page.locator('dl[aria-label="Data status"]'));

async function journey1(page, build, dir) {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(build(excelDashboard()));
  await expect(kpi(page, "Gas gesamt")).toHaveText("1,230"); // README: 2026_07 deduped
  await chooser(page, "Ofendaten").setInputFiles(path.join(dir, "2026_08_Ofendaten.xlsx"));
  await expect(kpi(page, "Gas gesamt")).toHaveText("1,260"); // README: 2026_08 deduped
  await expect(page.getByLabel("From")).toHaveValue("2026-08-04"); // August's first and last day (README)
  await expect(page.getByLabel("To")).toHaveValue("2026-08-06");
  await expect(status(page)).toContainText("Opened");
  await expect(status(page)).toContainText("2026_08_Ofendaten.xlsx");
  expect(errors).toEqual([]);
}

test("acceptance 1: the second workbook, opened alone, gives its own total, bounds and header", { tag: "@firefox" }, async ({ page }) =>
  scratch((dir, build) => journey1(page, build, dir)));

test("acceptance 2: four weekly CSVs opened together add up and count the repeated row once", async ({ page }) =>
  scratch(async (dir, build) => {
    await page.goto(build(`title: Wochen
name: wochen
sources:
  wochen:
    open: {sample: [week_2026_29.csv], label: Wochenberichte, combine: "SELECT DISTINCT * FROM {{rows}}"}
    read: (SELECT datum::DATE AS datum, ofen, schicht, gas_m3::DOUBLE AS gas_m3 FROM read_csv({{file}}))
date: {col: datum, default: all}
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas_m3) AS value FROM wochen WHERE {{filters:wochen}}"}
  - {type: kpi, title: Zeilen, sql: "SELECT COUNT(*) AS value FROM wochen WHERE {{filters:wochen}}"}
`));
    await expect(kpi(page, "Gas")).toHaveText("300"); // README: week 29
    await chooser(page, "Wochenberichte").setInputFiles(WEEKS.map(week => path.join(dir, week)));
    await expect(kpi(page, "Gas")).toHaveText("1,380"); // README: combined CSVs, deduped (1450 − the 70 repeated)
    await expect(kpi(page, "Zeilen")).toHaveText("12");
    await expect(status(page)).toContainText("4 files");
  }));

test("acceptance 3: a file that breaks the contract keeps the figures and says which file and column", async ({ page }) =>
  scratch(async (dir, build) => {
    fs.writeFileSync(path.join(dir, "no_gas.csv"), "datum,ofen,schicht\n2026-09-01,O1,früh\n");
    fs.writeFileSync(path.join(dir, "text_date.csv"), "datum,ofen,schicht,gas_m3\nnot a date,O1,früh,5.0\n2026-09-02,O1,früh,6.0\n");
    await page.goto(build(`title: Wochen
name: wochen
sources:
  wochen:
    open: {sample: [week_2026_29.csv], label: Wochenberichte}
    read: (SELECT * FROM read_csv({{file}}))
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas_m3) AS value FROM wochen"}
`));
    await expect(kpi(page, "Gas")).toHaveText("300"); // README: week 29
    await chooser(page, "Wochenberichte").setInputFiles(path.join(dir, "no_gas.csv"));
    await expect(page.getByRole("alert")).toHaveCount(1);
    await expect(page.getByRole("alert")).toContainText("no_gas.csv");
    await expect(page.getByRole("alert")).toContainText("column gas_m3 is missing");
    await expect(kpi(page, "Gas")).toHaveText("300");
    await chooser(page, "Wochenberichte").setInputFiles(path.join(dir, "text_date.csv"));
    await expect(page.getByRole("alert")).toHaveCount(2);
    await expect(page.getByRole("alert").filter({ hasText: "text_date.csv: column datum is VARCHAR, expected DATE" })).toHaveCount(1);
    await expect(kpi(page, "Gas")).toHaveText("300");
    // The button is usable again after a failure.
    await chooser(page, "Wochenberichte").setInputFiles(path.join(dir, "week_2026_30.csv"));
    await expect(kpi(page, "Gas")).toHaveText("330"); // README: week 30
  }));

test("acceptance 4: start empty shows no figure until data is opened, then the figures of acceptance 1", async ({ page }) =>
  scratch(async (dir, build) => {
    const table = `  - {type: table, title: Zeilen, source: ofen, columns: [datum, ofen, schicht, gas_m3]}
  - {type: kpi, title: Konstante, sql: "SELECT 1 AS value"}
  - {type: kpi, title: Verbund, sql: "SELECT COUNT(*) AS value FROM (SELECT 1 AS k) z, ofen o"}\n`;
    const url = build(excelDashboard("empty", table));
    await page.goto(url);
    await expect(kpi(page, "Gas gesamt")).toHaveText("–");
    await expect(page.getByRole("group", { name: "Gas gesamt", exact: true })).toContainText("Open data to see this tile.");
    await expect(page.getByRole("group", { name: "Zeilen", exact: true })).toContainText("Open data to see this tile.");
    await expect(page.getByRole("group", { name: "Verbund", exact: true })).toContainText("Open data to see this tile."); // a comma join waits like a CROSS JOIN
    await expect(kpi(page, "Konstante")).toHaveText("1"); // a tile of another source is not waiting
    await expect(page.getByRole("group", { name: "Konstante", exact: true })).not.toContainText("Open data to see this tile.");
    await chooser(page, "Ofendaten").setInputFiles(path.join(dir, "2026_08_Ofendaten.xlsx"));
    await expect(kpi(page, "Gas gesamt")).toHaveText("1,260");
    await expect(page.getByText("Open data to see this tile.")).toHaveCount(0);
    await expect(kpi(page, "Verbund")).toHaveText("12"); // one row of z times the 12 deduped August rows
    await expect(page.getByRole("group", { name: /^Zeilen/ })).toContainText("12 rows"); // README: 2026_08 deduped
  }));

test("acceptance 5: a selected value the opened file lacks leaves the selection; one both hold stays and filters", async ({ page }) =>
  scratch(async (dir, build) => {
    // Sample: O1 10 + O2 20 + O3 30; opened: O1 1 + O3 3 (no O2).
    fs.writeFileSync(path.join(dir, "sample.csv"), "datum,ofen,gas_m3\n2026-07-01,O1,10.0\n2026-07-01,O2,20.0\n2026-07-02,O3,30.0\n");
    fs.writeFileSync(path.join(dir, "next.csv"), "datum,ofen,gas_m3\n2026-08-01,O1,1.0\n2026-08-02,O3,3.0\n");
    await page.goto(build(`title: Ofen
name: ofen
sources:
  ofen:
    open: {sample: sample.csv, label: Ofen}
    read: (SELECT * FROM read_csv({{file}}))
dims:
  ofen: {col: ofen}
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas_m3) AS value FROM ofen WHERE {{filters:ofen}}"}
`));
    await setFilter(page, "ofen", "O1", "O2");
    await expect(kpi(page, "Gas")).toHaveText("30");
    await expect(page.getByRole("button", { name: "Remove ofen: O2" })).toBeVisible();
    await chooser(page, "Ofen").setInputFiles(path.join(dir, "next.csv"));
    await expect(kpi(page, "Gas")).toHaveText("1"); // only O1 is still selected
    await expect(page.getByRole("button", { name: "Remove ofen: O2" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove ofen: O1" })).toBeVisible();
    await expect(page.getByRole("listbox", { name: "ofen", includeHidden: true }).getByRole("option", { includeHidden: true })).toHaveText(["O1", "O3"]);
  }));

test("acceptance 6: an offline page opens the Excel fixture without a request", async ({ page }) =>
  scratch(async (dir, build) => {
    const requests = [];
    await page.route(target => !target.href.startsWith("file:"), route => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.goto(build(excelDashboard(), "--offline"));
    await expect(kpi(page, "Gas gesamt")).toHaveText("1,230");
    await chooser(page, "Ofendaten").setInputFiles(path.join(dir, "2026_08_Ofendaten.xlsx"));
    await expect(kpi(page, "Gas gesamt")).toHaveText("1,260");
    expect(requests).toEqual([]);
  }));

test("several openable sources: the header offers a menu by label", async ({ page }) =>
  scratch(async (dir, build) => {
    await page.goto(build(fs.readFileSync(path.join(fixtures, "dashboard.yaml"), "utf8")));
    await expect(kpi(page, "Gas gesamt")).toHaveText("2,490"); // README: combined workbooks, deduped
    await page.getByRole("button", { name: "Open data" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Ofendaten (Excel-Export)", "Wochenberichte (CSV)"]);
    await page.getByRole("menuitem", { name: "Wochenberichte (CSV)" }).click();
    await chooser(page, "Wochenberichte (CSV)").setInputFiles(WEEKS.slice(0, 2).map(week => path.join(dir, week)));
    await expect(page.getByRole("group", { name: /^Wochenberichte/ })).toContainText("6 rows"); // README: weeks 29 and 30, 3 + 3 rows
    await expect(kpi(page, "Gas gesamt")).toHaveText("2,490"); // the other source is untouched
  }));

test("the Open data control fits 320 px and has a visible focus ring", async ({ page }) =>
  scratch(async (dir, build) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(build(fs.readFileSync(path.join(fixtures, "dashboard.yaml"), "utf8").replace("Ofendaten (Excel-Export)", "Ofendaten der Produktionsanlagen (Excel-Export)")));
    await expect(kpi(page, "Gas gesamt")).toHaveText("2,490");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320); // ADR 0007 Floor: no horizontal scroll
    const button = page.getByRole("button", { name: "Open data" });
    await button.focus();
    expect(await button.evaluate(node => getComputedStyle(node).outlineStyle)).not.toBe("none");
    await button.click();
    await expect(page.getByRole("menuitem")).toHaveCount(2);
    const box = await page.getByRole("menuitem").first().boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await expect(page.getByRole("menuitem").first()).toContainText("Produktionsanlagen (Excel-Export)"); // wrapped, not clipped
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    // And at a desktop width.
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.keyboard.press("Escape");
    await button.click();
    const wide = await page.getByRole("menuitem").first().boundingBox();
    expect(wide.x + wide.width).toBeLessThanOrEqual(1280);
  }));

test("a file that passes the contract but breaks a filter keeps the old table and names the file", async ({ page }) =>
  scratch(async (dir, build) => {
    fs.writeFileSync(path.join(dir, "sample.csv"), "datum,gas\n2026-07-01,100.0\n2026-07-02,200.0\n");
    fs.writeFileSync(path.join(dir, "invalid-date.csv"), "datum,gas\nnot-a-date,999.0\n");
    await page.goto(build(`title: Gas
name: gas
sources:
  gas:
    open: {sample: sample.csv, label: Gas}
    read: (SELECT datum::VARCHAR AS datum, gas::DOUBLE AS gas FROM read_csv({{file}}, all_varchar=true))
date: {col: datum, default: all}
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas) AS value FROM gas WHERE {{filters:gas}}"}
  - {type: kpi, title: Zeilen, sql: "SELECT COUNT(*) AS value FROM gas"}
`));
    await expect(kpi(page, "Gas")).toHaveText("300"); // 100 + 200
    await chooser(page, "Gas").setInputFiles(path.join(dir, "invalid-date.csv"));
    await expect(page.getByRole("alert")).toHaveCount(1);
    await expect(page.getByRole("alert")).toContainText("invalid-date.csv");
    await expect(kpi(page, "Gas")).toHaveText("300");
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(kpi(page, "Gas")).toHaveText("300");
    await expect(kpi(page, "Zeilen")).toHaveText("2"); // the sample's two rows, not the invalid one
  }));

test("a DATE export fits a TIMESTAMP contract: lossless casts count, lossy ones do not", async ({ page }) =>
  scratch(async (dir, build) => {
    fs.writeFileSync(path.join(dir, "sample.csv"), "datum,gas\n2026-07-01 00:00:00,100.0\n2026-07-02 00:00:00,200.0\n");
    fs.writeFileSync(path.join(dir, "date-only.csv"), "datum,gas\n2026-08-01,400.0\n2026-08-02,500.0\n");
    fs.writeFileSync(path.join(dir, "text.csv"), "datum,gas\nsoon,1.0\n");
    await page.goto(build(`title: Gas
name: gas
sources:
  gas:
    open: {sample: sample.csv, label: Gas}
    read: (SELECT * FROM read_csv({{file}}))
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas) AS value FROM gas"}
`));
    await expect(kpi(page, "Gas")).toHaveText("300");
    await chooser(page, "Gas").setInputFiles(path.join(dir, "text.csv"));
    await expect(page.getByRole("alert").filter({ hasText: "text.csv: column datum is VARCHAR, expected TIMESTAMP" })).toHaveCount(1);
    await expect(kpi(page, "Gas")).toHaveText("300");
    await chooser(page, "Gas").setInputFiles(path.join(dir, "date-only.csv"));
    await expect(kpi(page, "Gas")).toHaveText("900"); // 400 + 500
  }));

test("range bounds follow the opened file: new limits show and a value inside them filters", async ({ page }) =>
  scratch(async (dir, build) => {
    fs.writeFileSync(path.join(dir, "sample.csv"), "gas\n100.0\n200.0\n");
    fs.writeFileSync(path.join(dir, "big.csv"), "gas\n400.0\n450.0\n500.0\n");
    await page.goto(build(`title: Gas
name: gas
sources:
  gas:
    open: {sample: sample.csv, label: Gas}
    read: (SELECT gas::DOUBLE AS gas FROM read_csv({{file}}))
ranges:
  gas: {col: gas}
tiles:
  - {type: kpi, title: Gas, sql: "SELECT SUM(gas) AS value FROM gas WHERE {{filters:gas}}"}
`));
    await expect(kpi(page, "Gas")).toHaveText("300"); // 100 + 200
    await expect(page.getByLabel("gas minimum")).toHaveAttribute("min", "100");
    await chooser(page, "Gas").setInputFiles(path.join(dir, "big.csv"));
    await expect(kpi(page, "Gas")).toHaveText("1,350"); // 400 + 450 + 500
    await expect(page.getByLabel("gas minimum")).toHaveAttribute("min", "400");
    await expect(page.getByLabel("gas maximum")).toHaveAttribute("max", "500");
    await page.getByLabel("gas minimum").fill("450");
    await page.getByLabel("gas minimum").press("Tab");
    await expect(kpi(page, "Gas")).toHaveText("950"); // 450 + 500
  }));

// #441 (joint review of #417 to #419): an opened source is known to the open Query panel and to every table's selection.
test("an opened source is listed in the open schema browser at once, and a replaced one ends the selection of its rows", async ({ page }) =>
  scratch(async (dir, build) => {
    fs.writeFileSync(path.join(dir, "a.csv"), "id\n1\n2\n3\n");
    fs.writeFileSync(path.join(dir, "b.csv"), "id\n8\n9\n");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(build(`title: Ids
name: ids
sources:
  ids:
    open: {sample: a.csv, label: Ids}
    read: (SELECT id::INTEGER AS id FROM read_csv({{file}}))
  late:
    open: {sample: a.csv, start: empty, label: Late}
    read: (SELECT id::INTEGER AS id FROM read_csv({{file}}))
query: dock
tiles:
  - {type: table, title: Rows, source: ids, columns: [id], selection: multi}
`));
    const tile = page.getByRole("group", { name: /^Rows(?: ·|$)/ });
    await expect(tile.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("button", { name: "Query", exact: true }).click();
    const pane = page.getByRole("region", { name: "Query" });
    const schema = pane.getByRole("list", { name: "Schema" });
    await expect(pane.locator("tbody tr")).toHaveText(["1", "2", "3"]);
    await expect(schema.getByRole("button", { name: "ids", exact: true })).toBeVisible();
    await expect(schema.getByRole("button", { name: "late", exact: true })).toHaveCount(0);
    await chooser(page, "Late").setInputFiles(path.join(dir, "b.csv"));
    await expect(schema.getByRole("button", { name: "late", exact: true })).toBeVisible(); // no fold and reopen
    await page.getByRole("button", { name: "Close" }).click();

    // The table's statement and its parameters stay as they were; its rows do not.
    await tile.getByRole("checkbox", { name: "Select row 3", exact: true }).check();
    await expect(tile.getByText("1 selected")).toBeVisible();
    const download = tile.getByRole("combobox", { name: "Download Rows" });
    await expect(download.locator("optgroup")).toHaveCount(1);
    await chooser(page, "Ids").setInputFiles(path.join(dir, "b.csv"));
    await expect(tile.locator("tbody tr")).toHaveText(["8", "9"]);
    await expect(tile.getByText("1 selected")).toBeHidden();
    await expect(download.locator("optgroup")).toHaveCount(0);
    await expect(tile.getByRole("checkbox", { checked: true })).toHaveCount(0);
    // The Query result over that source is its new rows too, as its download would be.
    await page.getByRole("button", { name: "Query", exact: true }).click();
    await expect(pane.locator("tbody tr")).toHaveText(["8", "9"]);
  }));
