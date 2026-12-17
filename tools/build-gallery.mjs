// Builds the example gallery into an already built docs site (#395): node tools/build-gallery.mjs <site> <sha>
// For each curated example: run its configured deterministic DuckDB script in a scratch copy, build a real page (CDN mode) to
// <site>/gallery/demo/<slug>/index.html, and a screenshot of that very page to <site>/gallery/img/<slug>.png.
// Any build, console, request or render error aborts: nothing partial is left for the Pages artifact.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { entries } from "./gallery-entries.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const VIEWPORT = { width: 1280, height: 800 };

async function shoot(browser, file, entry, png) {
  const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
  const problems = [];
  page.on("console", m => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", e => problems.push(String(e)));
  page.on("requestfailed", r => problems.push(`request failed: ${r.url()}`));
  try {
    await page.goto("file://" + file);
    await page.getByText(entry.ready).first().waitFor({ timeout: 90_000 });
    // Every tile has settled and every chart has painted something.
    await page.waitForFunction(() => ![...document.querySelectorAll("[aria-busy=true]")].some(n => n.offsetParent) // a closed tab does not query
      && [...document.querySelectorAll("canvas")].filter(c => c.offsetParent).every(c => c.width > 0 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v)), null, { timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    // Tabulator briefly exposes its loading live region before hiding it again;
    // wait for the visible state to settle, while still failing on a persistent alert.
    await page.waitForFunction(() => [...document.querySelectorAll("[role=alert]")]
      .every(n => !n.getClientRects().length || !n.textContent.trim()), null, { timeout: 15_000 });
    const alerts = await page.evaluate(() => [...document.querySelectorAll("[role=alert]")]
      .filter(n => n.getClientRects().length && n.textContent.trim())
      .map(n => n.textContent.trim()));
    if (alerts.length) problems.push("the page shows an alert: " + alerts.join(" | "));
    const design = await page.evaluate(() => document.documentElement.dataset.design ?? "classic-bi"); // the default design sets no attribute
    if (design !== entry.design) problems.push(`design is ${design}, not ${entry.design}`);
    if (problems.length) throw new Error(problems.join("\n"));
    await page.screenshot({ path: png });
  } catch (error) {
    throw new Error(`${entry.slug}: ${error.message}`);
  } finally {
    await page.close();
  }
}

export async function buildGallery(site, sha) {
  const demo = path.join(site, "gallery", "demo");
  const img = path.join(site, "gallery", "img");
  const index = path.join(site, "gallery", "index.html");
  if (!fs.existsSync(index)) throw new Error(`${index} is missing: run the docs build (zensical build --clean) first`);
  fs.mkdirSync(img, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-"));
  const browser = await chromium.launch();
  try {
    for (const entry of entries) {
      const dir = path.join(scratch, entry.slug);
      fs.cpSync(path.join(root, "examples", entry.example), dir, { recursive: true });
      const make = entry.make ?? "make.sql";
      execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, make)), stdio: ["pipe", "inherit", "inherit"] });
      const html = path.join(demo, entry.slug, "index.html");
      fs.mkdirSync(path.dirname(html), { recursive: true });
      execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", entry.config, "--out", html], { cwd: dir, stdio: "inherit" });
      await shoot(browser, html, entry, path.join(img, `${entry.slug}.png`));
      console.log(`gallery: ${entry.slug} ${(fs.statSync(html).size / 1e6).toFixed(2)} MB`);
    }
  } finally {
    await browser.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  // The gallery page is static Markdown: stamp the one build SHA into it and the source links.
  const text = fs.readFileSync(index, "utf8");
  if (!text.includes("@SHA@")) throw new Error("the gallery page has no @SHA@ marker");
  fs.writeFileSync(index, text.replaceAll("@SHA@", sha));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [site, sha] = process.argv.slice(2);
  if (!site || !/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error("usage: build-gallery.mjs <site> <40-hex commit sha>");
  // Fail closed: remove anything generated if the build fails, so a half gallery cannot be uploaded.
  buildGallery(path.resolve(site), sha).catch(error => {
    fs.rmSync(path.join(site, "gallery", "demo"), { recursive: true, force: true });
    fs.rmSync(path.join(site, "gallery", "img"), { recursive: true, force: true });
    console.error(error.message);
    process.exit(1);
  });
}
