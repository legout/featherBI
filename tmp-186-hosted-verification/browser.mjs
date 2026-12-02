// TEMPORARY (#186): opens the wheel-built offline page over file:// with every non-file request aborted, then checks the hand
// fixture's KPI and one brush filter. Expected values are the paper oracle in fixtures/hand/README.md ("Brush"):
// all rows $2,260.50 / 12 orders; February 2025-02-01..28 is 120 + 220 + 180 + 270 = $790.00 / 4 orders.
// Drag helpers mirror tests/brush.spec.mjs. Usage: node browser.mjs <page.html>
import { chromium, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch();
const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 720 } });
const blocked = [];
await context.route("**/*", route => {
  const url = route.request().url();
  if (url.startsWith("file:") || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
  blocked.push(url);
  return route.abort("internetdisconnected");
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
page.on("console", m => m.type() === "error" && errors.push(m.text()));
await page.emulateMedia({ reducedMotion: "reduce" });
await page.goto(pathToFileURL(process.argv[2]).href);

const tile = title => page.getByRole("group", { name: title, exact: true });
const value = async title => (await tile(title).locator(".stat-value").textContent()).trim();
const expectValue = async (title, text) => {
  await tile(title).getByText(text, { exact: true }).waitFor({ timeout: 60_000 });
  console.log(`${title}: ${await value(title)}`);
};
await expectValue("Revenue", "$2,260.50");
await expectValue("Orders", "12");

async function point(title, p) {
  const chart = tile(title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true", { timeout: 60_000 });
  await chart.scrollIntoViewIfNeeded();
  return chart.getByRole("img").evaluate(async (node, p) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, p);
    return { x: box.x + x, y: box.y + y };
  }, p);
}
const a = await point("Daily revenue", ["2025-02-01", 137]);
const b = await point("Daily revenue", ["2025-02-28", 137]);
await page.mouse.move(a.x - 3, a.y);
await page.mouse.down();
await page.mouse.move(b.x + 3, b.y, { steps: 8 });
await page.mouse.up();
await expectValue("Revenue", "$790.00");
await expectValue("Orders", "4");
const hash = decodeURIComponent(new URL(page.url()).hash);
console.log("hash:", hash);
assert.equal(hash, "#date=2025-02-01..2025-02-28");

console.log("page requests beyond file/data/blob (aborted):", JSON.stringify(blocked));
console.log("page errors:", JSON.stringify(errors));
assert.deepEqual(errors, []);
assert.deepEqual(blocked, []);
// The block is real: a fetch from the page fails (checked last, so its own console error is not counted above).
const probe = await page.evaluate(() => fetch("https://example.com/").then(() => "reached", e => "blocked: " + e.message));
console.log("fetch probe:", probe);
assert.match(probe, /^blocked/);
await browser.close();
console.log("BROWSER JOURNEY PASS");
