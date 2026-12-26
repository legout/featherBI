// Spec 0012 §3: a free ECharts tile (no preset; `option` + `bind`), built from examples/free-echarts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const example = path.join(root, "examples/free-echarts");

// The example's data is generated, never committed: its make.sql writes sales.parquet into the folder it runs in.
function stage(dir) {
  execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(example, "make.sql"), "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  fs.copyFileSync(path.join(example, "dashboard.yaml"), path.join(dir, "dashboard.yaml"));
}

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
      "option: {series: [{type: bar, itemStyle: {borderRadius: 4}}], dataZoom: [{type: slider, minSpan: 40}]}"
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
    expect(slider).toMatchObject({ type: "slider", minSpan: 40, start: 0, end: 100 });
    await expect.soft(chart.getByRole("button", { name: "Zoom", exact: true })).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("checkbox", { name: "Dark theme" }).check();
    await expect.poll(() => image.evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const { start, end, minSpan } = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom[0];
      return { start, end, minSpan };
    })).toEqual({ start: 0, end: 100, minSpan: 40 });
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
