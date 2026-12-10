const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { chromium, expect } = require("@playwright/test");

async function smoke() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const network = [], errors = [];
    await page.route(/^https?:/, route => {
      network.push(route.request().url());
      return route.abort();
    });
    page.on("pageerror", error => errors.push(error.message));
    const hash = "#region=EU&tab=2";
    await page.goto(pathToFileURL(process.argv[2]).href + hash);
    const orders = page.getByRole("heading", { name: "Orders · 6 rows (filtered)", exact: true });
    await expect(orders).toBeVisible({ timeout: 30000 });
    const switchTo = name => page.getByRole("button", { name, exact: true })
      .or(page.getByRole("tab", { name, exact: true }));
    await switchTo("Query").click();
    const editor = page.getByRole("textbox", { name: "SQL statement" });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.insertText("SELECT channel, SUM(revenue) AS total FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1");
    await page.keyboard.press("Control+Enter");
    const panel = editor.locator("xpath=ancestor::*[.//button[normalize-space(.)='Chart']][1]");
    // The sample Parquet decimal scale is one; trailing zeros do not change the oracle.
    const rows = panel.locator("tbody tr");
    await expect(rows).toHaveText([/^Online\s*360(?:\.0+)?$/, /^Retail\s*490(?:\.0+)?$/], { timeout: 30000 });
    console.log("Filtered Query rows:", await rows.allTextContents());
    await panel.getByRole("button", { name: "Chart", exact: true }).click();
    const canvas = panel.locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    assert.ok(box.width > 100 && box.height > 100, JSON.stringify(box));
    await switchTo("Dashboard").click();
    await expect(page.getByRole("tab", { name: "Detail", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(orders).toBeVisible();
    assert.equal(new URL(page.url()).hash, hash);
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    console.log(`Offline: Detail retained; 6 EU orders; chart ${box.width}x${box.height}; no HTTP(S) attempts or page errors`);
  } finally {
    await browser.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
