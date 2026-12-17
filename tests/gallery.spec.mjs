// Issues #395/#399/#404: the published gallery, checked as served under the project prefix (tools/gallery-serve.mjs) over a site built by
// `zensical build --clean` + `node tools/build-gallery.mjs site <sha>`. Skipped when that site has not been built.
// The retail figures come from the frozen UCI snapshot; Germany's signed revenue is derived from that same public-data aggregate.
import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { entries } from "../tools/gallery-entries.mjs";
import { serve } from "../tools/gallery-serve.mjs";
import { setFilter } from "./filter-control.mjs";

const site = process.env.GALLERY_SITE ?? "site";
test.skip(!fs.existsSync(`${site}/gallery/index.html`), "no built site: run the docs build and tools/build-gallery.mjs first");

let origin, server;
test.beforeAll(async () => ({ server, origin } = await serve(site)));
test.afterAll(() => server.close());
// Zensical's optional repository stars/release facts call GitHub. Their rate limit
// is unrelated to the gallery journey; keep that dependency deterministic.
test.beforeEach(async ({ page }) => page.route("https://api.github.com/repos/legout/featherBI**", route => route.fulfill({
  status: 200,
  contentType: "application/json",
  headers: { "access-control-allow-origin": "*" },
  body: JSON.stringify({ tag_name: "v0.0.0", stargazers_count: 0, forks_count: 0 }),
})));

test("every link and image of the gallery resolves under the project prefix; the PNGs are real 1280x800 screenshots; sources are pinned to one SHA", async ({ request }) => {
  const html = fs.readFileSync(`${site}/gallery/index.html`, "utf8");
  const urls = [...html.matchAll(/<(?:a|img)\b[^>]*?(?:href|src)="([^"#]+)"/g)].map(m => m[1]).filter(u => !/^(mailto:|data:)/.test(u));
  const shas = new Set([...html.matchAll(/github\.com\/legout\/featherBI\/(?:blob|commit)\/([0-9a-f]{40}|@SHA@)/g)].map(m => m[1]));
  expect([...shas]).toHaveLength(1);
  expect([...shas][0]).toMatch(/^[0-9a-f]{40}$/);
  expect(fs.readFileSync(`${site}/search.json`, "utf8")).not.toContain("@SHA@");
  let local = 0;
  for (const u of urls) {
    const target = new URL(u, origin + "/gallery/");
    if (target.hostname === "legout.github.io") { expect(target.pathname, u).toMatch(/^\/featherBI\//); continue; } // the canonical link: the prefix is right
    if (target.origin !== new URL(origin).origin) { expect(["github.com", "zensical.org"], u).toContain(target.hostname); continue; } // external: only GitHub source links
    local++;
    const res = await request.get(target.href);
    expect(res.status(), u).toBe(200);
  }
  expect(local).toBeGreaterThan(entries.length * 2); // image + demo per entry, plus the site's own assets
  expect((html.match(/class="gallery-badge gallery-badge--public"/g) ?? [])).toHaveLength(6);
  expect((html.match(/class="gallery-badge gallery-badge--synthetic"/g) ?? [])).toHaveLength(2);
  expect(html).toContain("frozen public-data snapshots");
  for (const { slug } of entries) {
    expect(html).toContain(`href="../gallery/demo/${slug}/" aria-label="Preview dashboard:`);
    const png = Buffer.from(await (await request.get(`${origin}/gallery/img/${slug}.png`)).body());
    expect(png.subarray(1, 4).toString(), slug).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], slug).toEqual([1280, 800]);
    expect(html).toContain(`gallery/demo/${slug}/`);
    expect(await (await request.get(`${origin}/gallery/demo/${slug}/`)).text()).toContain("<title>");
  }
  for (const u of urls.filter(u => /github\.com\/legout\/featherBI\/(blob|commit)\//.test(u))) expect(u).toMatch(/\/(blob|commit)\/[0-9a-f]{40}(\/examples\/[a-z0-9-]+\/[A-Za-z0-9.-]+)?$/);
});

for (const [name, viewport, scale] of [["desktop", { width: 1280, height: 800 }, 1], ["320 px", { width: 320, height: 640 }, 1], ["320 px at 200% text", { width: 320, height: 640 }, 2]]) {
  test(`gallery page reflows without horizontal scroll, links have names and focus is visible (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${origin}/gallery/`);
    if (scale > 1) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (const img of await page.locator(".gallery-item img").all()) expect(await img.getAttribute("alt")).toMatch(/^Screenshot of the .+ example dashboard$/);
    const open = page.getByRole("link", { name: "Open the dashboard: Classic BI" });
    await open.focus();
    expect(await open.evaluate(n => getComputedStyle(n).outlineStyle + getComputedStyle(n).outlineWidth)).not.toMatch(/^none|0px$/);
    const source = page.getByRole("link", { name: "Classic BI config" });
    await source.focus();
    const contrast = await source.evaluate(node => {
      const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      const luminance = color => rgb(color).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const fg = luminance(getComputedStyle(node).color);
      const bg = luminance(getComputedStyle(document.body).backgroundColor);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator(".gallery-item").getByRole("link", { name: / config$/ })).toHaveCount(entries.length);
  });
}

// #398: actual Tab/hover and painted focus, not just a computed outline.
for (const scheme of ["light", "dark"]) {
  test(`intro links retain readable text on keyboard focus and hover (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`${origin}/gallery/`);
    const example = page.locator("article").getByRole("link", { name: "Examples", exact: true });
    const check = () => example.evaluate(node => {
      const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
        .map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const fg = luminance(getComputedStyle(node).color);
      const bg = luminance(getComputedStyle(document.body).backgroundColor);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    await page.getByRole("link", { name: "view the source commit" }).focus();
    await page.keyboard.press("Tab");
    await expect(example).toBeFocused();
    await expect.poll(check).toBeGreaterThanOrEqual(4.5);
    await example.hover();
    await expect.poll(check).toBeGreaterThanOrEqual(4.5);
  });
}

for (const [label, viewport, font] of [
  ["desktop", { width: 1440, height: 900 }, ""],
  ["phone", { width: 320, height: 700 }, ""],
  ["phone with doubled text", { width: 320, height: 700 }, "32px"],
]) test(`Tab to the screenshot paints a visible outline (${label})`, async ({ page }) => {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${origin}/gallery/`);
  if (font) await page.addStyleTag({ content: `html { font-size: ${font} !important }` });
  await page.locator("h2#public-data-flagships > a").focus();
  await page.keyboard.press("Tab");
  const preview = page.getByRole("link", { name: "Preview dashboard: Market desk" });
  await expect(preview).toBeFocused();
  // Focus must bring the image itself into view, and change real visible pixels.
  const rect = await preview.evaluate(n => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  expect(rect.top).toBeLessThan(viewport.height - 10);
  expect(rect.bottom).toBeGreaterThan(10);
  const focused = (await page.screenshot()).toString("base64");
  await preview.evaluate(n => n.blur());
  const blurred = (await page.screenshot()).toString("base64");
  const changed = await page.evaluate(async ([a, b]) => {
    const pixels = async data => {
      const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
      const canvas = document.createElement("canvas"); canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext("2d"); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, img.width, img.height).data;
    };
    const x = await pixels(a), y = await pixels(b); let count = 0;
    for (let i = 0; i < x.length; i += 4) if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) count++;
    return count;
  }, [focused, blurred]);
  expect(changed).toBeGreaterThan(100);
});

test("a normal click opens the real dashboard; a direct reload of the project URL works; a filter narrows it", async ({ page }) => {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(`${origin}/gallery/`);
  await page.getByRole("link", { name: "Preview dashboard: Classic BI" }).click();
  await expect(page).toHaveURL(`${origin}/gallery/demo/classic-bi/`);
  await page.reload(); // direct URL load, no client state
  const revenue = amount => expect(page.getByRole("group", { name: "Net revenue", exact: true }).getByText(amount, { exact: true })).toBeVisible();
  await revenue("£9,747,747.93");
  await setFilter(page, "country", "Germany");
  await revenue("£221,698.21");
  await expect(page.getByLabel("Active filters")).toContainText("country: Germany");
  expect(errors).toEqual([]);
});

for (const [name, scale] of [["320 px", 1], ["320 px at 200% text", 2]]) {
  test(`the served dashboard has no horizontal scroll with a filter applied, panel open or closed (${name})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${origin}/gallery/demo/classic-bi/#country=Germany`);
    if (scale > 1) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    await expect(page.getByRole("group", { name: "Net revenue", exact: true }).getByText("£221,698.21", { exact: true })).toBeVisible();
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: /ilters/ }).first().click();
    await page.getByRole("button", { name: /^country / }).click();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
}

