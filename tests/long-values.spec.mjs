// Spec 0011 acceptance 8: the worst-case fixture, built by the real CLI and opened over file:// through its all-values
// link. Expected values and the 64-character cell are worked independently in fixtures/worst/README.md.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterOptions, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid"];
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 700 },
  { width: 1280, height: 800, fontSize: 32 },
];
const VALUES = ["Benachrichtigungseinstellungen", "王秀英", "نور الهدى", "🦊 Fox", "J"];
const LONG = "0123456789abcdef".repeat(4);
const LOCALES = {
  en: ["1,234,567,890,123", "-$1,234.50"],
  de: ["1.234.567.890.123", "-1.234,50\u00a0$"],
};

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "long-values-"));
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}fixtures/worst/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  for (const design of DESIGNS) {
    for (const [locale, file] of [["en", "dashboard.yaml"], ["de", "dashboard-de-DE.yaml"]]) {
      const yaml = fs.readFileSync(`${root}fixtures/worst/${file}`, "utf8");
      fs.writeFileSync(path.join(tmp, `${design}-${locale}.yaml`), `design: ${design}\n${yaml}`);
    }
  }
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function built(config) {
  const out = path.join(tmp, `${config}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, "--out", out]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}( ·|$)`) });
// "Active filters" on an English page, "Aktive Filter" on the de-DE one (spec 0018 §5).
const chips = page => page.getByLabel(/^(Active filters|Aktive Filter)$/).locator(":scope > *");

// Visibility includes the whole box and its content, not merely a non-empty intersection with the viewport.
async function fullyVisible(locator, canvas) {
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  // One px absorbs fractional device-pixel edges (Chromium can report a right edge a few thousandths past the viewport).
  expect(await locator.evaluate(node => {
    const box = node.getBoundingClientRect();
    return Math.max(0, -box.left, -box.top, box.right - innerWidth, box.bottom - innerHeight);
  })).toBeLessThanOrEqual(1);
  expect(await locator.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)).toBe(true);
  if (canvas) {
    const [box, bounds] = await Promise.all([locator.boundingBox(), canvas.boundingBox()]);
    expect(Math.max(0, bounds.x - box.x, bounds.y - box.y, box.x + box.width - bounds.x - bounds.width, box.y + box.height - bounds.y - bounds.height)).toBeLessThanOrEqual(1);
  }
}

// Every design at its narrowest size, one design at every size (ADR 0008: a matrix cell needs a reason).
for (const design of DESIGNS) {
  for (const viewport of design === "classic-bi" ? VIEWPORTS : VIEWPORTS.filter(v => v.width === 320)) {
    const size = `${viewport.width}×${viewport.height}${viewport.fontSize ? ", doubled text" : ""}`;
    test(`${design} at ${size}: extreme values, all five chips and the unbreakable table cell remain readable`, async ({ page }) => {
      const errors = watch(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const [locale, [integer, currency]] of Object.entries(LOCALES)) {
        const link = `${built(`${design}-${locale}`)}#${VALUES.map(value => `audience=${encodeURIComponent(value)}`).join("&")}`;
        await page.goto(link);
        if (viewport.fontSize) await page.evaluate(size => { document.documentElement.style.fontSize = `${size}px`; }, viewport.fontSize);
        for (const [title, value] of [["Large integer", integer], ["Negative currency", currency], ["Empty KPI", "–"]]) {
          const shown = tile(page, title).getByText(value, { exact: true });
          expect(await shown.textContent()).toBe(value);
          await fullyVisible(shown, page.locator("main"));
        }
        const de = locale === "de"; // spec 0018 §5: the de-DE page says its own words in German
        const disclosure = page.getByRole("button", { name: de ? /^Filter( \(\d+\))?$/ : /^Filters/ }); // not "Filter einklappen"
        if (await disclosure.isVisible()) {
          await expect(disclosure).toHaveAttribute("aria-expanded", "false");
          await disclosure.click();
        }
        await expect(chips(page)).toHaveCount(5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        const optionOrder = await filterOptions(page, "audience").allTextContents();
        const settled = values => `${de ? "Filter angewendet" : "Filters applied"}: audience ${optionOrder.filter(option => values.includes(option)).join(", ")}.`;

        // Every remove button is really operated. Restore its value through the public filter before trying the next.
        for (const [index, value] of VALUES.entries()) {
          const remove = page.getByRole("button", { name: de ? `audience: ${value} entfernen` : `Remove audience: ${value}`, exact: true });
          await fullyVisible(remove.locator("xpath=.."));
          await fullyVisible(remove);
          await remove.click();
          await expect(remove).toHaveCount(0);
          await expect(chips(page)).toHaveCount(4);
          const remaining = VALUES.filter((_, i) => i !== index);
          await expect(page.getByRole("status")).toHaveText(settled(remaining));
          await setFilter(page, "audience", ...remaining, value);
          await expect(chips(page)).toHaveCount(5);
          await expect(page.getByRole("status")).toHaveText(settled(VALUES));
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        }

        const table = tile(page, "One unbreakable row");
        await expect(table).not.toHaveAttribute("aria-busy", "true");
        const cell = table.getByRole("gridcell", { name: LONG, exact: true });
        await expect(cell).toHaveText(LONG);
        await cell.scrollIntoViewIfNeeded();
        // The grid sizes its columns after its first layout; measure the cell once two frames have passed.
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const truncated = await cell.evaluate(node => node.scrollWidth > node.clientWidth || [...node.children].some(child => child.scrollWidth > child.clientWidth));
        if (truncated) {
          await cell.hover();
          await expect(cell).toHaveAttribute("title", LONG);
        } else await fullyVisible(cell);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }
      expect(errors).toEqual([]);
    });
  }
}
