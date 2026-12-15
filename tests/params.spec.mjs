// Spec 0018 §1 and §6, plan 0018 T1b: parameters in the page. Acceptance 1 (number), 2 (choice), 3 (bound, never spliced)
// and the plain shell's v7 path. The hand sales fixture over file://. Values: fixtures/hand/README.md (revenue 2,260.50 over
// 12 rows; EU 850.00); × 1.1 = 2,486.55, × 1.2 = 2,712.60, EU × 1.2 = 1,020.00, × 1.5 = 3,390.75.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const HOSTILE = "x'; DROP TABLE sales; --";
const config = `title: Hand parameters
name: hand-params
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
date: {col: order_date, default: all}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
  scenario: {type: choice, label: Scenario, options: [base, best, "${HOSTILE.replaceAll('"', '\\"')}"], default: base}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: kpi
    title: Grown
    format: currency
    sql: "SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) AS value FROM sales WHERE {{filters:sales}}"
  - type: kpi
    title: Scenario revenue
    format: currency
    sql: "SELECT SUM(revenue) * CASE {{param:scenario}} WHEN 'best' THEN 1.5 ELSE 1 END AS value FROM sales WHERE {{filters:sales}}"
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "params-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  fs.writeFileSync(path.join(tmp, "params.yaml"), config);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(name, ...args) {
  const out = path.join(tmp, `${name}${args.length ? "-plain" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", "params.yaml", "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const shows = (page, title, text) => expect(tile(page, title).getByText(text, { exact: true }), `${title} shows ${text}`).toBeVisible();
const hash = page => new URL(page.url()).hash;
const growth = page => page.getByRole("spinbutton", { name: "Growth", exact: true });
// Counts how often a KPI's value is painted from now on: each finished query of the tile writes its text again.
const paints = (page, title) =>
  tile(page, title).evaluate(node => {
    const value = node.querySelector(".stat-value");
    const count = { n: 0 };
    new MutationObserver(records => (count.n += records.length)).observe(value, { childList: true, characterData: true, subtree: true });
    window.__paints ??= {};
    window.__paints[node.getAttribute("aria-labelledby")] = count;
  });
const painted = (page, title) => tile(page, title).evaluate(node => window.__paints[node.getAttribute("aria-labelledby")].n);

test.use({ viewport: { width: 1440, height: 900 } });

test("a number parameter feeds its tiles, is in the link, refuses an off-grid value and resets", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("params"));
  await shows(page, "Revenue", "$2,260.50");
  await shows(page, "Grown", "$2,486.55");
  await expect(growth(page)).toHaveValue("10");
  await expect(page.getByRole("slider", { name: "Growth" })).toHaveValue("10");
  expect(hash(page)).toBe("");
  // Only the tile that names the parameter runs again.
  await paints(page, "Revenue");
  await paints(page, "Grown");
  await growth(page).fill("20");
  await growth(page).press("Tab");
  await shows(page, "Grown", "$2,712.60");
  expect(hash(page)).toBe("#p.growth=20");
  await page.waitForTimeout(300);
  expect(await painted(page, "Grown")).toBeGreaterThan(0);
  expect(await painted(page, "Revenue")).toBe(0);
  // Off the step grid, then above the maximum: refused at the input, and the figure stays.
  for (const value of ["7", "60"]) {
    await growth(page).fill(value);
    await growth(page).press("Tab");
    await expect(page.getByRole("alert").filter({ hasText: "Enter a value" })).toBeVisible();
    await expect(growth(page)).toHaveAttribute("aria-invalid", "true");
    await shows(page, "Grown", "$2,712.60");
    expect(hash(page)).toBe("#p.growth=20");
  }
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Grown", "$2,486.55");
  await expect(growth(page)).toHaveValue("10");
  await expect(growth(page)).not.toHaveAttribute("aria-invalid", "true");
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});

// Two parameter changes in one task: the second arrives while the first one's tiles still run. Both apply.
test("two parameter changes at once both apply", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("params"));
  await shows(page, "Grown", "$2,486.55");
  await page.evaluate(() => {
    const input = document.querySelector("input[type=number]");
    input.value = "20";
    input.dispatchEvent(new Event("change"));
    const select = document.querySelector("select");
    select.value = [...select.options].find(o => o.textContent === "best").value;
    select.dispatchEvent(new Event("change"));
  });
  await shows(page, "Grown", "$2,712.60");
  await shows(page, "Scenario revenue", "$3,390.75");
  expect(hash(page)).toBe("#p.growth=20&p.scenario=best");
  expect(errors).toEqual([]);
});

test("a link sets a parameter together with a filter; an invalid parameter in the link keeps the default", async ({ page }) => {
  const errors = watch(page);
  await page.goto(`${built("params")}#p.growth=20&region=EU`);
  await shows(page, "Revenue", "$850.00");
  await shows(page, "Grown", "$1,020.00");
  await expect(growth(page)).toHaveValue("20");
  await page.goto(`${built("params")}#p.growth=7&p.scenario=worst`);
  await shows(page, "Grown", "$2,486.55");
  await shows(page, "Scenario revenue", "$2,260.50");
  expect(errors).toEqual([]);
});

test("a choice parameter switches its tiles; a value that looks like SQL is bound as a value", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("params"));
  const scenario = page.getByRole("combobox", { name: "Scenario", exact: true });
  await shows(page, "Scenario revenue", "$2,260.50");
  await scenario.selectOption({ label: "best" });
  await shows(page, "Scenario revenue", "$3,390.75");
  expect(hash(page)).toBe("#p.scenario=best");
  // Spec 0018 acceptance 3: the hostile option is a string in a CASE; the statement runs as written and `sales` is intact.
  await scenario.selectOption({ label: HOSTILE });
  await shows(page, "Scenario revenue", "$2,260.50");
  await shows(page, "Revenue", "$2,260.50");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Revenue", "$2,260.50");
  expect(errors).toEqual([]);
});

// Review of #353: at 320 px with doubled text the slider keeps a usable width and no parameter control overlaps another.
test("320 px with doubled text: the parameter controls keep their width and do not overlap", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }));
  await page.goto(built("params"));
  await shows(page, "Grown", "$2,486.55");
  await page.getByRole("button", { name: /^Filters/ }).click();
  const boxes = await page.getByRole("group", { name: "Parameters" }).evaluate(g => [...g.querySelectorAll("input, select")].map(n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; }));
  expect(boxes).toHaveLength(3);
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(48);
    expect(b.right).toBeLessThanOrEqual(320);
  }
  for (const [i, a] of boxes.entries()) for (const c of boxes.slice(i + 1)) expect(a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("shell v7: the plain shell gets page.params, and actions.param ignores a value the parameter does not take", async ({ page }) => {
  const errors = watch(page);
  await page.goto(built("params", "--shell", `${root}tests/fixtures/plain-shell.js`));
  await expect(page.getByText("Plain shell", { exact: true })).toBeVisible();
  const input = page.getByRole("textbox", { name: "Growth", exact: true });
  await expect(input).toHaveValue("10");
  await shows(page, "Grown", "$2,486.55");
  await input.fill("7"); // off the step grid: the renderer ignores it
  await input.press("Tab");
  await page.waitForTimeout(500);
  expect(hash(page)).toBe("");
  await input.fill("30");
  await input.press("Tab");
  await shows(page, "Grown", "$2,938.65"); // 2,260.50 × 1.3
  expect(hash(page)).toBe("#p.growth=30");
  expect(errors).toEqual([]);
});
