// Spec 0018 §2 and acceptance 4, plan 0018 T2: the control tile. The hand sales fixture over file://, built --offline with
// every non-file request blocked (acceptance 9). Values: fixtures/hand/README.md (revenue 2,260.50; EU 850.00);
// growth 20 → 2,260.50 × 1.2 = 2,712.60.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid", "report", "explorer"];
const config = design => `title: Hand controls
name: hand-controls
design: ${design}
sources:
  sales:
    read: "read_parquet('sales.parquet')"
dims:
  region: {col: region}
date: {col: order_date, default: all}
params:
  growth: {type: number, label: Growth, default: 10, min: 0, max: 50, step: 5}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
  - type: kpi
    title: Grown
    format: currency
    sql: "SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) AS value FROM sales WHERE {{filters:sales}}"
  - type: echarts
    preset: bar
    title: By region
    sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
  - type: control
    title: Assumptions
    controls: [growth, region]
  - type: echarts
    preset: bar
    title: By channel
    sql: "SELECT channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1"
`;

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "control-"));
  fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
  for (const design of DESIGNS) fs.writeFileSync(path.join(tmp, `${design}.yaml`), config(design));
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(design, ...args) {
  const out = path.join(tmp, `${design}${args.length ? "-plain" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${design}.yaml`, "--offline", "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
async function open(page, url) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.context().route(u => !/^(file|data|blob):/.test(u.toString()), r => r.abort());
  await page.goto(url);
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const shows = (page, title, text) => expect(tile(page, title).getByText(text, { exact: true }), `${title} shows ${text}`).toBeVisible();
const hash = page => new URL(page.url()).hash;
const control = page => tile(page, "Assumptions");
const panel = page => page.getByRole("complementary", { name: "Filters" });
// A dimension's button and list inside one place (the tile or the panel).
const regionButton = scope => scope.getByRole("button", { name: /^region / });
async function pick(scope, page, value) {
  await regionButton(scope).click();
  await scope.getByRole("listbox", { name: "region", exact: true }).getByRole("option", { name: value, exact: true }).click();
  await page.keyboard.press("Escape");
}

for (const design of DESIGNS) {
  test(`${design} 1440: the control tile shows its inputs in order, in step with the filter panel both ways`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = await open(page, built(design));
    await shows(page, "Grown", "$2,486.55");
    // In config order, between the two charts; growth before region; no toolbar, no Download, never busy.
    const ys = await Promise.all(["By region", "Assumptions", "By channel"].map(async t => (await tile(page, t).boundingBox()).y));
    expect(ys[0] <= ys[1] && ys[1] <= ys[2], `tile order ${ys}`).toBe(true);
    const growthHere = control(page).getByRole("spinbutton", { name: "Growth", exact: true });
    const order = await control(page).evaluate(node => [...node.querySelectorAll("input[type=number], button[aria-haspopup]")].map(n => (n.type === "number" ? "growth" : "region")));
    expect(order).toEqual(["growth", "region"]);
    await expect(control(page).getByRole("combobox", { name: /download/i })).toHaveCount(0);
    await expect(control(page)).not.toHaveAttribute("aria-busy", "true");
    // The tile changes the filter: the panel's control, the chip, the hash and the figures follow.
    await pick(control(page), page, "EU");
    await shows(page, "Revenue", "$850.00");
    expect(hash(page)).toBe("#region=EU");
    await expect(page.getByRole("button", { name: "Remove region: EU" })).toBeVisible();
    await expect(regionButton(panel(page))).toHaveAccessibleName(/^region EU$/);
    // And the reverse: the panel clears it, the tile shows All.
    await pick(panel(page), page, "EU");
    await shows(page, "Revenue", "$2,260.50");
    await expect(regionButton(control(page))).toHaveAccessibleName(/^region All$/);
    // A parameter: the tile's input changes it, the panel's input shows the new value.
    await growthHere.fill("20");
    await growthHere.press("Tab");
    await shows(page, "Grown", "$2,712.60");
    await expect(panel(page).getByRole("spinbutton", { name: "Growth", exact: true })).toHaveValue("20");
    expect(hash(page)).toBe("#p.growth=20");
    expect(errors).toEqual([]);
  });

  test(`${design} 390: the control tile stacks in config order and works without opening the filter disclosure`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = await open(page, built(design));
    await shows(page, "Grown", "$2,486.55");
    const ys = await Promise.all(["By region", "Assumptions", "By channel"].map(async t => (await tile(page, t).boundingBox()).y));
    expect(ys[0] < ys[1] && ys[1] < ys[2], `tile order ${ys}`).toBe(true);
    await expect(page.getByRole("button", { name: /^Filters/ })).toHaveAttribute("aria-expanded", "false");
    await pick(control(page), page, "EU");
    await shows(page, "Revenue", "$850.00");
    await expect(page.getByRole("button", { name: /^Filters \(1\)/ })).toBeVisible(); // the closed panel counts it
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
}

// Plan 0018 T2: keyboard. Every control in the tile is reachable and named; the focus stays across the repaint a change causes.
test("keyboard: the tile's controls are named, and the focus stays on a control across a repaint", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page, built("classic-bi"));
  await shows(page, "Grown", "$2,486.55");
  const slider = control(page).getByRole("slider", { name: "Growth", exact: true });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight"); // two steps of 5: 10 → 20
  await shows(page, "Grown", "$2,712.60");
  await expect(slider).toBeFocused();
  await regionButton(control(page)).focus();
  await page.keyboard.press("Enter");
  const option = control(page).getByRole("option", { name: "EU", exact: true });
  await expect(option).toBeFocused();
  await page.keyboard.press("Space");
  await shows(page, "Revenue", "$850.00");
  await expect(option).toBeFocused();
  await expect(option).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("320 px with doubled text: the control tile fits", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }));
  const errors = await open(page, built("classic-bi"));
  await shows(page, "Grown", "$2,486.55");
  const boxes = await control(page).evaluate(t => [...t.querySelectorAll("input, button")].filter(n => n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; }));
  expect(boxes.length).toBeGreaterThanOrEqual(3);
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(24);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(errors).toEqual([]);
});

test("shell v7: the plain shell shows a control tile through its handle", async ({ page }) => {
  const errors = await open(page, built("classic-bi", "--shell", `${root}tests/fixtures/plain-shell.js`));
  await expect(page.getByText("Plain shell", { exact: true })).toBeVisible();
  await shows(page, "Grown", "$2,486.55");
  await expect(control(page)).toContainText("growth, region");
  await expect(control(page)).not.toHaveAttribute("aria-busy", "true");
  expect(errors).toEqual([]);
});
