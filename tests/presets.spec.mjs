// Presets journey: every preset on the hand data, opened over file://. Expected values are hand-computed in fixtures/hand/README.md.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cliArgs, cliCommand } from "./cli.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { filterButton, filterOptions, setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
// Spec 0001 §Tile types: the 17 presets of v1; spec 0004 §Four new presets.
const PRESETS = ["pareto", "histogram", "candlestick", "timeline", "line", "area", "bar", "stacked-bar", "hbar", "pie", "donut", "scatter", "heatmap", "treemap", "sunburst", "funnel", "gauge", "sankey", "waterfall", "boxplot", "calendar"];

test.beforeAll(() => {
  // Built as on a machine in Berlin, so the options of a TIMESTAMP WITH TIME ZONE dimension carry +01 and +02, not +00.
  for (const config of ["presets", "timestamps"]) execFileSync(cliCommand, cliArgs(["build", `fixtures/hand/${config}.yaml`]), { cwd: root, stdio: "pipe", env: { ...process.env, TZ: "Europe/Berlin" } });
});

async function open(page, name = "hand-presets") {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(root + `fixtures/hand/dist/${name}.html`).href);
  return errors;
}

const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const revenue = (page, amount) => expect(tile(page, "Revenue").getByText(amount, { exact: true })).toBeVisible();
// True once any canvas of the tile holds a painted pixel.
const painted = chart =>
  chart.evaluate(node =>
    [...node.querySelectorAll("canvas")].some(c => {
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
      return false;
    }),
  );
// A real mouse click on a chart, at the pixel the chart library reports for a data point (or at the middle of the donut ring).
async function clickChart(page, title, point, dx = 0) {
  const chart = tile(page, title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  await expect.poll(() => painted(chart)).toBe(true);
  await chart.scrollIntoViewIfNeeded(); // the mouse clicks at viewport coordinates
  const at = await chart.getByRole("img").evaluate(async (node, point) => {
    const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
    const echarts = await import(charts.url); // the page's own, already loaded copy
    const box = node.getBoundingClientRect();
    const [x, y] = point ? echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, point) : [box.width / 2 + 0.27 * Math.min(box.width, box.height), box.height / 2];
    return { x: box.x + x, y: box.y + y };
  }, point);
  await page.mouse.click(at.x + dx, at.y);
}

test("all 21 presets render, the bar tile shows revenue and target per region, KPI and text tiles are filled", async ({ page }) => {
  const errors = await open(page);
  const tiles = await page.evaluate(() => JSON.parse(document.getElementById("dashboard").textContent).tiles.filter(t => t.type === "echarts"));
  expect([...new Set(tiles.map(t => t.preset))].sort()).toEqual([...PRESETS].sort());
  for (const t of tiles) await expect.poll(() => painted(tile(page, t.title)), `preset ${t.preset}`).toBe(true);

  // README: EU 850.00 and US 1,410.50 revenue; targets EU 800 and US 1500. The chart describes its data for screen readers.
  const bars = tile(page, "Revenue vs target by region").getByRole("img");
  await expect(bars).toHaveAttribute("aria-label", /representing revenue\..*for EU is 0, 850,.*for US is 1, 1410\.5\..*representing target\..*for EU is 0, 800,.*for US is 1, 1500\./s);

  // A tile `option` restyles (here: names the series) and cannot replace the data: EU 850.00, US 1,410.50.
  const share = tile(page, "Revenue share by region").getByRole("img");
  await expect(share).toHaveAttribute("aria-label", /named Share\b.*for EU is 850,.*for US is 1410\.5\./s);
  await expect(share).not.toHaveAttribute("aria-label", /Injected/);

  // KPI: total 2,260.50 against targets 800 + 1500 = 2300, so (2260.5 - 2300) / 2300 = -1.7 %; three months of spark.
  await revenue(page, "$2,260.50");
  await expect(tile(page, "Revenue")).toContainText("-1.7%");
  await expect(tile(page, "Revenue").locator("svg")).toBeVisible();
  await expect(tile(page, "Orders").getByText("12", { exact: true })).toBeVisible();

  const about = tile(page, "About");
  await expect(about.getByRole("heading", { name: "Notes" })).toBeVisible();
  await expect(about).toContainText("Revenue is net of returns, in US dollars.");
  await expect(about.getByRole("listitem")).toHaveCount(2);
  await expect(about.getByRole("link", { name: "the fixture README" })).toHaveAttribute("href", "https://github.com/legout/featherBI");
  expect(errors).toEqual([]);
});

