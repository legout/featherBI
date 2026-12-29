// Spec 0012 §3: a free ECharts tile (no preset; `option` + `bind`), built from examples/free-echarts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { sliderOutline } from "./slider-outline.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const example = path.join(root, "examples/free-echarts");

// The example's data is generated, never committed: its make.sql writes sales.parquet into the folder it runs in.
function stage(dir) {
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(example, "make.sql"), "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  fs.copyFileSync(path.join(example, "dashboard.yaml"), path.join(dir, "dashboard.yaml"));
}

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

test("a free chart exports its current zoom, selection and visible legend as a local PNG", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-png-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: PNG
name: png
sources:
  t: {read: "(SELECT i AS x, i + 1 AS y FROM range(0, 5) t(i))"}
ranges:
  x: {col: x}
  y: {col: y}
tiles:
  - {type: kpi, title: Selected, sql: "SELECT SUM(y) AS value FROM t WHERE {{filters:t}}"}
  - type: echarts
    id: export
    title: Export
    select: {x: x}
    sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"
    bind: {x: x, y: y}
    option:
      color: ['#ff0000', '#00ff00', '#0000ff']
      legend: {}
      tooltip: {trigger: axis, renderMode: richText, alwaysShowContent: true, backgroundColor: '#ff00ff', axisPointer: {type: line, lineStyle: {color: '#ff00ff', width: 7}}}
      xAxis: {type: category, axisLine: {lineStyle: {color: '#123456', width: 3}}}
      yAxis: {type: value, axisLine: {show: true, lineStyle: {color: '#123456', width: 3}}}
      series:
        - {type: bar, name: A}
        - {type: bar, name: B}
        - {type: bar, name: C}
  - {type: echarts, preset: scatter, title: Preset export, sql: "SELECT x, y FROM t WHERE {{filters:t}} ORDER BY x"}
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
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const shown = () => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().legend[0].selected;
    });
    const point = name => image.evaluate(async (node, name) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const text = instance.getZr().storage.getDisplayList().find(e => e.style?.text === name);
      const rect = text.getBoundingRect().clone();
      rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
      const box = node.getBoundingClientRect();
      return { x: box.x + rect.x + rect.width / 2, y: box.y + rect.y + rect.height / 2 };
    }, name);
    const b = await point("B");
    await page.mouse.click(b.x, b.y);
    await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    const inspect = chart.getByRole("button", { name: "Inspect", exact: true });
    await inspect.focus();
    // Queue an early reader focus ahead of Inspect's deferred initial focus.
    await inspect.evaluate(button => button.addEventListener("click", () => {
      requestAnimationFrame(() => [...button.popoverTargetElement.querySelectorAll("button")].find(item => item.textContent === "Isolate C")?.focus());
    }, { capture: true, once: true }));
    await page.keyboard.press("Enter");
    const isolate = chart.getByRole("button", { name: "Isolate C", exact: true });
    await expect(isolate).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(shown).toEqual({ A: false, B: false, C: true });
    await chart.getByRole("button", { name: "Restore C", exact: true }).click();
    await expect.poll(shown).toEqual({ A: true, B: false, C: true });
    await page.keyboard.press("Escape");
    const zoom = chart.getByRole("button", { name: "Zoom", exact: true });
    await zoom.focus();
    await page.keyboard.press("Enter");
    const zoomIn = chart.getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name: "Zoom in", exact: true });
    await zoomIn.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    const params = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
    await expect.poll(() => params().get("zoom")).toBe("export:1..3");
    expect(params().get("x")).toBe("1..2");
    const gridTop = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getModel().getComponent("grid").coordinateSystem.getRect().y;
    });
    const selection = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const pixel = document.createElement("canvas").getContext("2d");
      pixel.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--color-primary");
      pixel.fillRect(0, 0, 1, 1);
      return { x: [1, 2].map(value => instance.convertToPixel({ xAxisIndex: 0 }, value)), color: Array.from(pixel.getImageData(0, 0, 1, 1).data) };
    });
    const box = await image.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const magenta = canvas => canvas.evaluate(node => {
      const { data } = node.getContext("2d").getImageData(0, 0, node.width, node.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] > 200 && data[i + 3] > 150) count++;
      return count;
    });
    await expect.poll(() => magenta(image.locator("canvas").first())).toBeGreaterThan(0);
    await page.mouse.move(0, 0); // alwaysShowContent leaves the richText tooltip pinned after the pointer leaves
    await expect.poll(() => magenta(image.locator("canvas").first())).toBeGreaterThan(0);
    const saved = page.waitForEvent("download");
    const menu = chart.getByRole("combobox", { name: "Download Export", exact: true });
    const presetMenu = page.getByRole("group", { name: "Preset export", exact: true }).getByRole("combobox", { name: "Download Preset export", exact: true });
    await menu.selectOption("png");
    const download = await saved;
    expect(download.suggestedFilename()).toBe("PNG - Export.png");
    const png = await pngPixels(page, download);
    expect(png.width).toBeGreaterThanOrEqual(Math.floor(box.width * 2));
    const colors = { red: 0, green: 0, blue: 0, magenta: 0, axis: 0, legendRed: 0, legendBlue: 0, selection: [0, 0] };
    const columns = new Map();
    for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4, [r, g, b, a] = png.data.slice(i, i + 4);
      const red = r > 180 && g < 100 && b < 100 && a > 20;
      const blue = b > 180 && r < 100 && g < 100 && a > 20;
      if (red) colors.red++;
      if (blue) colors.blue++;
      if (g > 180 && r < 100 && b < 100 && a > 20) colors.green++;
      if (r > 200 && g < 80 && b > 200 && a > 150) colors.magenta++;
      if (Math.abs(r - 18) < 8 && Math.abs(g - 52) < 8 && Math.abs(b - 86) < 8 && a > 150) colors.axis++;
      if (y < gridTop * 2 && red && a > 150) colors.legendRed++;
      if (y < gridTop * 2 && blue && a > 150) colors.legendBlue++;
      if (y >= gridTop * 2 && red) columns.set(x, (columns.get(x) ?? 0) + 1);
      if (a > 50 && selection.color.slice(0, 3).every((value, channel) => Math.abs(png.data[i + channel] - value) < 12)) selection.x.forEach((at, axis) => { if (Math.abs(x - at * 2) <= 3) colors.selection[axis]++; });
    }
    const runs = counts => {
      const xs = [...counts].filter(([, n]) => n > 2).map(([x]) => x).sort((a, b) => a - b);
      return xs.reduce((n, x, i) => n + (i === 0 || x > xs[i - 1] + 1 ? 1 : 0), 0);
    };
    expect(colors.red).toBeGreaterThan(20);
    expect(colors.blue).toBeGreaterThan(20);
    expect(colors.green).toBe(0); // B stays hidden after isolate and restore
    expect(colors.magenta).toBe(0); // neither the pinned richText tooltip nor the hover guide is exported
    expect(colors.axis).toBeGreaterThan(10);
    expect(colors.legendRed).toBeGreaterThan(0);
    expect(colors.legendBlue).toBeGreaterThan(0);
    expect(runs(columns)).toBe(3); // the current 1..3 viewport, not all five categories
    expect(colors.selection[0]).toBeGreaterThan(0); // both borders of the committed 1..2 mark area
    expect(colors.selection[1]).toBeGreaterThan(0);
    expect(params().get("x")).toBe("1..2");
    expect(params().get("zoom")).toBe("export:1..3");
    await expect(selected.getByText("5", { exact: true })).toBeVisible();
    // A local encoder failure has a localized recovery, without technical detail in the alert.
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        HTMLCanvasElement.prototype.toDataURL = original;
        return "data:,";
      };
    });
    await menu.selectOption("png");
    const failure = page.getByRole("alert").filter({ hasText: "Export" });
    await expect.soft(failure).toHaveText("PNG download of Export failed. Try PNG again, or download the rows as CSV, Parquet or Excel.", { timeout: 3000 });
    await expect.soft(failure).not.toContainText("browser", { timeout: 3000 });
    // No plot means no PNG action on either ECharts path; row formats stay available and PNG returns with the rows.
    const low = page.getByRole("spinbutton", { name: "y minimum" });
    const high = page.getByRole("spinbutton", { name: "y maximum" });
    await high.fill("2.9");
    await high.blur();
    await low.fill("2.1");
    await low.blur();
    await expect(chart.getByText("No data for the current filters.", { exact: true })).toBeVisible();
    for (const current of [menu, presetMenu]) {
      await expect(current.getByRole("option", { name: "PNG", exact: true })).toBeDisabled({ timeout: 3000 });
      await expect(current.getByRole("option", { name: "CSV", exact: true })).toBeEnabled();
    }
    await low.fill("1");
    await low.blur();
    await high.fill("5");
    await high.blur();
    for (const current of [menu, presetMenu]) await expect(current.getByRole("option", { name: "PNG", exact: true })).toBeEnabled();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Error|no PNG/);
    expect(network).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("authored dataZoom stays intact and map tiles have no zoom buttons", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-zoom-"));
  try {
    stage(dir);
    const config = path.join(dir, "dashboard.yaml");
    const yaml = fs.readFileSync(config, "utf8").replace(
      "option: {series: [{type: bar, itemStyle: {borderRadius: 4}}]}",
      "option: {series: [{type: bar, itemStyle: {borderRadius: 4}}], dataZoom: [{type: slider, start: 20, end: 80, filterMode: none}]}"
    );
    fs.writeFileSync(config, yaml);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("console", message => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", error => errors.push(String(error)));
    await page.goto(pathToFileURL(html).href);
    const chart = page.getByRole("group", { name: "Revenue by channel", exact: true });
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const zoom = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom;
    });
    expect(zoom).toHaveLength(1);
    expect(zoom[0]).toMatchObject({ type: "slider", start: 20, end: 80, filterMode: "none" });
    await expect.soft(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    const currentWindow = () => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const { start, end } = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom[0];
      return { start, end };
    });
    await expect.poll(currentWindow, { timeout: 3000 }).toEqual({ start: 20, end: 80 });
    const map = page.getByRole("group", { name: "Revenue by state", exact: true });
    await expect(map.getByRole("img")).toBeVisible();
    for (const name of ["Zoom", "Zoom in", "Zoom out", "Undo zoom", "Move left", "Move right", "Reset zoom"]) {
      await expect(map.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("authored scatter retains its native reset and box gestures", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-scatter-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Authored
name: authored
sources:
  t: {read: "(SELECT i AS x, i AS y FROM range(0, 101) t(i))"}
tiles:
  - type: echarts
    title: Authored scatter
    sql: "SELECT x, y FROM t ORDER BY x"
    bind: {x: x, y: y}
    option: {series: [{type: scatter}], dataZoom: [{type: slider, xAxisIndex: 0, start: 20, end: 80, filterMode: none}]}
`);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(html).href);
    const chart = page.getByRole("group", { name: "Authored scatter", exact: true });
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const window = () => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const { start, end } = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom[0];
      return { start, end };
    });
    await expect.poll(window).toEqual({ start: 20, end: 80 });
    await expect.soft(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    await expect.soft.poll(window, { timeout: 3000 }).toEqual({ start: 20, end: 80 });
    await expect(chart.getByRole("button", { name: "Zoom box", exact: true })).toHaveAttribute("aria-pressed", "true");
    await chart.getByRole("button", { name: "Reset zoom", exact: true }).click();
    await expect.poll(window).toEqual({ start: 0, end: 100 });
    const points = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node), box = node.getBoundingClientRect();
      return [[25, 25], [75, 75]].map(point => {
        const [x, y] = instance.convertToPixel({ seriesIndex: 0 }, point);
        return { x: box.x + x, y: box.y + y };
      });
    });
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    await page.mouse.move(points[1].x, points[1].y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(window).toEqual({ start: 25, end: 75 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("authored dataZoom limits do not get page zoom controls", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-limits-"));
  try {
    stage(dir);
    const config = path.join(dir, "dashboard.yaml");
    const yaml = fs.readFileSync(config, "utf8").replace(
      "option: {series: [{type: bar, itemStyle: {borderRadius: 4}}]}",
      "option: {series: [{type: bar, itemStyle: {borderRadius: 4}}], dataZoom: [{type: slider, minSpan: 40, showDataShadow: false, dataBackground: {lineStyle: {color: '#ff0000'}}}]}"
    );
    fs.writeFileSync(config, yaml);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
    await page.goto(pathToFileURL(html).href);
    const chart = page.getByRole("group", { name: "Revenue by channel", exact: true });
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const slider = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom[0];
    });
    expect(slider).toMatchObject({ type: "slider", minSpan: 40, start: 0, end: 100, showDataShadow: false, dataBackground: { lineStyle: { color: "#ff0000" } } });
    await expect.soft(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    await expect.poll(() => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const zoom = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom;
      const { start, end, minSpan, showDataShadow, dataBackground } = zoom[0];
      return { parts: zoom.length, start, end, minSpan, showDataShadow, color: dataBackground.lineStyle.color };
    })).toEqual({ parts: 1, start: 0, end: 100, minSpan: 40, showDataShadow: false, color: "#ff0000" }); // the author's slider and outline settings, and no second slider
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0022 §3: ten days that end on 2026-12-10. A free chart without its own dataZoom gets the page's one slider, with the outline
// of all ten days behind any window, and the day shortcuts; an author's date slider keeps its window and gets none.
test("a free date chart has day shortcuts and one slider outlining the whole series", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-days-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Free days
name: free-days
sources:
  t: {read: "(SELECT DATE '2026-12-10' - CAST(i AS INTEGER) AS day, 10 - i AS y FROM range(0, 10) t(i))"}
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM t"}
  - type: echarts
    id: free
    title: Free days
    sql: "SELECT day, y FROM t ORDER BY day"
    bind: {x: day, y: y}
    option: {series: [{type: line}]}
  - type: echarts
    title: Authored days
    sql: "SELECT day, y FROM t ORDER BY day"
    bind: {x: day, y: y}
    option: {series: [{type: line}], dataZoom: [{type: slider, start: 50, end: 100}]}
`);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("console", message => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", error => errors.push(String(error)));
    await page.goto(pathToFileURL(html).href);
    const rows = page.getByRole("group", { name: "Rows", exact: true }).getByText("10", { exact: true });
    await expect(rows).toBeVisible();
    const chart = page.getByRole("group", { name: "Free days", exact: true });
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const slider = target => target.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const parts = instance.getOption().dataZoom;
      const at = parts.findIndex(part => part.type === "slider");
      return { sliders: parts.filter(part => part.type === "slider").length, start: parts[at].start, end: parts[at].end };
    });
    expect(await slider(image)).toEqual({ sliders: 1, start: 0, end: 100 });
    // The rising series is painted under the window that is the whole axis: no column of one colour, and not all alike.
    const painted = async () => {
      await expect.poll(() => sliderOutline(image).then(({ flat }) => flat)).toBe(0);
      expect((await sliderOutline(image)).shapes).toBeGreaterThan(1);
    };
    await painted();
    await chart.getByRole("button", { name: "Zoom", exact: true }).click();
    const button = name => chart.getByRole("group", { name: "Zoom", exact: true }).getByRole("button", { name, exact: true });
    const zoom = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("zoom");
    await expect(button("7 days")).toBeEnabled({ timeout: 1500 });
    for (const name of ["30 days", "90 days", "All"]) await expect(button(name)).toBeDisabled();
    await button("7 days").click();
    await expect.poll(zoom).toBe("free:2026-12-04..2026-12-10");
    await painted(); // beside the window of seven days too
    await expect(rows).toBeVisible();
    await button("All").click();
    await expect.poll(zoom).toBeNull();
    await button("Undo zoom").click();
    await expect.poll(zoom).toBe("free:2026-12-04..2026-12-10");
    await page.keyboard.press("Escape");
    const authored = page.getByRole("group", { name: "Authored days", exact: true });
    await expect(authored.getByRole("img")).toBeVisible();
    for (const name of ["Zoom", "7 days", "All"]) await expect(authored.getByRole("button", { name, exact: true })).toHaveCount(0);
    expect(await slider(authored.getByRole("img"))).toMatchObject({ sliders: 1, start: 50, end: 100 });
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a free legend has the same keyboard isolation in German, without narrow or doubled-text overflow", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-inspection-"));
  try {
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Inspektion
name: inspektion
locale: de-DE
sources:
  t: {read: "(VALUES (1,1),(2,2),(3,3)) v(x, y)"}
tiles:
  - {type: kpi, title: Zeilen, sql: "SELECT COUNT(*) AS value FROM t"}
  - type: echarts
    title: Reihen
    sql: "SELECT x, y FROM t ORDER BY x"
    bind: {x: x, y: y}
    option: {legend: {}, toolbox: {feature: {restore: {}}, iconStyle: {borderColor: '#00ff00'}}, tooltip: {trigger: axis, renderMode: richText, alwaysShowContent: true, backgroundColor: '#ff00ff'}, dataZoom: [{type: slider, start: 25, end: 75, minSpan: 20, backgroundColor: '#ffff00'}], series: [{type: line, name: Revenue}, {type: line, name: Expenses}, {type: line, name: Profit}, {type: line, name: Forecast}]}
`);
    const html = path.join(dir, "page.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--offline", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    const network = [];
    page.on("console", message => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", error => errors.push(String(error)));
    page.on("request", request => /^https?:/.test(request.url()) && network.push(request.url()));
    await page.addInitScript(() => {
      if (window.devicePixelRatio !== 2) Object.defineProperty(window, "devicePixelRatio", { get: () => 2 });
    });
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(pathToFileURL(html).href);
    const chart = page.getByRole("group", { name: "Reihen", exact: true });
    const image = chart.getByRole("img");
    await expect(image).toBeVisible();
    const shown = () => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      return (await import(charts.url)).getInstanceByDom(node).getOption().legend[0].selected;
    });
    const point = name => image.evaluate(async (node, name) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const text = instance.getZr().storage.getDisplayList().find(e => e.style?.text === name);
      const rect = text.getBoundingRect().clone();
      rect.applyTransform(text.transform ?? [1, 0, 0, 1, 0, 0]);
      const box = node.getBoundingClientRect();
      return { x: box.x + rect.x + rect.width / 2, y: box.y + rect.y + rect.height / 2 };
    }, name);
    const yellow = () => image.locator("canvas").first().evaluate(node => {
      const { data } = node.getContext("2d").getImageData(0, 0, node.width, node.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] < 80 && data[i + 3] > 150) count++;
      return count;
    });
    const magenta = () => image.locator("canvas").evaluateAll(nodes => nodes.reduce((total, node) => {
      const { data } = node.getContext("2d").getImageData(0, 0, node.width, node.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] > 200 && data[i + 3] > 150) count++;
      return total + count;
    }, 0));
    const green = () => image.locator("canvas").first().evaluate(node => {
      const { data } = node.getContext("2d").getImageData(0, 0, node.width, node.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 1] > 200 && data[i + 2] < 80 && data[i + 3] > 150) count++;
      return count;
    });
    const liveControls = async () => {
      await expect.poll(yellow).toBeGreaterThan(0);
      await expect.poll(magenta).toBeGreaterThan(0);
      await expect.poll(green).toBeGreaterThan(0);
    };
    const cleanPng = async download => {
      const png = await pngPixels(page, download);
      const colors = { yellow: 0, magenta: 0, green: 0 };
      for (let i = 0; i < png.data.length; i += 4) {
        const [r, g, b, a] = png.data.slice(i, i + 4);
        if (a <= 150) continue;
        if (r > 200 && g > 200 && b < 80) colors.yellow++;
        if (r > 200 && g < 80 && b > 200) colors.magenta++;
        if (r < 80 && g > 200 && b < 80) colors.green++;
      }
      expect(colors).toEqual({ yellow: 0, magenta: 0, green: 0 });
    };
    const authoredZoom = () => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const zoom = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom[0];
      return { start: zoom.start, end: zoom.end, minSpan: zoom.minSpan, backgroundColor: zoom.backgroundColor };
    });
    const b = await point("Expenses");
    await page.mouse.click(b.x, b.y);
    const resting = { Revenue: true, Expenses: false, Profit: true, Forecast: true };
    await expect.poll(shown).toEqual(resting);
    const panel = chart.getByRole("group", { name: "Prüfen", exact: true });
    const fits = async () => {
      const result = await panel.evaluate(node => {
        const outer = node.getBoundingClientRect();
        const items = [...node.querySelectorAll("button")].map(button => {
          const rect = button.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: button.clientWidth, height: button.clientHeight, scrollWidth: button.scrollWidth, scrollHeight: button.scrollHeight };
        });
        return { outer: { left: outer.left, right: outer.right }, pageWidth: document.documentElement.scrollWidth <= innerWidth, panelWidth: node.clientWidth, panelScrollWidth: node.scrollWidth, items };
      });
      expect(result.pageWidth).toBe(true);
      expect(result.panelScrollWidth).toBeLessThanOrEqual(result.panelWidth + 1);
      for (const item of result.items) {
        expect(item.left).toBeGreaterThanOrEqual(result.outer.left - 1);
        expect(item.right).toBeLessThanOrEqual(result.outer.right + 1);
        expect(item.scrollWidth).toBeLessThanOrEqual(item.width + 1);
        expect(item.scrollHeight).toBeLessThanOrEqual(item.height + 1);
      }
      for (let i = 0; i < result.items.length; i++) for (let j = i + 1; j < result.items.length; j++) {
        const a = result.items[i], b = result.items[j];
        expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top).toBe(false);
      }
    };
    await chart.getByRole("button", { name: "Prüfen", exact: true }).focus();
    await page.keyboard.press("Enter");
    await fits();
    const isolate = chart.getByRole("button", { name: "Nur Forecast anzeigen", exact: true });
    await isolate.focus();
    await page.keyboard.press("Enter");
    await expect.poll(shown).toEqual({ Revenue: false, Expenses: false, Profit: false, Forecast: true });
    await fits();
    await chart.getByRole("button", { name: "Forecast wiederherstellen", exact: true }).click();
    await expect.poll(shown).toEqual(resting);
    await page.keyboard.press("Escape");
    const c = await point("Forecast");
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual({ Revenue: false, Expenses: false, Profit: false, Forecast: true });
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(shown).toEqual(resting);
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByRole("group", { name: "Zeilen", exact: true }).getByText("3", { exact: true })).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await chart.getByRole("button", { name: "Prüfen", exact: true }).click();
    await expect(panel).toBeVisible();
    await chart.getByRole("button", { name: "Nur Revenue anzeigen", exact: true }).click();
    await expect(chart.getByRole("button", { name: "Revenue wiederherstellen", exact: true })).toBeVisible();
    await fits();
    await page.keyboard.press("Escape");
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const inspect = chart.getByRole("button", { name: "Prüfen", exact: true });
    await inspect.focus();
    const pageScroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
    for (const width of [1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(inspect).toBeFocused();
      await expect.poll(() => inspect.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const clip = node.closest(".chart-toolbar").getBoundingClientRect();
        const style = getComputedStyle(node);
        const ring = Math.max(0, (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0));
        const width = Math.max(0, Math.min(rect.right + ring, clip.right) - Math.max(rect.left - ring, clip.left));
        const height = Math.max(0, Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top));
        return width * height / ((rect.width + 2 * ring) * rect.height);
      })).toBeGreaterThan(0.99);
      expect(await page.evaluate(() => ({ x: scrollX, y: scrollY }))).toEqual(pageScroll);
    }
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inspect).toBeFocused();
    const hover = await image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const instance = (await import(charts.url)).getInstanceByDom(node);
      const [x, y] = instance.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [2, 2]);
      const box = node.getBoundingClientRect();
      return { x: box.x + x, y: box.y + y };
    });
    await page.mouse.move(hover.x, hover.y, { steps: 5 });
    await page.mouse.move(0, 0); // alwaysShowContent leaves the richText tooltip pinned after the pointer leaves
    await expect.poll(magenta, { timeout: 3000 }).toBeGreaterThan(0);
    await liveControls();
    const menu = chart.getByRole("combobox", { name: "Reihen herunterladen", exact: true });
    const saved = page.waitForEvent("download");
    await menu.selectOption("png");
    await cleanPng(await saved);
    await liveControls(); // an ordinary successful export restores every live control
    // A throw from the real canvas encoder happens after ECharts has hidden excluded components.
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        HTMLCanvasElement.prototype.toDataURL = original;
        throw new Error("forced PNG");
      };
    });
    await menu.selectOption("png");
    const failure = page.getByRole("alert").filter({ hasText: "Reihen" });
    await expect.soft(failure).toHaveText("PNG-Download von Reihen fehlgeschlagen. Versuchen Sie PNG erneut oder laden Sie die Zeilen als CSV, Parquet oder Excel herunter.", { timeout: 3000 });
    await expect.soft(failure).not.toContainText("forced PNG", { timeout: 3000 });
    await expect(menu).toBeEnabled();
    await expect(menu).toHaveValue("");
    await liveControls(); // no resize is needed to restore the authored controls after a failed capture
    await page.setViewportSize({ width: 330, height: 900 });
    await liveControls();
    expect(await authoredZoom()).toEqual({ start: 25, end: 75, minSpan: 20, backgroundColor: "#ffff00" });
    const retrySaved = page.waitForEvent("download");
    await menu.selectOption("png");
    await cleanPng(await retrySaved);
    await liveControls(); // sample only after the retry has painted
    await inspect.click();
    await chart.getByRole("button", { name: "Nur Expenses anzeigen", exact: true }).click();
    await expect.poll(shown).toEqual({ Revenue: false, Expenses: true, Profit: false, Forecast: false });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Error|forced PNG/); // Firefox reports only "Error" to console.on
    expect(network).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a free tile draws its bound rows with axes and a click on a bar filters the KPI", async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-"));
  try {
    const html = path.join(dir, "page.html");
    stage(dir);
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: dir, stdio: "pipe" });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(pathToFileURL(html).href);
    const revenue = page.getByRole("group", { name: "Revenue", exact: true });
    await expect(revenue.getByText("$2,260.50")).toBeVisible();
    const bars = page.getByRole("group", { name: "Revenue by region (click a bar)", exact: true });
    await expect(bars.getByRole("img")).toHaveAttribute("aria-label", /for EU is 0, 850,.*for US is 1, 1410\.5/s);
    const box = await bars.locator("canvas").first().boundingBox();
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.8); // inside the EU bar
    await expect(revenue.getByText("$850.00")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("#region=EU");
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
