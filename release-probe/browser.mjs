// Temporary wheel qualification; hand values are from fixtures/hand/README.md (Brush).
import { chromium, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block", viewport: { width: 1280, height: 720 } });
  const blocked = [], errors = [];
  await context.route(/^https?:\/\//i, route => {
    blocked.push(route.request().url());
    return route.abort("internetdisconnected");
  });
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(pathToFileURL(process.argv[2]).href);
  const tile = title => page.getByRole("group", { name: title, exact: true });
  const shows = async (title, value) => {
    await expect(tile(title).getByText(value, { exact: true })).toBeVisible({ timeout: 60_000 });
    console.log(title, value);
  };
  await shows("Revenue", "$2,260.50");
  await shows("Orders", "12");
  const chart = tile("Daily revenue");
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await chart.scrollIntoViewIfNeeded();
  const point = args => chart.getByRole("img").evaluate(async (node, args) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    const rect = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, args);
    return { x: rect.x + x, y: rect.y + y };
  }, args);
  const a = await point(["2025-02-01", 137]), b = await point(["2025-02-28", 137]);
  await page.mouse.move(a.x - 3, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x + 3, b.y, { steps: 8 });
  await page.mouse.up();
  await shows("Revenue", "$790.00");
  await shows("Orders", "4");
  assert.equal(decodeURIComponent(new URL(page.url()).hash), "#date=2025-02-01..2025-02-28");
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
  console.log("Offline February brush passes: exact hash, no network attempts or errors");
} finally {
  await browser.close();
}