test("a click on a bar, a donut slice or a heatmap cell sets the filter, and the same click again clears it", async ({ page }) => {
  const errors = await open(page);
  const chips = page.getByLabel("Active filters");
  await revenue(page, "$2,260.50");

  // Bar: EU has a revenue bar (850) and a target bar (800) side by side; 20 px left of the pair's middle, at 400, is the revenue bar.
  await clickChart(page, "Revenue vs target by region", ["EU", 400], -20);
  await revenue(page, "$850.00");
  await expect(chips).toContainText("region: EU");
  await clickChart(page, "Revenue vs target by region", ["EU", 400], -20);
  await revenue(page, "$2,260.50");
  await expect(chips).toBeEmpty();

  // Donut: slices start at 12 o'clock and run clockwise, so Online (the first, 45 %) covers 3 o'clock.
  await clickChart(page, "Revenue by channel");
  await revenue(page, "$1,020.00");
  await expect(chips).toContainText("channel: Online");
  await clickChart(page, "Revenue by channel");
  await revenue(page, "$2,260.50");
  await expect(chips).toBeEmpty();

  // Heatmap: the EU × Online cell; EU + Online = 100 + 120 + 140.
  await clickChart(page, "Region × channel", ["EU", "Online"]);
  await revenue(page, "$360.00");
  await expect(chips).toContainText("region: EU");
  await expect(chips).toContainText("channel: Online");
  await clickChart(page, "Region × channel", ["EU", "Online"]);
  await revenue(page, "$2,260.50");
  await expect(chips).toBeEmpty();
  expect(errors).toEqual([]);
});