test("gallery analysis controls use valid keys and chronological axes @firefox", async ({ page }) => {
  await page.goto(`${origin}/gallery/demo/timetable-board/`);
  await page.getByRole("tab", { name: "Extreme days", exact: true }).click();
  const peak = page.getByRole("group", { name: "Peak PM2.5 by station", exact: true });
  await peak.scrollIntoViewIfNeeded();
  const point = await peak.getByRole("img").evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url), chart = echarts.getInstanceByDom(node);
    const option = chart.getOption(), row = option.dataset[0].source[1];
    const box = node.getBoundingClientRect();
    const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [row.y / 2, row.x]);
    return { station: row.x, x: box.x + x, y: box.y + y };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.getByLabel("Active filters")).toContainText(`station: ${point.station}`);
  await expect(page.getByRole("group", { name: /^Highest station-days/ }).locator(".tabulator-row").first())
    .toContainText(point.station);

  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  const rainfall = page.getByRole("group", { name: "Monthly precipitation", exact: true });
  await expect(rainfall.getByRole("button", { name: /Select range/ })).toHaveCount(0);

  await page.goto(`${origin}/gallery/demo/explorer/`);
  await page.getByRole("tab", { name: "Workload", exact: true }).click();
  const intake = page.getByRole("group", { name: "Daily intake", exact: true }).getByRole("img");
  const dates = await intake.evaluate(async node => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url);
    return echarts.getInstanceByDom(node).getOption().xAxis[0].data;
  });
  expect(dates).toEqual([...dates].sort());
});

for (const { slug } of entries) test(`${slug}: every gallery tab settles without errors or narrow-screen overflow @firefox`, async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${origin}/gallery/demo/${slug}/`);
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const tabs = await page.getByRole("tab").allTextContents();
  expect(tabs.length).toBeGreaterThan(1);
  for (const name of tabs) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expect.poll(() => page.locator("[aria-busy=true]:visible").count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name)
      .toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});
