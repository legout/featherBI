// Spec 0012 §4: the Vega-Lite tile — the page puts the query's rows in as the spec's `data.values`, a click on a mark
// filters, and `data` in the spec is a build error naming the tile. The example's rows are hand-written: Web 1200 + 1350
// + 1500 = 4050, App 800 + 900 + 960 = 2660, Store 600 + 640 + 680 = 1920, 8630 in total; the SQL orders by channel
// (App, Store, Web), and Vega-Lite draws the bars in that order.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { countHashWrites, hashWrites, pageHash } from "./hash-writes.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

async function pngPixels(page, download) {
  const bytes = fs.readFileSync(await download.path());
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: Array.from(data) };
  }, bytes.toString("base64"));
}

// WCAG 1.4.3: composite the label's painted colour and opacity over the page backgrounds, as the browser does.
const svgTextContrast = label => label.evaluate(node => {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const luminance = () => [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const paint = (color, alpha = 1) => Object.assign(context, { globalAlpha: alpha, fillStyle: color }).fillRect(0, 0, 1, 1);
  const backgrounds = [];
  for (let n = node; n; n = n.parentElement) backgrounds.unshift(getComputedStyle(n).backgroundColor);
  paint("#fff");
  for (const background of backgrounds) paint(background);
  const behind = luminance();
  let opacity = 1;
  for (let n = node; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
  paint(getComputedStyle(node).fill, opacity);
  const text = luminance();
  return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
});

// Canvas has no label DOM: read its painted pixels in the corresponding SVG label's rectangle and use the strongest glyph pixel.
const canvasTextContrast = (canvas, rect) => canvas.evaluate((node, rect) => {
  const bounds = node.getBoundingClientRect();
  const sx = Math.max(0, Math.floor(rect.x * node.width / bounds.width));
  const sy = Math.max(0, Math.floor(rect.y * node.height / bounds.height));
  const width = Math.min(node.width - sx, Math.ceil(rect.width * node.width / bounds.width));
  const height = Math.min(node.height - sy, Math.ceil(rect.height * node.height / bounds.height));
  const copy = Object.assign(document.createElement("canvas"), { width, height });
  const context = copy.getContext("2d", { willReadFrequently: true });
  const luminance = data => [...data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const paint = (color, alpha = 1) => Object.assign(context, { globalAlpha: alpha, fillStyle: color }).fillRect(0, 0, width, height);
  const backgrounds = [];
  for (let n = node; n; n = n.parentElement) backgrounds.unshift(getComputedStyle(n).backgroundColor);
  paint("#fff");
  for (const background of backgrounds) paint(background);
  const behind = luminance(context.getImageData(0, 0, 1, 1).data);
  context.drawImage(node, sx, sy, width, height, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let strongest = 1;
  for (let i = 0; i < data.length; i += 4) {
    const text = luminance(data.subarray(i, i + 3));
    strongest = Math.max(strongest, (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05));
  }
  return strongest;
}, rect);

for (const renderer of ["svg", "canvas"]) test(`an authored Vega ${renderer} legend keeps labels readable and selection preserves the chart's interval`, async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-legend-interval-"));
  let referencePage;
  try {
    const dashboard = `title: Legend interval
name: legend-interval
sources:
  t: {read: "(SELECT i AS amount, IF(i % 2 = 0, 'A', 'B') AS region FROM range(0, 7) t(i))"}
dims:
  region: {col: region}
ranges:
  qty: {col: amount}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
  - type: vega
    title: Chart
    select: {x: qty, color: region}
    sql: "SELECT amount, region, amount AS legends FROM t WHERE {{filters:t}} ORDER BY amount"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x]}}
        - {name: pick, select: {type: point, fields: [region]}, bind: legend}
      mark: {type: point, filled: true}
      encoding:
        x: {field: amount, type: quantitative}
        y: {field: amount, type: quantitative}
        color: {field: region, type: nominal}
        opacity: {condition: {param: pick, value: 1}, value: 0.35}
`;
    const html = path.join(dir, "page.html");
    const build = (spec, output) => {
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), spec);
      execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", output]), { cwd: dir, stdio: "pipe" });
    };
    if (renderer === "canvas") {
      // Canvas uses the SVG layout as its public coordinate reference.
      const referenceHtml = path.join(dir, "reference.html");
      build(dashboard, referenceHtml);
      referencePage = await page.context().newPage();
      await referencePage.goto(pathToFileURL(referenceHtml).href + "#region=A&qty=2..4");
    }
    build(renderer === "canvas" ? dashboard.replace("    spec:\n      params:", "    spec:\n      usermeta: {embedOptions: {renderer: canvas}}\n      params:") : dashboard, html);
    await countHashWrites(page);
    await page.goto(pathToFileURL(html).href + "#region=A&qty=2..4");
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("6", { exact: true })).toBeVisible(); // A: 2 + 4
    const chart = page.getByRole("group", { name: "Chart", exact: true });
    const legendB = chart.locator("g.role-legend").getByText("B", { exact: true });
    const referenceChart = () => (referencePage ?? page).getByRole("group", { name: "Chart", exact: true });
    // The unplotted numeric column named like a Vega scope key is data, never a guide: every row still draws.
    await expect(referenceChart().locator("g.mark-symbol.role-mark path")).toHaveCount(7);
    const legendOffset = async name => {
      const reference = referenceChart();
      const item = name === "B" ? reference.locator("g.role-legend").getByText("B", { exact: true }) : reference.locator("g.role-legend g.mark-symbol path").first();
      await expect(item).toBeVisible();
      const [svgBox, box] = await Promise.all([reference.locator("svg.marks").boundingBox(), item.boundingBox()]);
      return { x: box.x - svgBox.x, y: box.y - svgBox.y, width: box.width, height: box.height };
    };
    const setView = async (scheme, size) => {
      for (const current of [page, referencePage].filter(Boolean)) {
        await current.setViewportSize(size);
        await current.getByRole("checkbox", { name: "Dark theme", exact: true }).setChecked(scheme === "dark");
        await expect(current.locator("html")).toHaveAttribute("data-theme", scheme === "dark" ? "night" : "winter");
      }
    };
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) for (const scheme of ["light", "dark"]) {
      await setView(scheme, size);
      // B's mark stays dimmed; only its still-interactive label must not dim.
      await expect(referenceChart().locator("g.mark-symbol.role-mark path").nth(1)).toHaveCSS("opacity", "0.35");
      if (renderer === "svg") {
        await expect(legendB).toBeVisible();
        expect(await svgTextContrast(legendB), `${renderer} ${scheme} ${size.width}px`).toBeGreaterThanOrEqual(4.5);
      } else {
        const rect = await legendOffset("B");
        const canvas = chart.locator("canvas");
        await expect(canvas).toBeVisible();
        expect(await canvasTextContrast(canvas, rect), `${renderer} ${scheme} ${size.width}px`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // B's label itself remains a working legend control at the narrow dark size.
    if (renderer === "svg") await legendB.click();
    else {
      const rect = await legendOffset("B");
      await chart.locator("canvas").click({ position: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } });
    }
    await expect.soft(page.getByRole("status")).toHaveText("Filters applied: region B; qty 2 – 4.", { timeout: 5000 });
    await expect.soft(total.getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await pageHash(page)).toBe("#region=B&qty=2..4");
    expect.soft(await hashWrites(page)).toBe(1);

    // Retain the original A legend and interval journey at desktop light.
    const desktop = { width: 1440, height: 900 };
    await page.goto(pathToFileURL(html).href + "#qty=2..4");
    await setView("light", desktop);
    await page.evaluate(() => { window.rangeChanges = []; });
    await expect(total.getByText("9", { exact: true })).toBeVisible(); // 2 + 3 + 4
    const legendA = chart.locator("g.role-legend").getByText("A", { exact: true });
    const clickLegendA = async shift => {
      if (renderer === "svg") return legendA.click(shift ? { modifiers: ["Shift"] } : {});
      const rect = await legendOffset("A");
      const canvas = chart.locator("canvas");
      await expect(canvas).toBeVisible();
      await canvas.click({ position: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, modifiers: shift ? ["Shift"] : [] });
    };
    await clickLegendA(false);
    await expect.soft(page.getByRole("status")).toHaveText("Filters applied: region A; qty 2 – 4.", { timeout: 5000 });
    await expect.soft(total.getByText("6", { exact: true })).toBeVisible({ timeout: 5000 }); // A: 2 + 4
    expect.soft(await pageHash(page)).toBe("#region=A&qty=2..4");
    expect.soft(await hashWrites(page)).toBe(1);

    // Start the clear from the intended combined state even when the first assertion is red.
    await page.goto(pathToFileURL(html).href + "#region=A&qty=2..4");
    await expect(total.getByText("6", { exact: true })).toBeVisible();
    await clickLegendA(true);
    await expect.soft(page.getByRole("status")).toHaveText("Filters applied: qty 2 – 4.", { timeout: 5000 });
    await expect.soft(total.getByText("9", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await pageHash(page)).toBe("#qty=2..4");
  } finally {
    await referencePage?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Vega view exports its authored zoom, selection and legend offline and recovers from PNG failure", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-png-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Vega PNG
name: vega-png
locale: de-DE
sources:
  t: {read: "(SELECT i AS x, i + 1 AS y, IF(i % 2 = 0, 'A', 'B') AS series FROM range(0, 5) t(i))"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Selected, sql: "SELECT SUM(y) AS value FROM t WHERE {{filters:t}}"}
  - type: vega
    id: export
    title: Export
    select: {x: x}
    sql: "SELECT x, y, series FROM t WHERE {{filters:t}} ORDER BY x"
    spec:
      height: 220
      params:
        - {name: span, select: {type: interval, encodings: [x]}}
        - {name: viewport, select: {type: interval, encodings: [x], translate: false}, bind: scales}
      mark: {type: point, filled: true, size: 400, clip: true}
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        color: {field: series, type: nominal, scale: {range: ['#ff0000', '#0000ff']}}
        opacity: {condition: {param: span, value: 1}, value: 0.25}
        tooltip: [{field: y, type: quantitative}]
      config: {axis: {domainColor: '#123456', domainWidth: 3}}
`);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [], network = [];
    page.on("console", message => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", error => errors.push(String(error)));
    page.on("request", request => /^https?:/.test(request.url()) && network.push(request.url()));
    await page.goto(pathToFileURL(html).href + "#x=1..2");
    const selected = page.getByRole("group", { name: "Selected", exact: true });
    await expect(selected.getByText("5", { exact: true })).toBeVisible();
    const chart = page.getByRole("group", { name: "Export", exact: true });
    const svg = chart.getByLabel("Vega visualization", { exact: true }).locator("svg");
    await expect(svg).toBeVisible();
    const marks = chart.locator("g.mark-symbol.role-mark path");
    await expect(marks).toHaveCount(5);
    const center = async locator => {
      const box = await locator.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const before = await center(marks.nth(2));
    await page.mouse.move(before.x + 4, before.y + 15);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center(marks.nth(2))).x).not.toBe(before.x);
    const after = await center(marks.nth(2));
    const params = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
    expect(params().get("zoom")).toMatch(/^export:/);
    expect(params().get("x")).toBe("1..2");
    // Hover the plotted point and its linked guide; neither the HTML tooltip nor the guide is part of the exported view.
    await page.mouse.move(after.x, after.y);
    const saved = page.waitForEvent("download");
    const menu = chart.getByRole("combobox", { name: "Export herunterladen", exact: true });
    await menu.selectOption("png");
    const download = await saved;
    expect(download.suggestedFilename()).toBe("Vega PNG - Export.png");
    const png = await pngPixels(page, download);
    const svgBox = await svg.boundingBox();
    const legendBox = await chart.locator("g.role-legend").first().boundingBox();
    const pixel = (x, y) => {
      const i = (Math.round(y) * png.width + Math.round(x)) * 4;
      return png.data.slice(i, i + 4);
    };
    const colors = { red: 0, blue: 0, axis: 0, legendRed: 0, legendBlue: 0 };
    for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const red = r > 180 && g < 100 && b < 100 && a > 100;
      const blue = b > 180 && r < 100 && g < 100 && a > 100;
      if (red) colors.red++;
      if (blue) colors.blue++;
      if (Math.abs(r - 18) < 8 && Math.abs(g - 52) < 8 && Math.abs(b - 86) < 8 && a > 100) colors.axis++;
      const inLegend = x >= (legendBox.x - svgBox.x) * 2 && x < (legendBox.x + legendBox.width - svgBox.x) * 2 && y >= (legendBox.y - svgBox.y) * 2 && y < (legendBox.y + legendBox.height - svgBox.y) * 2;
      if (inLegend && red) colors.legendRed++;
      if (inLegend && blue) colors.legendBlue++;
    }
    expect(colors.red).toBeGreaterThan(10);
    expect(colors.blue).toBeGreaterThan(10);
    expect(colors.axis).toBeGreaterThan(10);
    expect(colors.legendRed).toBeGreaterThan(0);
    expect(colors.legendBlue).toBeGreaterThan(0);
    const current = pixel((after.x - svgBox.x) * 2 + 8, (after.y - svgBox.y) * 2); // beside the white gridline through the point
    const detail = JSON.stringify({ width: png.width, height: png.height, svgBox, after, current });
    expect(current[0], detail).toBeGreaterThan(180); // x=2 is the red A point at its zoomed position
    expect(current[1], detail).toBeLessThan(100);
    expect(current[2], detail).toBeLessThan(100);
    const brush = await chart.locator("g.span_brush_bg path").boundingBox();
    const brushed = pixel((brush.x + 3 - svgBox.x) * 2, (brush.y + 3 - svgBox.y) * 2);
    expect(brushed[3]).toBeGreaterThan(0); // the committed interval is painted in the image
    expect(params().get("x")).toBe("1..2");
    await expect(selected.getByText("5", { exact: true })).toBeVisible();
    // Force one local renderer failure: German error, no stuck menu, continued zoom and a successful retry.
    await page.evaluate(() => {
      const original = globalThis.vega.View.prototype.toImageURL;
      globalThis.vega.View.prototype.toImageURL = () => {
        globalThis.vega.View.prototype.toImageURL = original;
        return Promise.reject(new Error("forced PNG"));
      };
    });
    await menu.selectOption("png");
    const failure = page.getByRole("alert").filter({ hasText: "Export" });
    await expect.soft(failure).toHaveText("PNG-Download von Export fehlgeschlagen. Versuchen Sie PNG erneut oder laden Sie die Zeilen als CSV, Parquet oder Excel herunter.", { timeout: 3000 });
    await expect.soft(failure).not.toContainText("forced PNG", { timeout: 3000 });
    await expect(menu).toBeEnabled();
    await expect(menu).toHaveValue("");
    const moved = await center(marks.nth(2));
    await page.mouse.move(moved.x, moved.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center(marks.nth(2))).x).not.toBe(moved.x);
    const retry = page.waitForEvent("download");
    await menu.selectOption("png");
    expect(fs.readFileSync(await (await retry).path()).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    // Empty views expose row downloads only; PNG returns when a populated repaint restores the plot.
    const low = page.getByRole("spinbutton", { name: "y minimum" });
    const high = page.getByRole("spinbutton", { name: "y maximum" });
    await high.fill("2.9");
    await high.blur();
    await low.fill("2.1");
    await low.blur();
    await expect(selected.getByText("–", { exact: true })).toBeVisible();
    await expect(menu.getByRole("option", { name: "PNG", exact: true })).toBeDisabled({ timeout: 3000 });
    await expect(menu.getByRole("option", { name: "CSV", exact: true })).toBeEnabled();
    await low.fill("1");
    await low.blur();
    await high.fill("5");
    await high.blur();
    await expect(menu.getByRole("option", { name: "PNG", exact: true })).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await menu.scrollIntoViewIfNeeded();
    await menu.focus();
    await expect(menu).toBeFocused();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Error|forced PNG/); // Firefox reports only "Error" to console.on
    expect(network).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.describe("editable Vega selections", () => {
  let dir, file;
  test.beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-editable-"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Editable Vega
name: editable-vega
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
  calendar: {read: "(SELECT (DATE '2025-02-20' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 19) t(i))"}
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
  many_points: {read: "(SELECT i AS x, i AS y FROM generate_series(0, 100) t(i))"}
  quantities: {read: "(VALUES (10), (20), (30), (40), (NULL)) t(qty)"}
  categories: {read: "(VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4)) t(category, amount)"}
  missing_categories: {read: "(VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4), (NULL, 5)) t(category, amount)"}
  ranked: {read: "(VALUES (1,70,1),(2,60,2),(4,50,3),(NULL,40,4),(3,30,5),(5,20,6),(6,10,7)) t(tick, amount, ord)"}
  ascending: {read: "(VALUES (1,50,1),(2,40,2),(NULL,30,3),(3,20,4),(4,10,5)) t(tick, amount, ord)"}
  ordinal_dates: {read: "(VALUES (DATE '2025-01-01',50,1),(DATE '2025-01-02',40,2),(NULL,30,3),(DATE '2025-01-03',20,4),(DATE '2025-01-04',10,5)) t(day, amount, ord)"}
  region_sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('D', 'DE', 4)) t(category, region, amount)"}
dims:
  category: {col: category}
  region: {col: region}
date: {col: day, default: all}
ranges:
  x: {col: x}
  y: {col: y}
  tick: {col: tick}
  qty: {col: qty}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - type: vega
    title: Daily sales
    select: {x: date}
    sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
${[["Ascending days", "ascending"], ["Descending days", "descending"], ["Mixed days", "{field: ord}"]].map(([title, sort]) => `  - type: vega
    title: ${title}
    select: {x: date}
    sql: "SELECT day, amount, CASE amount WHEN 3 THEN 4 WHEN 4 THEN 3 ELSE amount END AS ord FROM sales WHERE {{filters:sales}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: ordinal, sort: ${sort}}
        y: {field: amount, type: quantitative}
`).join("")}  - {type: kpi, title: Calendar total, sql: "SELECT SUM(amount) AS value FROM calendar WHERE {{filters:calendar}}"}
  - type: vega
    title: Calendar days
    select: {x: date}
    sql: "SELECT day, amount FROM calendar WHERE {{filters:calendar}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Points
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
  - {type: kpi, title: Many rows, sql: "SELECT COUNT(*) AS value FROM many_points WHERE {{filters:many_points}}"}
  - type: vega
    title: Many points
    select: {x: x, y: y}
    sql: "SELECT x, y FROM many_points WHERE {{filters:many_points}} ORDER BY x"
    spec:
      mark: point
      encoding:
        x: {field: x, type: quantitative, scale: {domain: [0, 100]}}
        y: {field: y, type: quantitative, scale: {domain: [0, 100]}}
  - type: vega
    title: Authored interval
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
  - type: vega
    title: Authored scale
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
        - {name: viewport, select: {type: interval, encodings: [x], translate: false}, bind: scales}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
  - {type: kpi, title: Ranked total, sql: "SELECT SUM(amount) AS value FROM ranked WHERE {{filters:ranked}}"}
  - type: vega
    title: Ranked numbers
    select: {x: tick}
    sql: "SELECT tick, amount, ord FROM ranked WHERE {{filters:ranked}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: tick, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Ascending total, sql: "SELECT SUM(amount) AS value FROM ascending WHERE {{filters:ascending}}"}
  - type: vega
    title: Ascending numbers
    select: {x: tick}
    sql: "SELECT tick, amount, ord FROM ascending WHERE {{filters:ascending}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: tick, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Ordinal date total, sql: "SELECT SUM(amount) AS value FROM ordinal_dates WHERE {{filters:ordinal_dates}}"}
  - type: vega
    title: Ordinal dates
    select: {x: date}
    sql: "SELECT day, amount, ord FROM ordinal_dates WHERE {{filters:ordinal_dates}} ORDER BY ord"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: ordinal, sort: {field: ord}}
        y: {field: amount, type: quantitative}
  - {type: kpi, title: Quantity rows, sql: "SELECT COUNT(*) AS value FROM quantities WHERE {{filters:quantities}}"}
  - type: vega
    title: Quantities
    select: {x: qty}
    sql: "SELECT qty FROM quantities WHERE {{filters:quantities}} ORDER BY qty"
    spec:
      mark: point
      encoding:
        x: {field: qty, type: quantitative}
${[["Category", "categories"], ["Missing category", "missing_categories"]].map(([title, source]) => `  - {type: kpi, title: ${title} total, sql: "SELECT SUM(amount) AS value FROM ${source} WHERE {{filters:${source}}}"}
  - type: vega
    title: ${title} points
    select: {x: category}
    sql: "SELECT category, amount FROM ${source} WHERE {{filters:${source}}} ORDER BY category"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
`).join("")}  - {type: kpi, title: Region total, sql: "SELECT SUM(amount) AS value FROM region_sales WHERE {{filters:region_sales}}"}
  - type: vega
    title: Region bars
    select: {x: category}
    sql: "SELECT category, amount FROM region_sales WHERE {{filters:region_sales}} ORDER BY category"
    spec:
      mark: bar
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
  - type: vega
    title: Authored days
    sql: "SELECT day, amount FROM sales ORDER BY day"
    spec:
      params: [{name: viewport, select: {type: interval, encodings: [x]}, bind: scales}]
      mark: point
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
`);
    file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
  });
  test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tile = (page, name) => page.getByRole("group", { name, exact: true });
  const dayX = async (page, index) => {
    const marks = tile(page, "Daily sales").locator("g.mark-symbol path");
    await expect(marks).toHaveCount(10);
    const box = await marks.nth(index - 1).boundingBox();
    return box.x + box.width / 2;
  };
  const dayY = async page => {
    const box = await tile(page, "Daily sales").locator("g.mark-line path").first().boundingBox();
    return box.y + box.height / 2;
  };
  test("Vega date selection previews a move and commits once", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales"), sales = tile(page, "Sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(sales.getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await expect(sales.getByText("12", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
    expect(await hashWrites(page)).toBe(0);
    await page.mouse.up();
    await expect.soft(sales.getByText("18", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    await expect(chart.locator("g.mark-symbol path")).toHaveCount(10);
  });
  test("a Vega replacement stays a replacement after entering the selected frame", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = Math.ceil(await dayX(page, 7)) + 1, to = Math.ceil(await dayX(page, 4)) + 1, y = await dayY(page);
    await page.mouse.move(from, y); await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-04..2025-01-07");
    await expect.soft(tile(page, "Sales").getByText("22", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega selection moving at the data edge preserves width", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-01-08..2025-01-09");
    await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible();
    const eight = await dayX(page, 8), nine = await dayX(page, 9), ten = await dayX(page, 10), y = await dayY(page);
    await page.mouse.move((eight + nine) / 2, y); await page.mouse.down();
    await page.mouse.move(ten, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-09..2025-01-10");
    await expect.soft(tile(page, "Sales").getByText("19", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega date selection moves across a month in whole days", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-02-24..2025-02-28");
    const chart = tile(page, "Calendar days");
    await expect(tile(page, "Calendar total").getByText("35", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(19);
    const boxes = await Promise.all([6, 13].map(i => marks.nth(i).boundingBox()));
    const line = await chart.locator("g.mark-line path").first().boundingBox();
    const y = line.y + line.height / 2;
    await page.mouse.move(boxes[0].x + boxes[0].width / 2, y); await page.mouse.down();
    await page.mouse.move(boxes[1].x + boxes[1].width / 2, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-03-03..2025-03-07");
    await expect.soft(tile(page, "Calendar total").getByText("70", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const fixture of [
    { name: "small", expression: "i * 1e-16", min: "0", max: "1e-15", initial: "2e-16..4e-16", expected: "3e-16..5e-16" },
    { name: "large", expression: "1000000000000 + i * 0.001", min: "1000000000000", max: "1000000000000.01", initial: "1000000000000.002..1000000000000.004", expected: "1000000000000.003..1000000000000.005" },
    { name: "tiny", expression: "i * 1e-102", min: "0", max: "1e-101", initial: "2e-102..4e-102", expected: "3e-102..5e-102" },
  ]) test(`Vega moving ${fixture.name} numeric steps preserves the range`, async ({ page }) => {
    await countHashWrites(page);
    fs.writeFileSync(path.join(dir, "step.yaml"), `title: Step ticks
sources:
  ticks: {read: "(SELECT ${fixture.expression} AS tick, i AS value FROM generate_series(0, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [${fixture.min}, ${fixture.max}]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "step.yaml", "--offline", "--out", "step.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(`${pathToFileURL(path.join(dir, "step.html")).href}#tick=${fixture.initial}`);
    const chart = tile(page, "Ticks");
    await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
    expect((await pageHash(page))).toBe(`#tick=${fixture.initial}`);
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(11);
    const [a, b] = await Promise.all([3, 4].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
    await page.mouse.up();
    const result = decodeURIComponent((await pageHash(page))).slice(6);
    if (fixture.name === "tiny") {
      expect.soft([fixture.initial, fixture.expected]).toContain(result);
      if (result === fixture.initial) expect.soft(await hashWrites(page)).toBe(0);
    } else expect.soft(result).toBe(fixture.expected);
    await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega moving a decimal range retains inclusive endpoints", async ({ page }) => {
    fs.writeFileSync(path.join(dir, "decimal.yaml"), `title: Decimal ticks
sources:
  ticks: {read: "(SELECT i / 10.0 AS tick, i AS value FROM generate_series(0, 10) t(i) UNION ALL SELECT 1.2345678901234567, 12)"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [0, 1]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "decimal.yaml", "--offline", "--out", "decimal.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(`${pathToFileURL(path.join(dir, "decimal.html")).href}#tick=0.4..0.6`);
    const chart = tile(page, "Ticks");
    await expect(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible();
    expect((await pageHash(page))).toBe("#tick=0.4..0.6");
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(12);
    const [a, b] = await Promise.all([5, 7].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#tick=0.6..0.8");
    await expect.soft(tile(page, "Rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const { limit, low, high, from, to } of [
    { limit: 1000, low: 111, high: 226, from: 168, to: 188 },
    { limit: 50, low: 11, high: 22, from: 16, to: 18 },
  ]) test(`Vega moves large integer bounds exactly over ${limit} ticks`, async ({ page }) => {
    fs.writeFileSync(path.join(dir, "ticks.yaml"), `title: Precise Vega ticks
sources:
  ticks: {read: "(SELECT 1000000000000000::BIGINT + i AS tick, i AS value FROM generate_series(0, ${limit}) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [1000000000000000, ${1000000000000000 + limit}]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "ticks.yaml", "--offline", "--out", "ticks.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 1440, height: 900 });
    const base = 1000000000000000n;
    await page.goto(pathToFileURL(path.join(dir, "ticks.html")).href + `#tick=${base + BigInt(low)}..${base + BigInt(high)}`);
    const chart = tile(page, "Ticks");
    await expect(tile(page, "Rows").getByText(String(high - low + 1), { exact: true })).toBeVisible();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(limit + 1);
    const [a, b] = await Promise.all([from, to].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 }); await page.mouse.up();
    const bounds = new URLSearchParams((await pageHash(page)).slice(1)).get("tick").split("..").map(BigInt);
    expect.soft(bounds[0]).toBeGreaterThan(base + BigInt(low));
    expect.soft(bounds[1] - bounds[0]).toBe(BigInt(high - low));
    if (limit === 50) expect.soft(bounds).toEqual([base + 13n, base + 24n]);
  });
  for (const { title, total, count } of [
    { title: "Category points", total: "Category total", count: 4 },
    { title: "Missing category points", total: "Missing category total", count: 5 },
  ]) test(`a single category on ${title} moves to the next category`, async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#category=B");
    const chart = tile(page, title);
    await expect(tile(page, total).getByText("2", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(count);
    const [b, c] = await Promise.all([1, 2].map(i => marks.nth(i).boundingBox()));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2, b.y + b.height / 2, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#category=C");
    await expect.soft(tile(page, total).getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega ignores null coordinates when clamping a moved range", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#qty=10..30");
    const chart = tile(page, "Quantities");
    await expect(tile(page, "Quantity rows").getByText("3", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const [ten, twenty] = await Promise.all([0, 1].map(i => marks.nth(i).boundingBox()));
    await page.mouse.move(twenty.x + twenty.width / 2, twenty.y + twenty.height / 2); await page.mouse.down();
    await page.mouse.move(ten.x + ten.width / 2, ten.y + ten.height / 2, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#qty=10..30");
    await expect.soft(tile(page, "Quantity rows").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("Vega tooltip does not cover held preview endpoints and returns on hover", async ({ page }) => {
    const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("        y: {field: amount, type: quantitative}\n", "        y: {field: amount, type: quantitative}\n        tooltip: [{field: amount, type: quantitative}]\n");
    fs.writeFileSync(path.join(dir, "tooltip.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "tooltip.yaml", "--offline", "--out", "tooltip.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 320, height: 844 });
    await countHashWrites(page);
    await page.goto(pathToFileURL(path.join(dir, "tooltip.html")).href + "#date=2025-01-03..2025-01-05");
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const chart = tile(page, "Daily sales");
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const mark = chart.locator("g.mark-symbol path").nth(7);
    await expect(mark).toBeVisible();
    await mark.hover();
    const tip = page.locator("#vg-tooltip-element");
    await expect(tip).toBeVisible({ timeout: 5000 });
    await expect(tip).toContainText("8");
    const from = await dayX(page, 4), to = await dayX(page, 6), frame = await chart.locator("g.role-frame path").first().boundingBox();
    const y = frame.y + frame.height * 0.05;
    await page.mouse.move(from, y); await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    for (const date of ["2025-01-05", "2025-01-07"]) {
      const endpoint = chart.getByText(date, { exact: true });
      await expect(endpoint).toBeVisible({ timeout: 5000 });
      const overlap = await endpoint.evaluate((node, date) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let text;
        while ((text = walker.nextNode()) && !text.data.includes(date)) {}
        const range = document.createRange(), start = text.data.indexOf(date);
        range.setStart(text, start); range.setEnd(text, start + date.length);
        const a = range.getBoundingClientRect(), tip = document.querySelector("#vg-tooltip-element"), b = tip.getBoundingClientRect(), style = getComputedStyle(tip);
        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      }, date);
      expect.soft(overlap, date).toBe(false);
    }
    await page.mouse.up();
    expect(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
    await expect(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
    expect(await hashWrites(page)).toBe(1);
    await mark.hover();
    await expect(tip).toBeVisible({ timeout: 5000 });
    await expect(tip).toContainText("8");
    const moveFrom = await dayX(page, 6), moveTo = await dayX(page, 8);
    await page.mouse.move(moveFrom, y); await page.mouse.down();
    await page.mouse.move(moveTo, y, { steps: 8 });
    await expect(chart.getByText("2025-01-07", { exact: true })).toBeVisible();
    await expect(chart.getByText("2025-01-09", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
    expect(await hashWrites(page)).toBe(1);
    await page.keyboard.press("Escape"); await page.mouse.up();
    expect(await pageHash(page)).toBe("#date=2025-01-05..2025-01-07");
    expect(await hashWrites(page)).toBe(1);
    await expect(tile(page, "Sales").getByText("18", { exact: true })).toBeVisible();
    await mark.hover();
    await expect(tip).toBeVisible({ timeout: 5000 });
    await expect(tip).toContainText("8");
  });
  test.describe("Vega hover after cancelled edits", () => {
    test.use({ hasTouch: true });
    for (const exit of ["lost release", "tab switch", "pointercancel", "second contact"]) test(`Vega restores hover after ${exit}`, async ({ page }) => {
      const yaml = `title: Editable Vega
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
date: {col: day, default: all}
layout: tabs
sections:
  - title: Overview
    tiles:
      - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
      - type: vega
        title: Daily sales
        select: {x: date}
        sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"
        spec:
          mark: {type: line, point: true}
          encoding:
            x: {field: day, type: temporal, scale: {type: utc}}
            y: {field: amount, type: quantitative}
            tooltip: [{field: amount, type: quantitative}]
  - title: Detail
    tiles:
      - {type: kpi, title: Detail sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
`;
      fs.writeFileSync(path.join(dir, "exit.yaml"), yaml);
      execFileSync(cliCommand, cliArgs(["build", "exit.yaml", "--offline", "--out", "exit.html"]), { cwd: dir, stdio: "pipe" });
      await countHashWrites(page);
      await page.goto(pathToFileURL(path.join(dir, "exit.html")).href + "#date=2025-01-03..2025-01-05");
      const chart = tile(page, "Daily sales"), tip = page.locator("#vg-tooltip-element");
      await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
      await chart.scrollIntoViewIfNeeded();
      const mark = chart.locator("g.mark-symbol path").nth(7);
      await mark.hover();
      await expect(tip).toBeVisible();
      await expect(tip).toContainText("8");
      const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
      const cdp = await page.context().newCDPSession(page);
      await page.evaluate(() => document.addEventListener("pointerdown", e => { window.brushPointer = e.pointerId; }, true));
      if (exit === "second contact") {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to, y, id: 1 }] });
      } else {
        await page.mouse.move(from, y); await page.mouse.down();
        await page.mouse.move(to, y, { steps: 8 });
      }
      await expect(chart.getByText("2025-01-07", { exact: true })).toBeVisible({ timeout: 5000 });
      if (exit === "second contact") {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: to, y, id: 1 }, { x: to + 30, y, id: 2 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else if (exit === "pointercancel") {
        await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointercancel", { pointerId: window.brushPointer, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, bubbles: true })), { x: to, y });
        await page.mouse.up();
      } else if (exit === "tab switch") {
        await page.getByRole("tab", { name: "Detail" }).focus();
        await page.keyboard.press("Enter"); await page.mouse.up();
        await page.getByRole("tab", { name: "Overview" }).click();
      } else {
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: to + 1, y, button: "none", buttons: 0 });
        await page.mouse.up();
      }
      await expect.soft(chart.getByText("2025-01-07", { exact: true })).toBeHidden();
      expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
      if (exit === "tab switch") {
        expect.soft(await page.evaluate(() => window.rangeChanges.map(hash => Object.fromEntries(new URLSearchParams(hash.slice(1)))))).toEqual([
          { date: "2025-01-03..2025-01-05", tab: "2" },
          { date: "2025-01-03..2025-01-05" },
        ]);
      } else expect.soft(await hashWrites(page)).toBe(0);
      await mark.hover();
      await expect.soft(tip).toBeVisible({ timeout: 5000 });
      await expect.soft(tip).toContainText("8");
    });
  });
  test("Vega Escape cancels a resize and the next resize stays locked at its starting edge", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 5), to = await dayX(page, 7), y = await dayY(page);
    await page.mouse.move(from, y); await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.keyboard.press("Escape"); await page.mouse.up();
    expect(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
    expect(await hashWrites(page)).toBe(0);
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    await page.mouse.move(from, y); await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-07");
    await expect.soft(tile(page, "Sales").getByText("25", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
  for (const cut of [2, 1.002]) test(`a clipped Vega rectangle edge moves without resizing the hidden bound (zoom ${cut})`, async ({ page }) => {
    await page.context().setOffline(true);
    if (cut === 1.002) await page.setViewportSize({ width: 390, height: 844 });
    const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("    title: Points\n", "    title: Points\n    id: points\n");
    fs.writeFileSync(path.join(dir, "zoom.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "zoom.yaml", "--offline", "--out", "zoom.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(path.join(dir, "zoom.html")).href + `#x=1..3&y=1..3&zoom=points:${cut}..4`);
    const chart = tile(page, "Points");
    await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const frame = await chart.locator("g.role-frame path").first().boundingBox();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const [b, c] = await Promise.all([1, 2].map(i => marks.nth(i).boundingBox()));
    if (cut === 2) expect(Math.abs(b.x + b.width / 2 - frame.x), "zoom places x=2 at the left plot edge").toBeLessThan(2);
    const start = { x: frame.x + 2, y: (b.y + b.height / 2 + c.y + c.height / 2) / 2 };
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 34, start.y, { steps: 8 }); await page.mouse.up();
    const params = new URLSearchParams((await pageHash(page)).slice(1));
    const [low, high] = params.get("x").split("..").map(Number);
    expect.soft(low).toBeGreaterThan(1);
    expect.soft(high - low).toBeCloseTo(2, 8);
    expect.soft(params.get("y")).toBe("1..3");
  });
  test("an outside-plot Vega press dismisses a table column menu without filtering", async ({ page }) => {
    await page.context().setOffline(true);
    const yaml = `title: Menu dismissal
sources:
  sales: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Sales, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - type: vega
    title: Daily sales
    select: {x: date}
    sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
  - {type: table, title: Rows, sql: "SELECT day, amount FROM sales WHERE {{filters:sales}} ORDER BY day"}
`;
    fs.writeFileSync(path.join(dir, "menu.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "menu.yaml", "--offline", "--out", "menu.html"]), { cwd: dir, stdio: "pipe" });
    await countHashWrites(page);
    await page.goto(pathToFileURL(path.join(dir, "menu.html")).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales"), table = page.getByRole("group", { name: /^Rows(?: ·|$)/ });
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    await table.scrollIntoViewIfNeeded();
    await table.getByRole("button", { name: "Options for day", exact: true }).click({ timeout: 10000 });
    await expect(table.getByRole("menu")).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const frame = await chart.locator("g.role-frame path").first().boundingBox();
    await page.mouse.click(frame.x - 3, frame.y + frame.height / 2);
    await expect.soft(table.getByRole("menu")).toBeHidden({ timeout: 5000 });
    expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
    expect.soft(await hashWrites(page)).toBe(0);
  });
  test("Vega rectangle corner stays a two-axis resize when dragged into its interior", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..3&y=1..3");
    const chart = tile(page, "Points"), total = tile(page, "Total");
    await expect(total.getByText("111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const [two, three] = await Promise.all([1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const start = point(three), end = point(two);
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await expect(total.getByText("111", { exact: true })).toBeVisible();
    expect(await hashWrites(page)).toBe(0);
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#x=1..2&y=1..2");
    await expect.soft(total.getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
  test("Vega rectangle moves both axes atomically", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, "Points"), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    await total.evaluate(node => {
      window.totalValues = [];
      new MutationObserver(() => window.totalValues.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
    });
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 });
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    expect(await hashWrites(page)).toBe(0);
    await page.mouse.up();
    await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await pageHash(page)).toBe("#x=2..3&y=2..3");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    expect.soft(await page.evaluate(() => window.totalValues.every(value => (value.match(/[\d,]+/g) || []).every(number => ["11", "110"].includes(number))))).toBe(true);
  });
  test.describe("Vega rectangle edit cancellation", () => {
    test.use({ hasTouch: true });
    test("a second finger cancels the tentative move without a selection or click", async ({ page }) => {
      await countHashWrites(page);
      await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
      await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
      const chart = tile(page, "Points");
      await chart.scrollIntoViewIfNeeded();
      const marks = chart.locator("g.mark-symbol path");
      await expect(marks).toHaveCount(4);
      const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
      const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
      const [a, b, c] = boxes.map(point);
      const first = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, id: 1 };
      const moved = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2, id: 1 };
      await chart.getByLabel("Vega visualization").evaluate(node => { window.gestureClicks = 0; node.addEventListener("click", () => window.gestureClicks++); });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [moved] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moved, { x: moved.x + 30, y: moved.y, id: 2 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(500);
      expect.soft(await page.evaluate(() => window.gestureClicks)).toBe(0);
      expect.soft(await pageHash(page)).toBe("#x=1..2&y=1..2");
      expect.soft(await hashWrites(page)).toBe(0);
      await expect.soft(tile(page, "Total").getByText("11", { exact: true })).toBeVisible();
    });
  });
  for (const { width, size, last } of [{ width: 390, size: "100%", last: 10 }, { width: 1440, size: "100%", last: 10 }, { width: 390, size: "100%", last: 30 }, { width: 320, size: "200%", last: 10 }]) test(`a single Vega day at the plot edge moves without growing at ${width}px with ${last} days`, async ({ page }) => {
    const date = day => `2025-01-${String(day).padStart(2, "0")}`;
    if (last === 30) {
      const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
      fs.writeFileSync(path.join(dir, "thirty.yaml"), yaml);
      execFileSync(cliCommand, cliArgs(["build", "thirty.yaml", "--offline", "--out", "thirty.html"]), { cwd: dir, stdio: "pipe" });
    }
    await page.setViewportSize({ width, height: 900 });
    await page.goto(pathToFileURL(last === 30 ? path.join(dir, "thirty.html") : file).href + `#date=${date(last)}..${date(last)}`);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    const chart = tile(page, "Daily sales");
    await expect(tile(page, "Sales").getByText(String(last), { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(last);
    const [a, b] = await Promise.all([last - 1, last - 2].map(i => marks.nth(i).boundingBox()));
    const from = a.x + a.width / 2, to = b.x + b.width / 2, y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe(`#date=${date(last - 1)}..${date(last - 1)}`);
    await expect.soft(tile(page, "Sales").getByText(String(last - 1), { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test.describe("Vega line plot boundary", () => {
    test.use({ hasTouch: true });
    for (const input of ["mouse", "touch"]) test(`${input}: one pixel below the Vega line plot cannot start an edit`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const chart = tile(page, "Daily sales");
    await chart.scrollIntoViewIfNeeded();
    const from = await dayX(page, 4), to = await dayX(page, 6);
    const frame = await chart.locator("g.role-frame path").first().boundingBox();
    const y = Math.ceil(frame.y + frame.height) + 1;
    if (input === "mouse") {
      await page.mouse.move(Math.round(from), y);
      await page.mouse.down();
      await page.mouse.move(Math.round(to), y - 15, { steps: 8 });
      await page.mouse.up();
    } else {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(from), y }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: Math.round(to), y: y - 15 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    expect.soft(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    });
  });
  for (const fixture of [{ width: 320, size: "200%", first: 9, last: 10 }, { width: 390, size: "100%", first: 29, last: 30 }, { width: 1440, size: "100%", first: 29, last: 30 }]) test(`Vega visible left grip resizes an edge selection at ${fixture.width}px`, async ({ page }) => {
    const date = day => `2025-01-${String(day).padStart(2, "0")}`;
    if (fixture.last === 30) {
      const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
      fs.writeFileSync(path.join(dir, "thirty.yaml"), yaml);
      execFileSync(cliCommand, cliArgs(["build", "thirty.yaml", "--offline", "--out", "thirty.html"]), { cwd: dir, stdio: "pipe" });
    }
    await page.setViewportSize({ width: fixture.width, height: 900 });
    await page.goto(pathToFileURL(fixture.last === 30 ? path.join(dir, "thirty.html") : file).href + `#date=${date(fixture.first)}..${date(fixture.last)}`);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fixture.size);
    const chart = tile(page, "Daily sales");
    await expect(tile(page, "Sales").getByText(String(fixture.first + fixture.last), { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(fixture.last);
    const [a, b] = await Promise.all([fixture.first - 1, fixture.last - 1].map(i => marks.nth(i).boundingBox()));
    const left = a.x + a.width / 2, right = b.x + b.width / 2;
    const grips = await chart.locator("i").evaluateAll(nodes => nodes.map(node => {
      const r = node.getBoundingClientRect(), s = getComputedStyle(node);
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: s.visibility === "visible" && s.display !== "none" };
    }).filter(r => r.visible && r.width > 0 && r.height > r.width));
    const grip = grips.find(r => Math.abs(r.x - left) < Math.abs(r.x - right));
    expect(grip, "the left compact grip is painted").toBeTruthy();
    const press = { x: grip.x - grip.width / 2 + 1, y: grip.y };
    await page.mouse.move(press.x, press.y);
    expect(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, press)).toMatch(/resize/);
    await page.mouse.down();
    await page.mouse.move(press.x - (right - left), press.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe(`#date=${date(fixture.first - 1)}..${date(fixture.last)}`);
    await expect.soft(tile(page, "Sales").getByText(String(fixture.first - 1 + fixture.first + fixture.last), { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("narrow Vega edge painted grip resizes only that bound", async ({ page }) => {
    const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
    fs.writeFileSync(path.join(dir, "thirty-grip.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "thirty-grip.yaml", "--offline", "--out", "thirty-grip.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(pathToFileURL(path.join(dir, "thirty-grip.html")).href + "#date=2025-01-27..2025-01-30");
    await expect(tile(page, "Sales").getByText("114", { exact: true })).toBeVisible();
    const chart = tile(page, "Daily sales");
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(30);
    const [before, last] = await Promise.all([28, 29].map(i => marks.nth(i).boundingBox()));
    const end = last.x + last.width / 2;
    const grips = await chart.locator("i").evaluateAll(nodes => nodes.map(node => {
      const r = node.getBoundingClientRect(), style = getComputedStyle(node);
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, visible: style.visibility === "visible" && style.display !== "none" };
    }).filter(r => r.visible && r.width > 0 && r.height > r.width));
    const grip = grips.find(r => Math.abs(r.x - end) < 10);
    expect(grip, "the right-hand compact grip is painted").toBeTruthy();
    const pressX = grip.x + grip.width / 2 - 1;
    await page.mouse.move(pressX, grip.y);
    await page.mouse.down();
    await page.mouse.move(pressX - 2 * (last.x - before.x), grip.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-27..2025-01-28");
    await expect.soft(tile(page, "Sales").getByText("55", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("narrow Vega edge interior moves the band instead of replacing it", async ({ page }) => {
    const yaml = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8").replace("generate_series(1, 10)", "generate_series(1, 30)");
    fs.writeFileSync(path.join(dir, "thirty.yaml"), yaml);
    execFileSync(cliCommand, cliArgs(["build", "thirty.yaml", "--offline", "--out", "thirty.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(pathToFileURL(path.join(dir, "thirty.html")).href + "#date=2025-01-27..2025-01-30");
    await expect(tile(page, "Sales").getByText("114", { exact: true })).toBeVisible();
    const chart = tile(page, "Daily sales");
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(30);
    const [before, last] = await Promise.all([28, 29].map(i => marks.nth(i).boundingBox()));
    const frame = await chart.locator("g.role-frame path").first().boundingBox();
    const x = last.x + last.width / 2 - 5, y = frame.y + frame.height * 0.75;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 2 * (last.x - before.x), y, { steps: 8 });
    await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-25..2025-01-28");
    await expect.soft(tile(page, "Sales").getByText("106", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("small Vega rectangle centre moves both widths rather than resizing a corner", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(pathToFileURL(file).href + "#x=4..8&y=4..8");
    const chart = tile(page, "Many points");
    await expect(tile(page, "Many rows").getByText("5", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(101);
    const box = await marks.nth(6).boundingBox();
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y - 30, { steps: 8 });
    await page.mouse.up();
    const params = new URLSearchParams((await pageHash(page)).slice(1));
    for (const axis of ["x", "y"]) {
      const [low, high] = params.get(axis).split("..").map(Number);
      expect.soft(low).toBeGreaterThan(4);
      expect.soft(high - low).toBeCloseTo(4, 8);
    }
  });
  test("a newer external filter wins over a held Vega selection move", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.evaluate(() => { location.hash = "date=2025-01-08..2025-01-09"; });
    await expect(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
    await page.mouse.up();
    await page.getByRole("heading", { name: "Editable Vega" }).click();
    await expect.soft(tile(page, "Sales").getByText("17", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#date=2025-01-08..2025-01-09");
    expect.soft(await hashWrites(page)).toBe(0);

    await page.goto(pathToFileURL(file).href + "#category=B");
    const bars = tile(page, "Region bars");
    await expect(bars.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible();
    await bars.scrollIntoViewIfNeeded();
    const marks = bars.locator("g.role-mark.marks path");
    await expect(marks).toHaveCount(4);
    const [b, d] = await Promise.all([1, 3].map(i => marks.nth(i).boundingBox()));
    const barY = b.y + b.height - 2;
    await page.mouse.move(b.x + b.width / 2, barY);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width / 2, barY, { steps: 8 });
    await page.evaluate(() => { location.hash = "#category=B&region=NL"; });
    await expect(marks).toHaveCount(3, { timeout: 5000 });
    await page.mouse.up();
    expect.soft((await pageHash(page))).toBe("#category=B&region=NL");
    expect.soft(await hashWrites(page)).toBe(0);
    await expect.soft(tile(page, "Region total").getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test("a newer date wins when a held Vega replacement continues moving", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const seven = await dayX(page, 7), eight = await dayX(page, 8), nine = await dayX(page, 9), y = await dayY(page);
    await page.mouse.move(seven, y);
    await page.mouse.down();
    await page.mouse.move(eight, y, { steps: 8 });
    await page.evaluate(() => { location.hash = "date=2025-01-01..2025-01-02"; });
    await expect(tile(page, "Sales").getByText("3", { exact: true })).toBeVisible({ timeout: 5000 });
    await page.mouse.move(nine, y, { steps: 8 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect.soft((await pageHash(page))).toBe("#date=2025-01-01..2025-01-02");
    expect.soft(await hashWrites(page)).toBe(0);
  });
  test("cancelled Vega moves stay cancelled after an unrelated click", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
    const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
    await page.evaluate(() => document.addEventListener("pointerdown", event => { window.brushPointer = event.pointerId; }, true));
    for (const cancel of ["return", "Escape", "pointercancel"]) {
      await page.evaluate(() => { location.hash = "date=2025-01-03..2025-01-05"; window.rangeChanges = []; });
      await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
      await page.mouse.move(from, y);
      await page.mouse.down();
      await page.mouse.move(to, y, { steps: 8 });
      if (cancel === "return") await page.mouse.move(from, y, { steps: 8 });
      if (cancel === "Escape") await page.keyboard.press("Escape");
      if (cancel === "pointercancel") await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointercancel", { pointerId: window.brushPointer, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, bubbles: true })), { x: to, y });
      await page.mouse.up();
      await page.getByRole("heading", { name: "Editable Vega" }).click();
      await expect.soft(tile(page, "Sales").getByText("12", { exact: true }), cancel).toBeVisible({ timeout: 5000 });
      expect.soft((await pageHash(page)), cancel).toBe("#date=2025-01-03..2025-01-05");
      expect.soft(await hashWrites(page), cancel).toBe(0);
    }
  });
  test("a second finger cancels a Vega selection move", async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    try {
      await countHashWrites(page);
      await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-05");
      await expect(tile(page, "Daily sales").getByLabel("Vega visualization").locator("svg")).toBeVisible();
      await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
      const from = await dayX(page, 4), to = await dayX(page, 6), y = await dayY(page);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      for (const second of ["plot", "header"]) {
        await page.evaluate(() => { location.hash = "date=2025-01-03..2025-01-05"; window.rangeChanges = []; });
        await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible();
        const heading = await page.getByRole("heading", { name: "Editable Vega" }).boundingBox();
        const other = second === "plot" ? { x: to + 30, y, id: 2 } : { x: heading.x + heading.width / 2, y: heading.y + heading.height / 2, id: 2 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: to, y, id: 1 }, other] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.getByRole("heading", { name: "Editable Vega" }).tap();
        await expect.soft(tile(page, "Sales").getByText("12", { exact: true }), second).toBeVisible();
        expect.soft((await pageHash(page)), second).toBe("#date=2025-01-03..2025-01-05");
        expect.soft(await hashWrites(page), second).toBe(0);
      }
    } finally { await context.close(); }
  });
  for (const fixture of [{ name: "decimal", expression: "i / 10.0", max: 1, expected: "0..1" }, { name: "integer", expression: "i", max: 10, expected: "0..10" }]) test(`a new Vega ${fixture.name} selection uses the intended endpoints`, async ({ page }) => {
    fs.writeFileSync(path.join(dir, "ordinary.yaml"), `title: Ordinary ticks
sources:
  ticks: {read: "(SELECT ${fixture.expression} AS tick, i AS value FROM generate_series(0, 10) t(i))"}
ranges:
  tick: {col: tick}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM ticks WHERE {{filters:ticks}}"}
  - type: vega
    title: Ticks
    select: {x: tick}
    sql: "SELECT tick, value FROM ticks WHERE {{filters:ticks}} ORDER BY tick"
    spec:
      mark: point
      encoding:
        x: {field: tick, type: quantitative, scale: {domain: [0, ${fixture.max}]}}
        y: {field: value, type: quantitative}
`);
    execFileSync(cliCommand, cliArgs(["build", "ordinary.yaml", "--offline", "--out", "ordinary.html"]), { cwd: dir, stdio: "pipe" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pathToFileURL(path.join(dir, "ordinary.html")).href);
    const chart = tile(page, "Ticks");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Rows").getByText("11", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("");
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(11);
    const [a, b] = await Promise.all([0, 10].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const y = plot.y + plot.height / 2;
    await page.mouse.move(a.x + a.width / 2, y); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe(`#tick=${fixture.expected}`);
    await expect.soft(tile(page, "Rows").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const fixture of [{ title: "Ranked numbers", total: "Ranked total", initial: "130", count: 7, target: 4 }, { title: "Ascending numbers", total: "Ascending total", initial: "90", count: 5, target: 3 }]) test(`Vega ${fixture.title} with a missing category: a drag does not write NaN`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(pathToFileURL(file).href + "#tick=1..2");
    const chart = tile(page, fixture.title), total = tile(page, fixture.total);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText(fixture.initial, { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#tick=1..2");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator("g.role-axis-label text").getByText("null", { exact: true })).toBeVisible();
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeDisabled();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(fixture.count);
    const [a, b] = await Promise.all([1, fixture.target].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.getByLabel("Vega visualization").boundingBox();
    const from = { x: a.x + a.width / 2, y: plot.y + plot.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, from.y, { steps: 8 });
    await page.mouse.up();
    expect.soft(decodeURIComponent(await pageHash(page))).not.toContain("NaN");
    await expect.soft(total.getByText(/^[\d,]+$/, { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const title of ["Ascending days", "Descending days"]) test(`Vega ${title} ordinal selections can be edited`, async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-01-03..2025-01-04");
    const chart = tile(page, title);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("7", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-03..2025-01-04");
    await expect(tile(page, "Mixed days").getByRole("button", { name: "Edit selection", exact: true })).toBeDisabled();
    await expect(tile(page, "Ordinal dates").getByRole("button", { name: "Edit selection", exact: true })).toBeDisabled();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled({ timeout: 5000 });
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("date maximum", { exact: true }).fill("2025-01-05");
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible(); // 3 + 4 + 5
    expect(await pageHash(page)).toBe("#date=2025-01-03..2025-01-05");
  });

  test("a Vega ordinal date selection with a missing category: a drag gives a valid range", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#date=2025-01-01..2025-01-02");
    const chart = tile(page, "Ordinal dates"), total = tile(page, "Ordinal date total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("90", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-01..2025-01-02");
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator("g.role-axis-label text").getByText("null", { exact: true })).toBeVisible();
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeDisabled();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(5);
    const [a, b] = await Promise.all([3, 4].map(i => marks.nth(i).boundingBox()));
    const plot = await chart.locator("g.role-frame path").first().boundingBox();
    const from = { x: Math.max(a.x + a.width / 2 - 3, plot.x + 1), y: plot.y + plot.height / 2 };
    await page.mouse.move(from.x, from.y);
    expect.soft(await page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x, p.y)).cursor, from)).not.toMatch(/move|resize/);
    await page.mouse.down();
    await page.mouse.move(Math.min(b.x + b.width / 2 + 3, plot.x + plot.width - 1), from.y, { steps: 8 });
    await page.mouse.up();
    await expect.soft.poll(async () => decodeURIComponent(await pageHash(page)), { timeout: 5000 }).toBe("#date=2025-01-03..2025-01-04");
    await expect.soft(total.getByText("30", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  test.describe("Vega presses outside the plot", () => {
    test.use({ hasTouch: true });
    for (const input of ["mouse", "touch"]) test(`a ${input} swipe below a Vega scatter plot leaves its selection unchanged`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      await countHashWrites(page);
      await page.goto(pathToFileURL(file).href + "#x=1..4&y=0..3");
      const chart = tile(page, "Points");
      await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
      await expect(tile(page, "Total").getByText("111", { exact: true })).toBeVisible();
      expect(await pageHash(page)).toBe("#x=1..4&y=0..3");
      await chart.scrollIntoViewIfNeeded();
      const frame = await chart.locator("g.role-frame path").first().boundingBox();
      const marks = chart.locator("g.mark-symbol path");
      const [a, b] = await Promise.all([0, 1].map(i => marks.nth(i).boundingBox()));
      const start = { x: Math.round(b.x + b.width / 2), y: Math.round(frame.y + frame.height + 11) };
      const end = { x: start.x, y: Math.round(start.y - (a.y - b.y)) };
      if (input === "mouse") {
        await page.mouse.move(start.x, start.y); await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up();
      } else {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      }
      expect.soft(await pageHash(page)).toBe("#x=1..4&y=0..3");
      await expect.soft(tile(page, "Total").getByText("111", { exact: true })).toBeVisible({ timeout: 5000 });
      expect.soft(await hashWrites(page)).toBe(0);
    });
  });
  test("a drag from a Vega line chart axis label leaves its selection unchanged", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#date=2025-01-01..2025-01-05");
    const chart = tile(page, "Daily sales");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#date=2025-01-01..2025-01-05");
    await chart.scrollIntoViewIfNeeded();
    const label = chart.locator("g.role-axis-label text").getByText("8", { exact: true });
    await expect(label).toBeVisible();
    const box = await label.boundingBox();
    const first = await dayX(page, 1), second = await dayX(page, 2);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 2 * (second - first), start.y, { steps: 8 }); await page.mouse.up();
    expect.soft(await pageHash(page)).toBe("#date=2025-01-01..2025-01-05");
    await expect.soft(tile(page, "Sales").getByText("15", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft(await hashWrites(page)).toBe(0);
  });
  test("ordinary Vega month selection reaches the intended days", async ({ page }) => {
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, "Calendar days");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Calendar total").getByText("190", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(19);
    const boxes = await Promise.all([4, 8].map(i => marks.nth(i).boundingBox()));
    const line = await chart.locator("g.mark-line path").first().boundingBox();
    const y = line.y + line.height / 2;
    const quarterDay = (boxes[1].x - boxes[0].x) / 16;
    await page.mouse.move(boxes[0].x + boxes[0].width / 2 + quarterDay, y);
    await page.mouse.down();
    await page.mouse.move(boxes[1].x + boxes[1].width / 2 + quarterDay, y, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Calendar total").getByText("35", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  for (const title of ["Authored interval", "Authored scale"]) {
  test(`${title} moves its linked authored interval`, async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, title), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 });
    await page.mouse.up();
    await expect.soft(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect.soft((await pageHash(page))).toBe("#x=2..3&y=2..3");
    await expect.soft.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    await expect.soft.poll(() => marks.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity)), { timeout: 5000 }).toEqual(["0.3", "1", "1", "0.3"]);
  });
  test(`${title} accepts an ordinary rectangle`, async ({ page }) => {
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, title);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Total").getByText("1,111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    const dx = (c.x - b.x) * 0.1, dy = (b.y - c.y) * 0.1;
    await page.mouse.move(a.x - dx, a.y + dy);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y - dy, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
  });
  }
  test("authored Vega scale zoom leaves the selection unchanged", async ({ page }) => {
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, "Authored scale"), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const mark = marks.nth(1);
    const before = await mark.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await mark.boundingBox()).x, { timeout: 5000 }).not.toBe(before.x);
    await page.getByRole("heading", { name: "Editable Vega" }).click();
    await expect.soft(total.getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
    const params = new URLSearchParams((await pageHash(page)).slice(1));
    expect.soft(params.get("x")).toBe("1..2");
    expect.soft(params.get("y")).toBe("1..2");
  });
  test("ordinary Vega rectangle selects the intended points", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, "Points");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Total").getByText("1,111", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const point = b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const [a, b, c] = boxes.map(point);
    const dx = (c.x - b.x) * 0.1, dy = (b.y - c.y) * 0.1;
    await page.mouse.move(a.x - dx, a.y + dy);
    await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y - dy, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Total").getByText("11", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1); // both axes in one change
  });
  // Spec 0022 §3: ten days that end on 2025-01-10, so 7 days are Jan 4–10 and the longer shortcuts are the whole axis.
  test("Vega day shortcuts move the view, not the date filter, and leave an authored scale binding alone", async ({ page }) => {
    await page.goto(pathToFileURL(file).href);
    const chart = tile(page, "Daily sales"), sales = tile(page, "Sales").getByText("55", { exact: true });
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(sales).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    await chart.getByRole("button", { name: "Zoom", exact: true }).click();
    const button = name => chart.getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name, exact: true });
    const zoom = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
    await button("7 days").click();
    await expect.poll(zoom).toMatch(/:2025-01-04\.\.2025-01-10$/);
    await expect(button("7 days")).toBeDisabled();
    await expect(sales).toBeVisible();
    expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("date")).toBeNull();
    await button("90 days").click(); // clipped to the ten days there are
    await expect.poll(zoom).toBeNull();
    await button("Undo zoom").click();
    await expect.poll(zoom).toMatch(/:2025-01-04\.\.2025-01-10$/);
    await button("Undo zoom").click();
    await expect.poll(zoom).toBeNull();
    await expect(button("Undo zoom")).toBeDisabled();
    await expect(sales).toBeVisible();
    await page.keyboard.press("Escape");
    // The author's own viewport parameter is the tile's zoom: no panel, so no shortcuts.
    const authored = tile(page, "Authored days");
    await expect(authored.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    for (const name of ["Zoom", "7 days", "All"]) await expect(authored.getByRole("button", { name, exact: true })).toHaveCount(0);
  });
  // Spec 0022 §4 (#425): the guide only reads a view's scale. The points lie at x = 1, 2, 3, 4; the selection x 1..2, y 1..2 holds 11.
  test("a guide on a view with an authored selection and scale binding keeps both, and follows the author's zoom", async ({ page }) => {
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = tile(page, "Authored scale"), total = tile(page, "Total");
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const center = async i => (box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))(await marks.nth(i).boundingBox());
    const guide = chart.getByRole("slider", { name: "Authored scale: Guide" });
    // The line and its label are all the guide's layer holds.
    const shown = () => guide.evaluate(node => (([line, label]) => (line.checkVisibility() ? { x: (box => box.x + box.width / 2)(line.getBoundingClientRect()), label: label.textContent } : null))(node.children));
    const at = async (i, label) => {
      await expect.poll(async () => (await shown())?.label).toBe(label);
      await expect.poll(async () => Math.abs((await shown()).x - (await center(i)).x)).toBeLessThanOrEqual(1);
    };
    // The mouse beside the third point, no button held: the guide is on that point's x, and nothing is selected.
    const third = await center(2);
    await page.mouse.move(third.x + 4, third.y + 15);
    await page.mouse.move(third.x + 3, third.y + 15);
    await at(2, "3");
    // The author's own wheel zoom still works, and the guide stays on x = 3 where the scale now has it.
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center(2)).x, { timeout: 5000 }).not.toBe(third.x);
    await at(2, "3");
    // By keyboard: the plotted coordinates, one after the other.
    await guide.focus();
    await page.keyboard.press("End");
    const last = await guide.getAttribute("aria-valuetext");
    await page.keyboard.press("ArrowLeft");
    await expect(guide).toHaveAttribute("aria-valuetext", String(Number(last) - 1));
    await page.keyboard.press("Escape");
    await expect.poll(shown).toBeNull();
    await expect(guide).toBeFocused();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
    expect([params.get("x"), params.get("y")]).toEqual(["1..2", "1..2"]);
    // A number axis over categories has no guide.
    await expect(tile(page, "Region bars").getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Region bars").getByRole("slider")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
  test("ordinary Vega date selection reaches the intended days", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href);
    await expect(tile(page, "Daily sales").getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(tile(page, "Sales").getByText("55", { exact: true })).toBeVisible();
    const from = await dayX(page, 3), to = await dayX(page, 5), y = await dayY(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 8 });
    await page.mouse.up();
    await expect(tile(page, "Sales").getByText("12", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
  });
});

test("retained authored Vega scale translation does not pan during selection editing", async ({ page }) => {
  await page.context().setOffline(true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-pan-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Authored pan
name: authored-pan
sources:
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Authored pan
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
        - {name: viewport, select: {type: interval, encodings: [x]}, bind: scales}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
`);
    const file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    await countHashWrites(page);
    await page.goto(pathToFileURL(file).href + "#x=1..2&y=1..2");
    const chart = page.getByRole("group", { name: "Authored pan", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    await expect.poll(() => marks.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity)), { timeout: 5000 }).toEqual(["1", "1", "0.3", "0.3"]);
    const centre = async i => { const b = await marks.nth(i).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const [a, b, c] = await Promise.all([0, 1, 2].map(centre));
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2); await page.mouse.down();
    await page.mouse.move((b.x + c.x) / 2, (b.y + c.y) / 2, { steps: 8 }); await page.mouse.up();
    await expect(total.getByText("110", { exact: true })).toBeVisible({ timeout: 5000 });
    expect(await pageHash(page)).toBe("#x=2..3&y=2..3");
    await expect.poll(() => hashWrites(page), { timeout: 5000 }).toBe(1);
    expect(await Promise.all([0, 1, 2].map(centre))).toEqual([a, b, c]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a vega tile draws over its rows offline, and a click on a bar filters the dashboard", async ({ page }) => {
  const dir = path.join(root, "examples/vega-lite");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "vega-"));
  try {
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    const file = path.join(out, "vega.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    fs.rmSync(path.join(dir, "revenue.parquet")); // the page must not need the source

    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href);

    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$8,630.00")).toBeVisible();
    const bars = page.getByRole("group", { name: "Revenue by channel", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(3); // App, Store, Web, in SQL order
    await expect(page.getByRole("group", { name: "Revenue by month and channel", exact: true }).locator("svg g[class*='mark-'] path").first()).toBeVisible();

    const web = await bars.nth(2).boundingBox(); // the third bar is Web
    await page.mouse.click(web.x + web.width / 2, web.y + web.height / 2);
    await expect(kpi.getByText("$4,050.00")).toBeVisible(); // Web alone: 1200 + 1350 + 1500
    await expect(page).toHaveURL(/#channel=Web$/);
    await expect(bars).toHaveCount(1); // the tile follows its own filter, like a chart tile

    expect(requests).toEqual([]); // nothing left to fetch: the three UMD files are inlined
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(path.join(dir, "revenue.parquet"), { force: true });
  }
});

test("authored Vega selections work with an unplotted BIGINT list", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-bigint-list-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Bigint list
sources:
  points: {read: "(VALUES ('A',1,1,1),('B',2,2,10),('C',3,3,100),('D',4,4,1000)) t(name,x,y,id)"}
dims:
  name: {col: name}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Pick
    select: {x: name}
    sql: "SELECT name, x, y, [id::BIGINT, 7::BIGINT] AS metrics FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [name]}}
      mark: bar
      encoding:
        x: {field: name, type: nominal}
        y: {field: y, type: quantitative}
  - type: vega
    title: Interval
    select: {x: x, y: y}
    sql: "SELECT name, x, y, [id::BIGINT, 7::BIGINT] AS metrics FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.3}
`);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", "out.html"]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(path.join(dir, "out.html")).href);
    const pick = page.getByRole("group", { name: "Pick", exact: true });
    const interval = page.getByRole("group", { name: "Interval", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("1,111", { exact: true })).toBeVisible();
    await expect.soft(pick.getByText(/Do not know how to serialize a BigInt/)).toHaveCount(0, { timeout: 1000 });
    await expect.soft(interval.getByText(/Do not know how to serialize a BigInt/)).toHaveCount(0, { timeout: 1000 });
    const bars = pick.locator("g.mark-rect.role-mark path");
    await expect(bars).toHaveCount(4);
    await bars.nth(1).click();
    await expect(page).toHaveURL(/#name=B$/, { timeout: 5000 });
    await expect(total.getByText("10", { exact: true })).toBeVisible();
    await page.evaluate(() => { location.hash = ""; });
    await expect(total.getByText("1,111", { exact: true })).toBeVisible();
    await interval.scrollIntoViewIfNeeded();
    const marks = interval.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2].map(i => marks.nth(i).boundingBox()));
    const [a, b, c] = boxes.map(box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }));
    const dx = (c.x - b.x) * 0.1, dy = (b.y - c.y) * 0.1;
    await page.mouse.move(a.x - dx, a.y + dy); await page.mouse.down();
    await page.mouse.move(b.x + dx, b.y - dy, { steps: 8 }); await page.mouse.up();
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/#x=.*&y=/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0013 acceptance 6: examples/selection/vega.yaml over the twelve orders (Feb 790.00, Jan–Feb 1,490.00, Online 1,020.00).
test("a vega tile's selection sets the filters and follows them, and an author `pick` is the one selection", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-select-"));
  try {
    for (const file of ["make.sql", "vega.yaml"]) fs.copyFileSync(path.join(root, "examples/selection", file), path.join(dir, file));
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    const file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "vega.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    const requests = [];
    await page.route(t => !t.href.startsWith("file:") && !t.href.startsWith("data:"), route => (requests.push(route.request().url()), route.abort()));
    const errors = [];
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(file).href);
    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();

    // Drag February: from the February tick (1 Feb) to the March tick (1 Mar), half a day inside each end.
    const daily = page.getByRole("group", { name: "Daily revenue", exact: true });
    const chart = daily.getByLabel("Vega visualization", { exact: true }).locator("svg"); // the Vega view only: the Clear button has a decorative svg too
    await expect(chart).toHaveCount(1);
    const dragFebruary = async (release = "inside") => {
      const tick = async name => { const box = await daily.locator("g.role-axis-label text", { hasText: name }).first().boundingBox(); return box.x + box.width / 2; };
      const [feb, mar] = [await tick("February"), await tick("March")];
      const half = (mar - feb) / 56;
      const from = await page.getByLabel("From", { exact: true }).inputValue();
      const plot = await daily.locator("g.mark-line path").first().boundingBox();
      const y = plot.y + plot.height / 2;
      await page.mouse.move(feb + half, y);
      await page.mouse.down();
      await page.mouse.move((feb + mar) / 2, y, { steps: 5 });
      await page.mouse.move(mar - half, y, { steps: 5 });
      if (release === "outside") await page.mouse.move(mar - half, plot.y + plot.height + 150, { steps: 3 });
      await expect(page.getByLabel("From", { exact: true })).toHaveValue(from); // the filter is applied on release, not while dragging
      await page.mouse.up();
    };
    await dragFebruary();
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    await expect(kpi.getByText("$790.00")).toBeVisible();
    await expect(page).toHaveURL(/#date=2025-02-01\.\.2025-02-28$/);
    const rect = daily.locator("g.mark-rect.role-brush path, g.mark-rect path").first();

    // Typing January 1 – February 28 moves the brush (wider now) and keeps the same view.
    const before = await rect.boundingBox();
    await page.getByLabel("From", { exact: true }).fill("2025-01-01");
    await page.getByLabel("From", { exact: true }).press("Enter");
    await expect(kpi.getByText("$1,490.00")).toBeVisible();
    await expect.poll(async () => (await rect.boundingBox()).width).toBeGreaterThan(before.width * 1.5);
    await expect(chart).toHaveCount(1); // the same view: no second embed
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");

    // Another filter changes the rows (Online only): the live view is updated in place, and the next drag is still a gesture.
    await chart.evaluate(node => { node.dataset.live = "yes"; });
    await page.evaluate(() => { location.hash = "channel=Online"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(chart.and(page.locator("svg[data-live=yes]"))).toHaveCount(1); // the node that was there, not a second embed
    await dragFebruary("outside"); // released below the chart: the completed drag is applied all the same
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-02-01");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("2025-02-28");
    await expect(kpi.getByText("$340.00")).toBeVisible(); // Online in February: 120 + 220
    await expect(page).toHaveURL(/channel=Online/);
    await expect(page).toHaveURL(/date=2025-02-01\.\.2025-02-28/);
    await expect(chart.and(page.locator("svg[data-live=yes]"))).toHaveCount(1);

    // The author's `pick` is the only selection parameter; a click on Online sets channel.
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    const bars = page.getByRole("group", { name: "Revenue by channel", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(2); // Online, Retail
    await bars.nth(0).scrollIntoViewIfNeeded();
    const online = await bars.nth(0).boundingBox();
    await page.mouse.click(online.x + online.width / 2, online.y + online.height / 2);
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(page).toHaveURL(/#channel=Online$/);
    await expect(bars).toHaveCount(2); // the tile is not filtered by its own selection

    // A set restored from the address shades every selected mark (one tuple per value), a single value only its own.
    const opacities = () => bars.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
    await page.evaluate(() => { location.hash = "channel=Online&channel=Retail"; });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);
    await page.evaluate(() => { location.hash = "channel=Online"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "0.35"]);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);

    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Vega selection outside its zoomed window keeps exactly its filtered points lit", async ({ page }) => {
  test.setTimeout(240_000); // the added zoom/filter edit journeys extend this multi-fixture offline test
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-zoom-selection-"));
  try {
    const config = `title: Vega zoom selection
sources:
  points: {read: "(SELECT i AS x, i AS y FROM range(0, 101) t(i))"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Selected, sql: "SELECT COUNT(*) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Points
    select: {x: x, y: y}
    zoom: {sync: p}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.25}
`;
    const html = path.join(dir, "out.html");
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), config);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    const chart = page.getByRole("group", { name: "Points", exact: true });
    const selected = page.getByRole("group", { name: "Selected", exact: true });
    const marks = chart.locator("g.mark-symbol.role-mark path");
    const opacities = () => Promise.all(Array.from({ length: 101 }, (_, i) => marks.nth(i).evaluate(node => getComputedStyle(node).opacity)));
    const verify = async (hash, low, high, count, zoom) => {
      await expect(selected.getByText(String(count), { exact: true })).toBeVisible();
      await expect(marks).toHaveCount(101);
      await expect.poll(opacities).toEqual(Array.from({ length: 101 }, (_, i) => low === null || i >= low && i <= high ? "1" : "0.25"));
      const params = new URLSearchParams(new URL(page.url()).hash.slice(1));
      const expected = new URLSearchParams(hash);
      expect(params.get("x")).toBe(expected.get("x"));
      expect(params.get("y")).toBe(expected.get("y"));
      expect(params.get("zoom")).toBe(zoom);
    };
    const check = async (hash, low, high, count, zoom) => {
      await page.evaluate(value => { location.hash = value; }, hash);
      await verify(hash, low, high, count, zoom);
    };

    await page.goto(pathToFileURL(html).href + "#x=40..60&y=40..60&zoom=p:25..75");
    await verify("x=40..60&y=40..60&zoom=p:25..75", 40, 60, 21, "p:25..75");
    await check("x=80..90&y=80..90&zoom=p:25..75", 80, 90, 11, "p:25..75");
    await chart.getByRole("button", { name: "Clear selection", exact: true }).press("Enter");
    await verify("", null, null, 101, "p:25..75");
    await check("", null, null, 101, null);
    await check("x=80..90&y=80..90", 80, 90, 11, null);
    await check("x=60..80&y=80..90&zoom=p:25..75", 80, 80, 1, "p:25..75");
    await check("x=60..80&y=80..90", 80, 80, 1, null);

    // A continuous x-only interval keeps open endpoints active, not confused with no linked selection.
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), config.replace("select: {x: x, y: y}", "select: {x: x}").replace("encodings: [x, y]", "encodings: [x]"));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(html).href + "#x=40..60");
    await page.reload(); // the same path with a new fragment alone would keep the previous xy document
    await verify("x=40..60", 40, 60, 21, null);
    await check("x=50..", 50, 100, 51, null);
    await check("x=..40", 0, 40, 41, null);

    // #463: a numeric range on a measure-sorted ordinal axis tests values, not their screen positions.
    const ordinalConfig = `title: Vega sorted ordinal selection
sources:
  points: {read: "(SELECT *, IF(k >= 2, 'A', 'B') AS region FROM (VALUES (0,0),(1,10),(2,45),(3,55),(4,50),(5,60),(6,66),(7,75),(8,80),(9,90),(10,100)) t(k,y))"}
dims:
  region: {col: region}
ranges:
  k: {col: k}
  y: {col: y}
tiles:
  - {type: kpi, title: Selected, sql: "SELECT COUNT(*) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Sorted ordinal
    select: {x: k, y: y}
    zoom: {sync: p}
    sql: "SELECT k, y FROM points WHERE {{filters:points}} ORDER BY k"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: k, type: ordinal, sort: {field: y, order: ascending}}
        y: {field: y, type: quantitative}
        opacity: {condition: {param: span, value: 1}, value: 0.25}
`;
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), ordinalConfig);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(html).href);
    await page.reload(); // load the new document before its different range names enter the fragment
    await page.evaluate(() => { location.hash = "k=2..3&y=40..60"; });
    const ordinal = page.getByRole("group", { name: "Sorted ordinal", exact: true });
    const ordinalMarks = ordinal.locator("g.mark-symbol.role-mark path");
    await expect(selected.getByText("2", { exact: true })).toBeVisible();
    await expect(ordinalMarks).toHaveCount(11);
    const ordinalOpacities = async () => {
      const count = await ordinalMarks.count();
      return Promise.all(Array.from({ length: count }, (_, i) => ordinalMarks.nth(i).evaluate(node => getComputedStyle(node).opacity)));
    };
    const expected = Array.from({ length: 11 }, (_, i) => i === 2 || i === 3 ? "1" : "0.25");
    const x = async i => (await ordinalMarks.nth(i).boundingBox()).x;
    expect(await x(2)).toBeLessThan(await x(4));
    expect(await x(4)).toBeLessThan(await x(3));
    await expect.poll(ordinalOpacities).toEqual(expected);
    await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
    const zoomButton = name => ordinal.getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name, exact: true });
    const ordinalZoom = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await zoomButton("Zoom in").click();
    await expect.poll(ordinalZoom).toMatch(/^p:/);
    await expect.poll(ordinalOpacities).toEqual(expected);
    await zoomButton("Zoom out").click();
    await expect.poll(ordinalZoom).toBeNull();
    await expect.poll(ordinalOpacities).toEqual(expected);

    // Editing filters under zoom must not turn the inactive y viewport into selection bounds.
    await page.evaluate(() => { location.hash = "k=2..3"; });
    await expect.poll(ordinalOpacities).toEqual(expected);
    if (!await zoomButton("Zoom in").isVisible()) await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
    await zoomButton("Zoom in").click();
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).fill("9");
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).press("Tab");
    const throughNine = Array.from({ length: 11 }, (_, i) => i >= 2 && i <= 9 ? "1" : "0.25");
    await expect(selected.getByText("8", { exact: true })).toBeVisible();
    await expect.poll(ordinalOpacities).toEqual(throughNine);
    expect(await pageHash(page)).toBe("#k=2..9&zoom=p:25..75");
    await zoomButton("Undo zoom").click();
    await expect.poll(ordinalOpacities).toEqual(throughNine);
    await expect(selected.getByText("8", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#k=2..9");

    await zoomButton("Zoom in").click();
    await page.getByRole("spinbutton", { name: "k minimum", exact: true }).fill("0");
    await page.getByRole("spinbutton", { name: "k minimum", exact: true }).press("Tab");
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).fill("10");
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).press("Tab");
    await expect(selected.getByText("11", { exact: true })).toBeVisible();
    await expect.poll(ordinalOpacities).toEqual(Array(11).fill("1"));
    expect(await pageHash(page)).toBe("#k=0..10&zoom=p:25..75");
    await zoomButton("Undo zoom").click();
    await expect.poll(ordinalOpacities).toEqual(Array(11).fill("1"));
    await expect(selected.getByText("11", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#k=0..10");

    // An open companion bound likewise comes from its filter, not the visible y window.
    await page.evaluate(() => { location.hash = "k=2..3&y=40.."; });
    await expect.poll(ordinalOpacities).toEqual(expected);
    if (!await zoomButton("Zoom in").isVisible()) await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
    await zoomButton("Zoom in").click();
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).fill("9");
    await page.getByRole("spinbutton", { name: "k maximum", exact: true }).press("Tab");
    await page.getByRole("spinbutton", { name: "y minimum", exact: true }).fill("80");
    await page.getByRole("spinbutton", { name: "y minimum", exact: true }).press("Tab");
    await expect(selected.getByText("2", { exact: true })).toBeVisible();
    await expect.poll(ordinalOpacities).toEqual(Array.from({ length: 11 }, (_, i) => i === 8 || i === 9 ? "1" : "0.25"));
    expect(await pageHash(page)).toBe("#k=2..9&y=80..&zoom=p:25..75");

    // On restricted rows, an open bound beyond the available extent is empty, never a reversed interval with a false match.
    for (const [region, members, bound, value, filter] of [
      ["A", 9, "maximum", "20", "..20"],
      ["B", 2, "minimum", "20", "20.."],
    ]) {
      const keys = region === "A" ? "2..9" : "0..1";
      await page.goto(`${pathToFileURL(html).href}#region=${region}&k=${keys}`);
      await page.reload();
      if (!await zoomButton("Zoom in").isVisible()) await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
      await zoomButton("Zoom in").click();
      await expect.poll(ordinalZoom).toMatch(/^p:/);
      const zoomed = await ordinalZoom();
      const input = page.getByRole("spinbutton", { name: `y ${bound}`, exact: true });
      await input.fill(value);
      await input.press("Tab");
      await expect(selected.getByText("0", { exact: true })).toBeVisible();
      await expect(ordinalMarks).toHaveCount(members);
      await expect.soft.poll(ordinalOpacities, { timeout: 5000 }).toEqual(Array(members).fill("0.25"));
      expect(await pageHash(page)).toBe(`#region=${region}&k=${keys}&y=${filter}&zoom=${zoomed}`);
      if (!await zoomButton("Undo zoom").isVisible()) await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
      await zoomButton("Undo zoom").click();
      await expect.poll(ordinalZoom).toBeNull();
      await expect(selected.getByText("0", { exact: true })).toBeVisible();
      await expect.soft.poll(ordinalOpacities, { timeout: 5000 }).toEqual(Array(members).fill("0.25"));
      expect(await pageHash(page)).toBe(`#region=${region}&k=${keys}&y=${filter}`);
    }

    // Inclusive available edges and nonempty open ranges keep their real matches on the same restricted rows.
    for (const [region, filter, count, lit] of [
      ["A", "..45", 1, [2]],
      ["A", "90..", 1, [9]],
      ["A", "..60", 4, [2, 3, 4, 5]],
      ["B", "10..", 1, [1]],
      ["B", "0..", 2, [0, 1]],
    ]) {
      const first = region === "A" ? 2 : 0;
      const keys = region === "A" ? "2..9" : "0..1";
      const members = region === "A" ? 9 : 2;
      await page.goto(`${pathToFileURL(html).href}#region=${region}&k=${keys}&y=${filter}`);
      await page.reload();
      await expect(selected.getByText(String(count), { exact: true })).toBeVisible();
      await expect(ordinalMarks).toHaveCount(members);
      await expect.poll(ordinalOpacities).toEqual(Array.from({ length: members }, (_, i) => lit.includes(first + i) ? "1" : "0.25"));
      expect(await pageHash(page)).toBe(`#region=${region}&k=${keys}&y=${filter}`);
    }

    // An open or absent companion range must not replace the exact ordinal members with pixel neighbours.
    for (const hash of ["k=2..3&y=40..", "k=2..3"]) {
      await page.goto(`${pathToFileURL(html).href}#${hash}`);
      await page.reload();
      expect(await pageHash(page)).toBe(`#${hash}`);
      await expect(selected.getByText("2", { exact: true })).toBeVisible();
      await expect.poll(ordinalOpacities).toEqual(expected);
      await ordinal.getByRole("button", { name: "Zoom", exact: true }).click();
      await zoomButton("Zoom in").click();
      await expect.poll(ordinalZoom).toMatch(/^p:/);
      await expect.poll(ordinalOpacities).toEqual(expected);
      await zoomButton("Undo zoom").click();
      await expect.poll(ordinalZoom).toBeNull();
      await expect.poll(ordinalOpacities).toEqual(expected);
    }

    // Clearing an x-only exact tuple removes its shading, even for one or zero members, without resetting zoom.
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), ordinalConfig
      .replace("select: {x: k, y: y}", "select: {x: k}")
      .replace("encodings: [x, y]", "encodings: [x]")
      .replace("mark: point", "mark: bar")
      .replace("sort: {field: y, order: ascending}", "sort: [10,0,1,3,7,9,4,2,6,8,5]"));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    const ordinalBars = ordinal.locator('g.mark-rect.role-mark path[aria-label^="k:"]');
    const barOpacities = () => Promise.all(Array.from({ length: 11 }, (_, i) => ordinalBars.nth(i).evaluate(node => getComputedStyle(node).opacity)));
    for (const [range, count] of [["3..3", "1"], ["2.2..2.9", "0"]]) {
      await page.goto(`${pathToFileURL(html).href}#k=${range}&zoom=p:25..75`);
      await page.reload();
      await expect(selected.getByText(count, { exact: true })).toBeVisible();
      await expect(ordinalBars).toHaveCount(11);
      await ordinal.getByRole("button", { name: "Clear selection", exact: true }).press("Enter");
      await expect(selected.getByText("11", { exact: true })).toBeVisible();
      await expect.poll(ordinalZoom).toBe("p:25..75");
      await expect.poll(barOpacities).toEqual(Array(11).fill("1"));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.describe("Vega selection form", () => {
  let dir, file, nullOnlyFile, fixedFile, layeredFile, replacementFile;
  test.beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-form-"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Vega form
sources:
  sales: {read: "(VALUES ('A', 'NL', 1), ('B', 'NL', 2), ('C', 'NL', 3), ('D', 'DE', 4), (NULL, 'DE', 5), ('null', 'DE', 6)) t(category, region, amount)"}
  days: {read: "(SELECT (DATE '2025-01-01' + (i - 1)::INTEGER) AS day, i AS amount FROM generate_series(1, 10) t(i))"}
  points: {read: "(VALUES (1, 1, 1), (2, 2, 10), (3, 3, 100), (4, 4, 1000)) t(x, y, id)"}
dims:
  category: {col: category}
  region: {col: region}
ranges:
  x: {col: x}
  y: {col: y}
date: {col: day, default: all}
tiles:
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM sales WHERE {{filters:sales}}"}
  - {type: kpi, title: Day total, sql: "SELECT SUM(amount) AS value FROM days WHERE {{filters:days}}"}
  - {type: kpi, title: Point total, sql: "SELECT SUM(id) AS value FROM points WHERE {{filters:points}}"}
  - type: vega
    title: Points
    select: {x: x, y: y}
    sql: "SELECT x, y FROM points WHERE {{filters:points}} ORDER BY x"
    spec:
      params:
        - {name: span, select: {type: interval, encodings: [x, y]}}
      mark: point
      encoding:
        x: {field: x, type: quantitative}
        y: {field: y, type: quantitative}
  - type: vega
    title: Days
    select: {x: date}
    sql: "SELECT day, amount FROM days WHERE {{filters:days}} ORDER BY day"
    spec:
      mark: {type: line, point: true}
      encoding:
        x: {field: day, type: temporal, scale: {type: utc}}
        y: {field: amount, type: quantitative}
  - type: vega
    title: Bars
    select: {x: category}
    sql: "SELECT category, region, amount FROM sales WHERE {{filters:sales}} ORDER BY amount"
    spec:
      params:
        - {name: regionChoice, value: All, bind: {input: select, options: [All, NL]}}
      transform:
        - {filter: "regionChoice == 'All' || datum.region == regionChoice"}
      mark: bar
      encoding:
        x: {field: category, type: nominal, sort: null}
        y: {field: amount, type: quantitative}
  - type: vega
    title: Region legend
    select: {color: region}
    sql: "SELECT category, region, amount FROM sales WHERE {{filters:sales}} ORDER BY amount"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [region]}, bind: legend}
      mark: bar
      encoding:
        x: {field: category, type: nominal}
        y: {field: amount, type: quantitative}
        color: {field: region, type: nominal}
`);
    file = path.join(dir, "out.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", file]), { cwd: dir, stdio: "pipe" });
    const dashboard = fs.readFileSync(path.join(dir, "dashboard.yaml"), "utf8");
    fs.writeFileSync(path.join(dir, "null-only.yaml"), dashboard.replace(", ('null', 'DE', 6)", ""));
    nullOnlyFile = path.join(dir, "null-only.html");
    execFileSync(cliCommand, cliArgs(["build", "null-only.yaml", "--offline", "--out", nullOnlyFile]), { cwd: dir, stdio: "pipe" });
    fs.writeFileSync(path.join(dir, "fixed.yaml"), dashboard.replace("(NULL, 'DE', 5)", "(NULL, 'NL', 5)").replace("x: {field: category, type: nominal, sort: null}", "x: {field: category, type: nominal, scale: {domain: [A, B, C, D, 'null']}}"));
    fixedFile = path.join(dir, "fixed.html");
    execFileSync(cliCommand, cliArgs(["build", "fixed.yaml", "--offline", "--out", fixedFile]), { cwd: dir, stdio: "pipe" });
    const layered = fs.readFileSync(path.join(dir, "fixed.yaml"), "utf8")
      .replace("('D', 'DE', 4)", "('D', 'NL', 4)")
      .replace(`      transform:
        - {filter: "regionChoice == 'All' || datum.region == regionChoice"}
      mark: bar
      encoding:
        x: {field: category, type: nominal, scale: {domain: [A, B, C, D, 'null']}}
        y: {field: amount, type: quantitative}`, `      layer:
        - transform:
            - {window: [{op: rank, as: ranking}], sort: [{field: amount, order: descending}]}
            - {filter: "datum.ranking == 1"}
          mark: {type: rule, strokeDash: [4, 4]}
          encoding: {y: {field: amount, type: quantitative}}
        - transform:
            - {filter: "regionChoice == 'All' || datum.region == regionChoice"}
          mark: bar
          encoding:
            x: {field: category, type: nominal, scale: {domain: [A, B, C, D, 'null']}}
            y: {field: amount, type: quantitative}`);
    fs.writeFileSync(path.join(dir, "layered.yaml"), layered);
    fs.writeFileSync(path.join(dir, "layered-fixed-rule.yaml"), layered.replace("encoding: {y: {field: amount, type: quantitative}}", "encoding: {x: {datum: A, type: nominal}, x2: {datum: D}, y: {field: amount, type: quantitative}}"));
    execFileSync(cliCommand, cliArgs(["build", "layered-fixed-rule.yaml", "--offline", "--out", path.join(dir, "layered-fixed-rule.html")]), { cwd: dir, stdio: "pipe" });
    layeredFile = path.join(dir, "layered.html");
    execFileSync(cliCommand, cliArgs(["build", "layered.yaml", "--offline", "--out", layeredFile]), { cwd: dir, stdio: "pipe" });
    const replacement = dashboard.replace("('D', 'DE', 4), (NULL, 'DE', 5), ('null', 'DE', 6)", "('D', 'NL', 4), ('A', 'DE', 10), ('B', 'DE', 30), ('C', 'DE', 40), ('D', 'DE', 50)").replace("SELECT category, region, amount FROM sales WHERE {{filters:sales}} ORDER BY amount", "SELECT category, region, SUM(amount) AS amount FROM sales WHERE {{filters:sales}} GROUP BY category, region ORDER BY category");
    fs.writeFileSync(path.join(dir, "replacement.yaml"), replacement);
    replacementFile = path.join(dir, "replacement.html");
    execFileSync(cliCommand, cliArgs(["build", "replacement.yaml", "--offline", "--out", replacementFile]), { cwd: dir, stdio: "pipe" });
  });
  test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test("Vega form applies days 5–8 once and retains all ten days", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(`${pathToFileURL(file).href}#date=2025-01-05..2025-01-07`);
    const chart = page.getByRole("group", { name: "Days", exact: true });
    const total = page.getByRole("group", { name: "Day total", exact: true });
    await expect(total.getByText("18", { exact: true })).toBeVisible();
    const marks = chart.locator("g.mark-symbol path");
    await expect(marks).toHaveCount(10);
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled({ timeout: 5000 });
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("date maximum", { exact: true }).fill("2025-01-08");
    await expect(total.getByText("18", { exact: true })).toBeVisible();
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(total.getByText("26", { exact: true })).toBeVisible();
    expect(decodeURIComponent(await pageHash(page))).toBe("#date=2025-01-05..2025-01-08");
    await expect.poll(() => hashWrites(page)).toBe(1);
    await expect(marks).toHaveCount(10);
  });

  test("authored Vega rectangle applies both axes in one change", async ({ page }) => {
    await countHashWrites(page);
    await page.goto(`${pathToFileURL(file).href}#x=1..2&y=1..2`);
    const chart = page.getByRole("group", { name: "Points", exact: true });
    const total = page.getByRole("group", { name: "Point total", exact: true });
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await total.evaluate(node => {
      window.formPointTotals = [];
      new MutationObserver(() => window.formPointTotals.push(node.innerText)).observe(node, { childList: true, subtree: true, characterData: true });
    });
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled({ timeout: 5000 });
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    for (const axis of ["x", "y"]) {
      await form.getByLabel(`${axis} minimum`, { exact: true }).fill("2");
      await form.getByLabel(`${axis} maximum`, { exact: true }).fill("3");
    }
    await expect(total.getByText("11", { exact: true })).toBeVisible();
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(total.getByText("110", { exact: true })).toBeVisible();
    expect(decodeURIComponent(await pageHash(page))).toBe("#x=2..3&y=2..3");
    await expect.poll(() => hashWrites(page)).toBe(1);
    expect((await page.evaluate(() => window.formPointTotals)).every(value => (value.match(/[\d,]+/g) || []).every(number => ["11", "110"].includes(number)))).toBe(true);
  });

  test("a local Vega control discards a draft with vanished options", async ({ page }) => {
    await page.goto(`${pathToFileURL(file).href}#category=B`);
    const chart = page.getByRole("group", { name: "Bars", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("2", { exact: true })).toBeVisible();
    const legend = page.getByRole("group", { name: "Region legend", exact: true });
    await expect(legend.getByRole("button", { name: "Clear selection", exact: true })).toBeVisible();
    await expect(legend.getByRole("button", { name: "Edit selection", exact: true })).toHaveCount(0);
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(chart.locator("g.role-axis-label text").getByText("D", { exact: true })).toBeVisible();
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled({ timeout: 5000 });
    await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("category minimum", { exact: true }).selectOption({ label: "D" });
    await form.getByLabel("category maximum", { exact: true }).selectOption({ label: "D" });
    await chart.locator("select").filter({ has: page.locator('option[value="NL"]') }).selectOption("NL");
    await expect(chart.locator("g.role-axis-label text").getByText("D", { exact: true })).toHaveCount(0);
    await expect(form).toBeHidden();
    await expect(total.getByText("2", { exact: true })).toBeVisible();
    expect(await pageHash(page)).toBe("#category=B");
    await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
    await expect(form.getByLabel("category maximum", { exact: true }).locator("option:not(:disabled)")).toHaveText(["A", "B", "C"]);
  });

  for (const variant of ["single", "y-only", "fixed-rule"]) test(`fixed Vega domain discards vanished typed slots after local control (${variant})`, async ({ page }) => {
    const layered = variant !== "single";
    const source = variant === "fixed-rule" ? path.join(dir, "layered-fixed-rule.html") : layered ? layeredFile : fixedFile;
    await page.goto(`${pathToFileURL(source).href}#category=B`);
    const chart = page.getByRole("group", { name: "Bars", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("2", { exact: true })).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled();
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    for (const bound of ["minimum", "maximum"]) await form.getByLabel(`category ${bound}`, { exact: true }).selectOption({ label: "null" });
    await chart.locator("select").filter({ has: page.locator('option[value="NL"]') }).selectOption("NL");
    await expect(chart.locator(layered ? 'g.mark-rect.role-mark path[aria-label^="category:"]' : "g.role-mark.marks path")).toHaveCount(layered ? 5 : 4, { timeout: 5000 });
    if (layered) {
      await expect.soft(form).toBeHidden({ timeout: 5000 });
      if (await form.isVisible()) {
        await form.getByRole("button", { name: "Apply", exact: true }).click();
        if (await pageHash(page) === "#category=null") await expect(total.getByText("6", { exact: true })).toBeVisible();
      }
      await expect.soft(total.getByText("2", { exact: true })).toBeVisible({ timeout: 5000 });
      expect.soft(await pageHash(page)).toBe("#category=B");
      await page.goto(`${pathToFileURL(source).href}#category=B`);
      await expect(edit).toBeEnabled();
      await chart.locator("select").filter({ has: page.locator('option[value="NL"]') }).selectOption("NL");
      await expect(chart.locator('g.mark-rect.role-mark path[aria-label^="category:"]')).toHaveCount(5);
    } else {
      await expect(form).toBeHidden({ timeout: 5000 });
      await expect(total.getByText("2", { exact: true })).toBeVisible();
      expect(await pageHash(page)).toBe("#category=B");
    }
    await expect(edit).toBeEnabled();
    await edit.click();
    for (const bound of ["minimum", "maximum"]) {
      await expect.soft(form.getByLabel(`category ${bound}`, { exact: true }).locator("option:not(:disabled)")).toHaveText(layered ? ["A", "B", "C", "D"] : ["A", "B", "C"], { timeout: 5000 });
    }
  });

  test("theme replacement discards a Vega draft even when slots match", async ({ page }) => {
    await page.goto(`${pathToFileURL(replacementFile).href}#category=B`);
    const chart = page.getByRole("group", { name: "Bars", exact: true });
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled();
    await chart.locator("select").filter({ has: page.locator('option[value="NL"]') }).selectOption("NL");
    await expect(chart.locator("g.role-mark.marks path")).toHaveCount(4);
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    await form.getByLabel("category maximum", { exact: true }).selectOption({ label: "C" });
    const oldSvg = await chart.getByLabel("Vega visualization").locator("svg").elementHandle();
    const theme = page.getByRole("checkbox", { name: "Dark theme" });
    await form.getByLabel("category maximum", { exact: true }).focus();
    for (let i = 0; i < 80 && !(await theme.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
    await expect(theme).toBeFocused();
    await page.keyboard.press("Space");
    await expect(theme).toBeChecked();
    await expect.poll(() => oldSvg.evaluate(node => node.isConnected)).toBe(false);
    await expect(form).toBeHidden({ timeout: 5000 });
    expect(await pageHash(page)).toBe("#category=B");
    await expect(page.getByRole("group", { name: "Total", exact: true }).getByText("32", { exact: true })).toBeVisible();
  });

  test("Vega does not offer SQL NULL as a category", async ({ page }) => {
    await page.goto(`${pathToFileURL(nullOnlyFile).href}#category=B`);
    const chart = page.getByRole("group", { name: "Bars", exact: true });
    await expect(page.getByRole("group", { name: "Total", exact: true }).getByText("2", { exact: true })).toBeVisible();
    const edit = chart.getByRole("button", { name: "Edit selection", exact: true });
    await expect(edit).toBeEnabled({ timeout: 5000 });
    await edit.click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    for (const bound of ["minimum", "maximum"]) {
      await expect(form.getByLabel(`category ${bound}`, { exact: true }).locator("option:not(:disabled)").filter({ hasText: /^null$/ })).toHaveCount(0);
    }
    expect(await pageHash(page)).toBe("#category=B");
  });

  test("Vega selects text null when SQL NULL shares its axis slot", async ({ page }) => {
    await page.goto(`${pathToFileURL(file).href}#category=B`);
    const chart = page.getByRole("group", { name: "Bars", exact: true });
    const total = page.getByRole("group", { name: "Total", exact: true });
    await expect(total.getByText("2", { exact: true })).toBeVisible();
    await expect(chart.getByLabel("Vega visualization").locator("svg")).toBeVisible();
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled({ timeout: 5000 });
    await chart.getByRole("button", { name: "Edit selection", exact: true }).click();
    const form = chart.getByRole("group", { name: "Edit selection", exact: true });
    for (const bound of ["minimum", "maximum"]) await form.getByLabel(`category ${bound}`, { exact: true }).selectOption({ label: "null" });
    await form.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(total.getByText("6", { exact: true })).toBeVisible();
    expect(decodeURIComponent(await pageHash(page))).toBe("#category=null");
    await expect(chart.getByRole("button", { name: "Edit selection", exact: true })).toBeEnabled();
  });
});

// Spec 0013 §5 over a CLI-built page: the three selection tiles of one dashboard share the filters. Sixteen states, revenue
// 10 x alphabetical position, so Baden-Württemberg + Bayern + Berlin = 10 + 20 + 30 = 60 and Bayern + Berlin = 50.
const selectionPage = async (page, tiles) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-cat-"));
  fs.copyFileSync(path.join(root, "examples/selection/make.sql"), path.join(dir, "make.sql"));
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Vega sets
name: vega-sets
sources:
  orders: {read: "read_parquet('orders.parquet')"}
  states: {read: "read_parquet('states.parquet')"}
dims:
  channel: {col: channel}
  state: {col: state}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM orders WHERE {{filters:orders}}"
  - type: kpi
    title: State revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM states WHERE {{filters:states}}"
${tiles}`);
  execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", path.join(dir, "out.html")]), { cwd: dir, stdio: "pipe" });
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(path.join(dir, "out.html")).href);
  return { dir, errors };
};

test("malformed Vega params fail only their own tile", async ({ page }) => {
  const { dir } = await selectionPage(page, `  - type: vega
    title: Broken chart
    select: {x: state}
    sql: "SELECT state, revenue FROM states WHERE {{filters:states}} ORDER BY state"
    spec:
      params: {name: pick, select: {type: point, fields: [state]}}
      mark: bar
      encoding:
        x: {field: state, type: nominal}
        y: {field: revenue, type: quantitative}
`);
  try {
    await expect(page.getByRole("group", { name: "State revenue", exact: true }).getByText("$1,360.00")).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole("group", { name: "Broken chart", exact: true }).getByRole("alert")).toBeVisible({ timeout: 5000 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a categorical vega axis brushes a set, from a generated or the author's interval, and follows a restored one", async ({ page }) => {
  const tile = (title, params) => `  - type: vega
    title: ${title}
    select: {x: state}
    sql: "SELECT state, SUM(revenue) AS revenue FROM states WHERE {{filters:states}} GROUP BY 1 ORDER BY 1"
    spec:
${params}      mark: bar
      encoding:
        x: {field: state, type: nominal}
        y: {field: revenue, type: quantitative}
`;
  const { dir, errors } = await selectionPage(page, tile("Generated", "") + tile("Authored", "      params:\n        - {name: span, select: {type: interval, encodings: [x]}}\n"));
  try {
    const state = page.getByRole("group", { name: "State revenue", exact: true });
    await expect(state.getByText("$1,360.00")).toBeVisible();
    const generated = page.getByRole("group", { name: "Generated", exact: true });
    const authored = page.getByRole("group", { name: "Authored", exact: true });
    const bars = generated.locator("g.role-mark.marks path");
    await expect(bars).toHaveCount(16);
    const [first, third] = [await bars.nth(0).boundingBox(), await bars.nth(2).boundingBox()];
    const y = first.y + first.height - 1; // inside the plot, on the baseline
    await page.mouse.move(first.x + first.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(third.x, y, { steps: 5 });
    await page.mouse.move(third.x + third.width / 2, y, { steps: 5 });
    await page.mouse.up();
    await expect(state.getByText("$60.00")).toBeVisible(); // the first three states, one set
    await expect(page).toHaveURL(/state=Baden-W%C3%BCrttemberg&state=Bayern&state=Berlin$/);
    // The author's own interval is the one that shows it: from the left of the first bar to the right of the third.
    const brush = authored.locator("g.span_brush_bg path");
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBeGreaterThan(third.x + third.width - first.x - 8);
    expect(await authored.locator("g[class*='featherbi_x']").count()).toBe(0); // no second parameter next to it

    // Restoring two states moves the span; the brush spans exactly their bands.
    await page.evaluate(() => { location.hash = "state=Bayern&state=Berlin"; });
    await expect(state.getByText("$50.00")).toBeVisible();
    const second = await bars.nth(1).boundingBox();
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBeLessThan(third.x + third.width - second.x + 8);

    // A disjoint set restored from the address marks exactly its states: Bayern between them stays unselected.
    const opacities = tile => tile.locator("g.role-mark.marks path").evaluateAll(nodes => nodes.slice(0, 3).map(node => getComputedStyle(node).opacity));
    await page.evaluate(() => { location.hash = "state=Baden-W%C3%BCrttemberg&state=Berlin"; });
    await expect(state.getByText("$40.00")).toBeVisible();
    await expect.poll(() => opacities(generated)).toEqual(["1", "0.35", "1"]);
    await expect.poll(async () => { const b = await brush.boundingBox(); return b ? Math.round(b.width) : 0; }).toBe(0);
    await expect.poll(() => opacities(authored)).toEqual(["1", "0.35", "1"]);
    await page.evaluate(() => { location.hash = "state=Bayern&state=Berlin"; });
    await expect(state.getByText("$50.00")).toBeVisible();
    await expect.poll(() => opacities(generated)).toEqual(["0.35", "1", "1"]);
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a layered vega spec's top-level author `pick` is the one selection and shades a restored set", async ({ page }) => {
  const { dir, errors } = await selectionPage(page, `  - type: vega
    title: Layered
    select: {color: channel}
    sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [channel]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: channel, type: nominal}
            y: {field: revenue, type: quantitative}
            color: {field: channel, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
        - mark: {type: rule, color: gray}
          encoding: {y: {field: revenue, type: quantitative, aggregate: mean}}
  - type: vega
    title: Pick states
    select: {color: state}
    sql: "SELECT state, SUM(revenue) AS revenue FROM states WHERE {{filters:states}} GROUP BY 1 ORDER BY 1"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [state, revenue]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: state, type: nominal}
            y: {field: revenue, type: quantitative}
            color: {field: state, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
  - type: vega
    title: Channel regions
    select: {color: channel}
    sql: "SELECT channel, region, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1, 2 ORDER BY 1, 2"
    spec:
      params:
        - {name: pick, select: {type: point, fields: [channel, region]}, views: [bars]}
      layer:
        - name: bars
          mark: bar
          encoding:
            x: {field: region, type: nominal}
            xOffset: {field: channel}
            y: {field: revenue, type: quantitative}
            color: {field: channel, type: nominal, legend: null}
            opacity: {condition: {param: pick, value: 1}, value: 0.35}
`);
  try {
    const kpi = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    const bars = page.getByRole("group", { name: "Layered", exact: true }).locator("g.mark-rect path");
    await expect(bars).toHaveCount(2);
    const opacities = () => bars.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
    const online = await bars.nth(0).boundingBox();
    await page.mouse.click(online.x + online.width / 2, online.y + online.height / 2);
    await expect(kpi.getByText("$1,020.00")).toBeVisible(); // the author's pick, not a generated one on the rule layer
    await expect.poll(opacities).toEqual(["1", "0.35"]);
    await page.evaluate(() => { location.hash = "channel=Online&channel=Retail"; });
    await expect(kpi.getByText("$2,260.50")).toBeVisible();
    await expect.poll(opacities).toEqual(["1", "1"]);

    // A point projected on two fields: a click picks its own state; a restored set gets a complete tuple per state.
    const states = page.getByRole("group", { name: "Pick states", exact: true }).locator("g.mark-rect path");
    const stateOpacities = () => states.evaluateAll(nodes => nodes.slice(0, 3).map(node => getComputedStyle(node).opacity));
    const stateKpi = page.getByRole("group", { name: "State revenue", exact: true });
    const first = await states.nth(0).boundingBox();
    await page.mouse.click(first.x + first.width / 2, first.y + first.height - 1);
    await expect(stateKpi.getByText("$10.00")).toBeVisible();
    await expect.poll(stateOpacities).toEqual(["1", "0.35", "0.35"]);
    await page.evaluate(() => { location.hash = "state=Baden-W%C3%BCrttemberg&state=Berlin"; });
    await expect(stateKpi.getByText("$40.00")).toBeVisible();
    await expect.poll(stateOpacities).toEqual(["1", "0.35", "1"]);

    // Clicking a tuple then restoring the same channel must select every region in that channel.
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    const regions = page.getByRole("group", { name: "Channel regions", exact: true });
    const mark = (channel, region) => regions.locator(`g.mark-rect path[aria-label*="channel: ${channel}"][aria-label*="region: ${region}"]`);
    const onlineEU = mark("Online", "EU");
    const onlineUS = mark("Online", "US");
    const retailEU = mark("Retail", "EU");
    const retailUS = mark("Retail", "US");
    await expect(regions.locator("g.mark-rect path")).toHaveCount(4);
    await onlineEU.click();
    await expect(kpi.getByText("$1,020.00")).toBeVisible();
    await expect(page).toHaveURL(/#channel=Online$/);
    await page.evaluate(() => { location.hash = "channel=Online&state=Berlin"; });
    await expect(kpi.getByText("$1,020.00")).toBeVisible(); // Online EU 360 + US 660
    await expect(page).toHaveURL(/#channel=Online&state=Berlin$/);
    await expect(onlineEU).toHaveCSS("opacity", "1");
    await expect(retailEU).toHaveCSS("opacity", "0.35");
    await expect(retailUS).toHaveCSS("opacity", "0.35");
    await expect(onlineUS).toHaveCSS("opacity", "1");
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