// Samples the real canvas from before its first paint; the click timestamp comes from the actual EU option click.
async function sampleChartMotion(page) {
  await page.addInitScript(() => {
    const motion = (window.__chartMotion = { click: null, frames: [] });
    document.addEventListener(
      "click",
      event => {
        if (event.target.closest('[role="option"]')?.textContent.trim() === "EU") motion.click = performance.now();
      },
      true,
    );
    let wasPainted = false;
    const sample = time => {
      const heading = [...document.querySelectorAll("h2")].find(node => node.textContent === "Revenue by channel");
      const canvas = heading?.closest('[role="group"]')?.querySelector("canvas");
      if (canvas?.width && canvas.height) {
        if (!wasPainted) {
          const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 3; i < pixels.length; i += 4)
            if (pixels[i]) {
              wasPainted = true;
              break;
            }
        }
        motion.frames.push({ time, painted: wasPainted, image: wasPainted ? canvas.toDataURL() : null });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

for (const reducedMotion of ["no-preference", "reduce"]) {
  test(`chart motion (${reducedMotion}): no entrance, updates settle within 250 ms`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await sampleChartMotion(page);
    const errors = await open(page);
    const chart = tile(page, "Revenue by channel");
    await expect.poll(() => painted(chart)).toBe(true);
    await page.waitForTimeout(1100); // the old entrance lasted 1000 ms: enough real frames to expose it
    const initial = await page.evaluate(() => window.__chartMotion.frames.filter(frame => frame.painted));
    expect(initial.length).toBeGreaterThan(1);
    expect(new Set(initial.map(frame => frame.image)).size, "the first painted frame is the final frame").toBe(1);

    await setFilter(page, "region", "EU");
    await revenue(page, "$850.00");
    await expect(chart).not.toHaveAttribute("aria-busy", "true");
    await expect.poll(async () => {
      const { click, frames } = await page.evaluate(() => window.__chartMotion);
      const before = frames.filter(frame => frame.painted && frame.time < click).at(-1)?.image;
      return before && frames.some(frame => frame.painted && frame.time >= click && frame.image !== before);
    }).toBe(true);
    await page.waitForTimeout(1600); // T was sampled before this poll returned, so this covers T + 1.5 s

    const { click, frames } = await page.evaluate(() => window.__chartMotion);
    const before = frames.filter(frame => frame.painted && frame.time < click);
    const after = frames.filter(frame => frame.painted && frame.time >= click);
    const changed = after.findIndex(frame => frame.image !== before.at(-1).image);
    expect(changed, "the EU data reaches the canvas").toBeGreaterThanOrEqual(0);
    const T = after[changed].time;
    const settled = after.find(frame => frame.time >= T + 1500);
    expect(settled, "a real frame at T + 1.5 s").toBeDefined();
    if (reducedMotion === "reduce") {
      for (const frame of after.slice(changed)) expect(frame.image, `frame at ${frame.time - T} ms`).toBe(settled.image);
    } else {
      const at250 = after.find(frame => frame.time >= T + 250);
      expect(at250, "a real frame at T + 250 ms").toBeDefined();
      expect(at250.image === settled.image, `frame at ${at250.time - T} ms is settled`).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}

test("a tile's own animation durations override the defaults", async ({ page }) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "presets-motion-"));
  try {
    fs.copyFileSync(`${root}fixtures/hand/sales.parquet`, path.join(tmp, "sales.parquet"));
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({
      title: "Motion options",
      name: "motion-options",
      sources: { sales: { read: "read_parquet('sales.parquet')" } },
      tiles: [{
        type: "echarts",
        preset: "donut",
        title: "Revenue by channel",
        option: { animationDuration: 800, animationDurationUpdate: 650 },
        sql: "SELECT channel AS name, SUM(revenue) AS value FROM sales GROUP BY 1",
      }],
    }));
    const html = path.join(tmp, "motion.html");
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", html]), { cwd: tmp, stdio: "pipe" });
    await page.goto(pathToFileURL(html).href);
    const chart = tile(page, "Revenue by channel");
    await expect.poll(() => painted(chart)).toBe(true);
    const option = await chart.getByRole("img").evaluate(async node => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      return echarts.getInstanceByDom(node).getOption();
    });
    expect({ animation: option.animation, animationDuration: option.animationDuration, animationDurationUpdate: option.animationDurationUpdate }).toEqual({
      animation: true,
      animationDuration: 800,
      animationDurationUpdate: 650,
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The canvas colour [r, g, b, a] at a data point of a chart, with the pixel it was read at.
async function at(page, title, point, seriesIndex = 0) {
  const chart = tile(page, title);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  return chart.getByRole("img").evaluate(
    async (node, { point, seriesIndex }) => {
      const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
      const echarts = await import(charts.url);
      const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex }, point);
      const canvas = node.querySelector("canvas");
      const scale = canvas.width / canvas.clientWidth;
      return { x, y, rgba: [...canvas.getContext("2d", { willReadFrequently: true }).getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data] };
    },
    { point, seriesIndex },
  );
}
const colour = (...args) => at(...args).then(p => p.rgba.join());
// Waits until a chart has finished drawing its current data. After a filter change the bars of the previous data shrink
// away while the new ones grow, so until then a pixel can show a bar that is on its way out.
const settled = (page, title) =>
  expect
    .poll(() =>
      tile(page, title)
        .getByRole("img")
        .evaluate(async node => {
          const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
          const echarts = await import(charts.url);
          return echarts.getInstanceByDom(node).getZr().animation.isFinished();
        }),
    )
    .toBe(true);

test("pareto sorts the bars descending and its cumulative line ends at 100 %", async ({ page }) => {
  const errors = await open(page);
  const title = "Revenue Pareto";
  // README: US Retail 750.50, US Online 660, EU Retail 490, EU Online 360; the SQL returns them by name.
  const order = ["US Retail", "US Online", "EU Retail", "EU Online"];
  const xs = [];
  for (const name of order) xs.push((await at(page, title, [name, 0])).x);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(new Set(xs).size).toBe(4);
  // The line (series 1, right axis 0..100) passes through the hand-computed cumulative shares and ends at 100.
  const line = name => colour(page, title, [name, { "US Retail": 33.2, "US Online": 62.4, "EU Retail": 84.07, "EU Online": 100 }[name]], 1);
  // The line is drawn from left to right, so its last point matches its first one only when it is complete.
  await expect.poll(async () => (await line("EU Online")) === (await line("US Retail"))).toBe(true);
  const stroke = await line("US Retail");
  expect(stroke).not.toBe(await colour(page, title, ["US Retail", 100])); // the bar under it
  for (const name of order) expect(await line(name), name).toBe(stroke);
  expect(errors).toEqual([]);
});

test("histogram bars share their edges on a value axis and are as high as their count", async ({ page }) => {
  const errors = await open(page);
  const title = "Order value distribution";
  // README: bins 100..150 (3), 150..200 (3), 200..250 (4), 250..300 (2).
  await expect.poll(() => painted(tile(page, title))).toBe(true);
  await expect.poll(async () => (await at(page, title, [225, 3.7])).rgba[3], "the 200..250 bar reaches 4").toBe(255);
  const fill = await colour(page, title, [125, 0.5]);
  // The shared edge itself and both sides of it are bar, with no gap between.
  for (const edge of [150, 200, 250]) for (const x of [edge - 2, edge, edge + 2]) expect(await colour(page, title, [x, 0.5]), `at ${x}`).toBe(fill);
  expect(await colour(page, title, [225, 3.7])).toBe(fill);
  expect(await colour(page, title, [125, 3.3]), "above the 100..150 bar").not.toBe(fill);
  expect(await colour(page, title, [275, 2.3]), "above the 250..300 bar").not.toBe(fill);
  expect(await colour(page, title, [275, 1.7])).toBe(fill);

  // By channel (README): Online alone in 100..150 and Retail alone in 150..200 fill their bin; 200..250 holds both,
  // side by side in series order: Online (3) from 200 to 225, Retail (1) from 225 to 250.
  const split = "Order value distribution by channel";
  await expect.poll(async () => (await at(page, split, [212, 2.7])).rgba[3], "the Online 200..250 bar reaches 3").toBe(255);
  const [online, retail] = [await colour(page, split, [125, 0.5]), await colour(page, split, [175, 0.5])];
  expect(online).not.toBe(retail);
  for (const x of [102, 148]) expect(await colour(page, split, [x, 2.7]), `Online alone at ${x}`).toBe(online);
  expect(await colour(page, split, [212, 2.7]), "Online, 3 high").toBe(online);
  expect(await colour(page, split, [237, 0.5]), "Retail, 1 high").toBe(retail);
  expect([online, retail], "above Retail's 1").not.toContain(await colour(page, split, [237, 2]));
  expect([online, retail], "above Online's 3").not.toContain(await colour(page, split, [212, 3.3]));
  expect(errors).toEqual([]);
});

test("candlestick draws a rising row in the theme's success colour, with the volume below", async ({ page }) => {
  const errors = await open(page);
  const title = "Price by day";
  // The theme's own success and error colours, resolved to RGB by the browser.
  const theme = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d");
    return Object.fromEntries(
      ["success", "error"].map(name => {
        context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`);
        context.fillRect(0, 0, 1, 1);
        return [name, [...context.getImageData(0, 0, 1, 1).data]];
      }),
    );
  });
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // README: 2025-01-05 rises from 100 to 110, 2025-01-15 falls from 110 to 102. `x` is a SQL DATE.
  const body = point => at(page, title, point).then(p => p.rgba);
  await expect.poll(async () => (await body(["2025-01-05", 105]))[3]).toBe(255);
  const [rising, falling] = [await body(["2025-01-05", 105]), await body(["2025-01-15", 106])];
  expect(distance(rising, theme.success)).toBeLessThan(distance(rising, theme.error));
  expect(distance(falling, theme.error)).toBeLessThan(distance(falling, theme.success));
  // Volume 1500 on 2025-01-15: a bar (series 1) below the candle's low of 98.
  await expect.poll(async () => (await at(page, title, ["2025-01-15", 750], 1)).rgba[3]).toBe(255);
  expect((await at(page, title, ["2025-01-15", 750], 1)).y).toBeGreaterThan((await at(page, title, ["2025-01-15", 98])).y);
  // A click on the 2025-01-15 candle sets `day`; that day has one order of 150.00. The same click again clears it.
  await clickChart(page, title, ["2025-01-15", 106]);
  await revenue(page, "$150.00");
  await expect(page.getByLabel("Active filters")).toContainText("day: 2025-01-15");
  await clickChart(page, title, ["2025-01-15", 106]);
  await revenue(page, "$2,260.50");
  await expect(page.getByLabel("Active filters")).toBeEmpty();
  expect(errors).toEqual([]);
});

test("a raw DATE x is a category: line and bar draw their points, labelled as ISO days, and a click sets the day", async ({ page }) => {
  const errors = await open(page);
  // README: EU sold 150.00 on 2025-01-15, the only order of that day. Series 0 is EU; a click must hit the point.
  const line = "Revenue by day and region";
  await expect(tile(page, line).getByRole("img")).toHaveAttribute("aria-label", /2025-01-15/);
  await expect(tile(page, line).getByRole("img")).not.toHaveAttribute("aria-label", /\d{13}/); // no epoch milliseconds
  await clickChart(page, line, ["2025-01-15", 150]);
  await revenue(page, "$150.00");
  await expect(page.getByLabel("Active filters")).toContainText("day: 2025-01-15");
  // The control and the hash hold the same value as after a pick in the select.
  await expect(filterButton(page, "day")).toHaveText("2025-01-15");
  expect(new URL(page.url()).hash).toBe("#day=2025-01-15");
  await clickChart(page, line, ["2025-01-15", 150]);
  await revenue(page, "$2,260.50");
  await expect(page.getByLabel("Active filters")).toBeEmpty();
  // Without `series`: 2025-02-05 has 120 + 220 = 340, so its bar covers 170 and ends below 400.
  const bar = "Daily revenue";
  // The chart is back on all nine days (the click above had left it one day) and has finished drawing them.
  await expect(tile(page, bar).getByRole("img")).toHaveAttribute("aria-label", /2025-02-05/);
  await settled(page, bar);
  await expect.poll(async () => (await at(page, bar, ["2025-02-05", 170])).rgba[3]).toBe(255);
  expect(await colour(page, bar, ["2025-02-05", 370]), "above the 340 bar").not.toBe(await colour(page, bar, ["2025-02-05", 170]));
  expect(errors).toEqual([]);
});

test("a TIMESTAMP x keeps one category per instant, also within one second, and a click sets that instant", async ({ page }) => {
  const errors = await open(page, "hand-timestamps");
  // README: four instants with 10, 20, 30 and 40; two pairs share a second. The labels are the select's options.
  const title = "Amount by instant";
  const instants = ["2025-01-05 12:00:00.1", "2025-01-05 12:00:00.9", "2025-01-05 12:00:01", "2025-01-05 12:00:01.123456"];
  const amount = text => expect(tile(page, "Amount").getByText(text, { exact: true })).toBeVisible();
  await amount("100");
  await expect(filterOptions(page, "instant")).toHaveText(instants);
  const label = await tile(page, title).getByRole("img").getAttribute("aria-label");
  for (const [i, instant] of instants.entries()) expect(label, instant).toContain(`the data for ${instant} is ${i}, ${10 * (i + 1)}`);
  // Four bars at four places, left to right.
  const xs = [];
  for (const instant of instants) xs.push((await at(page, title, [instant, 5])).x);
  expect(new Set(xs).size).toBe(4);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  // A click on the 12:00:00.9 bar (20) leaves that instant alone; the same click again clears it.
  await clickChart(page, title, ["2025-01-05 12:00:00.9", 10]);
  await amount("20");
  await expect(page.getByLabel("Active filters")).toContainText("instant: 2025-01-05 12:00:00.9");
  await expect(filterButton(page, "instant")).toHaveText("2025-01-05 12:00:00.9");
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe("#instant=2025-01-05 12:00:00.9");
  await clickChart(page, title, ["2025-01-05 12:00:00.9", 10]);
  await amount("100");
  // Microseconds keep their identity too: 40 at 12:00:01.123456.
  await clickChart(page, title, ["2025-01-05 12:00:01.123456", 20]);
  await amount("40");
  await expect(page.getByLabel("Active filters")).toContainText("instant: 2025-01-05 12:00:01.123456");
  await clickChart(page, title, ["2025-01-05 12:00:01.123456", 20]);
  await amount("100");

  // README: TIMESTAMP_NS, two instants one nanosecond apart (1 and 2) and a third (4) are three categories.
  const precise = text => expect(tile(page, "Precise amount").getByText(text, { exact: true })).toBeVisible();
  const chips = page.getByLabel("Active filters");
  await precise("7");
  const nanos = ["2025-01-05 12:00:00.123456001", "2025-01-05 12:00:00.123456002", "2025-07-05 12:00:00"];
  await expect(filterOptions(page, "ns")).toHaveText(nanos);
  const byNano = await tile(page, "Amount by nanosecond").getByRole("img").getAttribute("aria-label");
  for (const [i, nano] of nanos.entries()) expect(byNano, nano).toContain(`the data for ${nano} is ${i}, ${[1, 2, 4][i]}`);
  await clickChart(page, "Amount by nanosecond", [nanos[1], 1]);
  await precise("2");
  await expect(chips).toContainText(`ns: ${nanos[1]}`);
  await expect(filterButton(page, "ns")).toHaveText(nanos[1]);
  await clickChart(page, "Amount by nanosecond", [nanos[1], 1]);
  await precise("7");
  await expect(chips).toBeEmpty();

  // TIMESTAMP WITH TIME ZONE: the chart shows UTC (+00); the options were written in Berlin (12:00 UTC is 13:00+01 in
  // January, 14:00+02 in July). A click sets the option of the same instant: 1 + 2 = 3 in January, 4 in July.
  await expect(filterOptions(page, "zoned")).toHaveText(["2025-01-05 13:00:00.5+01", "2025-07-05 14:00:00+02"]);
  const byZone = await tile(page, "Amount by zoned instant").getByRole("img").getAttribute("aria-label");
  expect(byZone).toContain("the data for 2025-01-05 12:00:00.5+00 is 0, 3");
  expect(byZone).toContain("the data for 2025-07-05 12:00:00+00 is 1, 4");
  // The July bar left the chart with the `ns` filter above and grows back in: it is clicked once it is drawn.
  await expect(tile(page, "Amount by zoned instant").getByRole("img")).toHaveAttribute("aria-label", /2025-07-05/);
  await settled(page, "Amount by zoned instant");
  await expect.poll(async () => (await at(page, "Amount by zoned instant", ["2025-07-05 12:00:00+00", 3.5])).rgba[3]).toBe(255);
  for (const [utc, option, sum] of [["2025-07-05 12:00:00+00", "2025-07-05 14:00:00+02", "4"], ["2025-01-05 12:00:00.5+00", "2025-01-05 13:00:00.5+01", "3"]]) {
    await clickChart(page, "Amount by zoned instant", [utc, 2]);
    await precise(sum);
    await expect(chips).toContainText(`zoned: ${option}`);
    await expect(filterButton(page, "zoned")).toHaveText(option);
    await clickChart(page, "Amount by zoned instant", [utc, 2]);
    await precise("7");
    await expect(chips).toBeEmpty();
  }
  expect(errors).toEqual([]);
});

test("timeline draws one bar per row from its start to its end", async ({ page }) => {
  const errors = await open(page);
  const title = "Machine states";
  const hour = h => Date.UTC(2025, 0, 6, 0, h * 60);
  // Series are the states in row order: 0 = run, 1 = down. Both share the axes, so either finds a pixel.
  const bar = (name, h) => colour(page, title, [hour(h), name]);
  await expect.poll(async () => (await at(page, title, [hour(10), "M1"])).rgba[3]).toBe(255);
  const run = await bar("M1", 10); // M1 08:00..12:00 run
  expect(await bar("M1", 8.2)).toBe(run);
  expect(await bar("M1", 11.8)).toBe(run);
  const down = await bar("M1", 12.5); // M1 12:00..13:00 down
  expect(down).not.toBe(run);
  expect(await bar("M1", 12.2)).toBe(down);
  expect(await bar("M1", 12.8)).toBe(down);
  expect(await bar("M1", 13.5), "M1 has no row from 13:00 to 14:00").not.toBe(run);
  expect(await bar("M1", 13.5)).not.toBe(down);
  expect(await bar("M1", 15)).toBe(run); // M1 14:00..16:00 run
  expect(await bar("M2", 9.2)).toBe(run); // M2 09:00..15:00 run
  expect(await bar("M2", 14.8)).toBe(run);
  expect(await bar("M2", 8.5), "M2 starts at 09:00").not.toBe(run);
  expect(await bar("M2", 15.5), "M2 ends at 15:00").not.toBe(run);
  expect(errors).toEqual([]);
});

test("the charts follow the light/dark toggle", async ({ page }) => {
  await open(page);
  const chart = tile(page, "Revenue vs target by region");
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  const image = () => chart.locator("canvas").first().evaluate(c => c.toDataURL());
  const dark = page.getByRole("checkbox", { name: "Dark theme" });
  await dark.uncheck();
  await expect.poll(() => painted(chart)).toBe(true);
  await expect(chart).not.toHaveAttribute("aria-busy", "true");
  const light = await image();
  await dark.check();
  await expect.poll(image).not.toBe(light);
  await dark.uncheck();
  await expect.poll(image).toBe(light);
});
