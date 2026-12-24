// Spec 0021 §3 and acceptance 4. Sales expectations are hand-derived in fixtures/hand/README.md;
// synthetic statistics below come from the rows written in each SQL fixture, not from implementation output.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";
import { setFilter } from "./filter-control.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
let dir;
const EXPLORER = `title: Summary explorer
name: summary-explorer
design: explorer
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
tiles:
  - {type: table, title: Sales, source: sales, columns: [order_date, region, channel, revenue]}
`;
const CLASSIC = EXPLORER.replace("design: explorer", "design: classic-bi");
const MODES = `title: Summary modes
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Alias, source: sales, columns: [region, revenue], summaries: true}
  - {type: table, title: Stats, source: sales, columns: [region, revenue], summaries: stats}
  - {type: table, title: Quiet, source: sales, columns: [region, revenue], summaries: false, search: false, filters: false}
`;
const TYPES = `title: Summary types
design: explorer
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - type: table
    title: Types
    summaries: charts
    sql: >-
      SELECT 1::TINYINT AS tiny, 100.00::DECIMAL(10,2) AS amount, 1.5::DOUBLE AS floating,
        'EU'::VARCHAR AS label, DATE '2025-01-01' AS day, TIMESTAMP '2025-01-01 12:00:00' AS moment,
        true AS flag, [1, 2] AS items
      UNION ALL SELECT 2, 200.00, 2.5, 'EU', DATE '2025-01-01', TIMESTAMP '2025-01-01 13:00:00', true, [3]
      UNION ALL SELECT 3, 100.00, NULL, 'US', DATE '2025-01-02', TIMESTAMP '2025-01-02 12:00:00', false, NULL
      UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  - type: table
    title: Unsigned
    summaries: charts
    sql: "SELECT i::UINTEGER AS quantity FROM range(3) t(i)"
  - type: table
    title: Highcard
    summaries: charts
    sql: "SELECT 'K' || lpad(i::VARCHAR, 2, '0') AS label FROM range(20) t(i)"
`;
const wideColumns = Array.from({ length: 20 }, (_, i) => `id AS c${String(i + 1).padStart(2, "0")}`).join(", ");
const WIDE = `title: Lazy summaries
design: explorer
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Wide, summaries: charts, page_size: 1, sql: "SELECT id, ${wideColumns} FROM range(3) t(id)"}
`;
const SAMPLING = `title: Sampled summaries
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - {type: table, title: Sampling, summaries: stats, sql: "SELECT id FROM range(150000) t(id)"}
  - {type: table, title: Boundary, summaries: stats, sql: "SELECT id FROM range(100000) t(id)"}
`;
const INSTANTS = `title: Timestamp summaries
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - type: table
    title: Instants
    summaries: charts
    sql: >-
      SELECT TIMESTAMP '2025-01-05 09:00:00' AS moment
      UNION ALL SELECT TIMESTAMP '2025-01-05 10:00:00'
      UNION ALL SELECT TIMESTAMP '2025-01-05 11:00:00'
`;
const FRACTIONAL_INSTANTS = `title: Fractional timestamp summaries
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - type: table
    title: Fractional instants
    summaries: charts
    sql: >-
      SELECT TIMESTAMP '2025-01-05 09:00:00.500' AS moment
      UNION ALL SELECT TIMESTAMP '2025-01-06 10:00:00.250'
  - type: table
    title: Microseconds
    summaries: charts
    sql: >-
      SELECT 501 AS id, TIMESTAMP '2024-11-03 05:15:00.500000' AS moment
      UNION ALL SELECT 502, TIMESTAMP '2024-11-03 05:15:00.500001'
      UNION ALL SELECT 503, TIMESTAMP '2024-11-03 05:15:00.500002'
`;
// Six columns, four of them histograms: wider than a phone, so a rebuilt header can leave a column outside the table's
// scroll area. units 93 and 94 share bin 10 of 12 (range 0–120); label b holds ids 4–6; flag is true for the odd ids.
const FOCUS_ROWS = `SELECT * FROM (VALUES
      (1, TIMESTAMP '2025-01-05 09:00:00', 0, DATE '2025-01-01', 'a', true),
      (2, TIMESTAMP '2025-01-05 15:00:00', 11, DATE '2025-01-02', 'a', false),
      (3, TIMESTAMP '2025-01-06 10:00:00', 12, DATE '2025-01-03', 'a', true),
      (4, TIMESTAMP '2025-01-07 10:00:00', 25, DATE '2025-01-04', 'b', false),
      (5, TIMESTAMP '2025-01-08 10:00:00', 54, DATE '2025-01-05', 'b', true),
      (6, TIMESTAMP '2025-01-09 10:00:00', 93, DATE '2025-01-06', 'b', false),
      (7, TIMESTAMP '2025-01-10 10:00:00', 94, DATE '2025-01-07', 'c', true),
      (8, TIMESTAMP '2025-01-11 10:00:00', 120, DATE '2025-01-08', 'c', false)) t(id, moment, units, worked, label, flag)`;
const FOCUS = `title: Summary focus
query: false
sources:
  work: {read: "(${FOCUS_ROWS.replace(/\s+/g, " ")})"}
tiles:
  - {type: table, title: Work, source: work, columns: [id, moment, units, worked, label, flag], summaries: charts}
`;

// Rows 1 and 2 share a day; row 1 keeps microseconds (and nanoseconds in `ns`) a millisecond Date would lose.
// A 25-hour span puts the three rows in bins 1, 3 and 12 of every column, one row each.
const STAMP_ROWS = `SELECT * FROM (VALUES
      (1, TIMESTAMP '2025-01-05 09:00:00.500900', TIMESTAMP_NS '2025-01-05 09:00:00.500900123'),
      (2, TIMESTAMP '2025-01-05 15:00:00', TIMESTAMP_NS '2025-01-05 15:00:00.000000001'),
      (3, TIMESTAMP '2025-01-06 10:00:00', TIMESTAMP_NS '2025-01-06 10:00:00')) t(id, moment, ns)`;
const STAMPS = `title: Exact timestamp bins
query: false
sources:
  events: {read: "(SELECT id, moment FROM (${STAMP_ROWS.replace(/\s+/g, " ")}))"}
date: {col: moment, default: all}
tiles:
  - {type: table, title: Events, source: events, columns: [id, moment], summaries: charts}
  - type: table
    title: Stamp types
    summaries: charts
    sql: >-
      SELECT id, CAST(moment AS TIMESTAMP_S) AS s, CAST(moment AS TIMESTAMP_MS) AS ms, ns, CAST(moment AS TIMESTAMPTZ) AS tz
      FROM (${STAMP_ROWS})
      ORDER BY id
`;

// The review's fixture (PR #436): seven columns, four histograms and German labels, wider than a phone. units 51 and 52
// share a bin; packed holds eight instants a microsecond apart and one outlier, so its first bin keeps eight rows.
const DESK = `title: Dispatch desk
locale: de-DE
query: false
design: classic-bi
sources:
  shipments:
    read: >-
      (SELECT i + 41 AS item, TIMESTAMP '2026-03-19 17:03:55.123451' + (i % 3) * INTERVAL 1 MICROSECOND AS scanned,
        CASE i WHEN 0 THEN 0 WHEN 1 THEN 7 WHEN 2 THEN 21 WHEN 3 THEN 42 WHEN 4 THEN 51 WHEN 5 THEN 52 WHEN 6 THEN 77 WHEN 7 THEN 95 ELSE 120 END AS units,
        DATE '2026-03-19' + i::INT AS sent, ['A','B','C'][1 + i % 3] AS tier, i%2=0 AS paid,
        TIMESTAMP '2026-03-20 07:04:03.258001' + (CASE WHEN i=8 THEN 120 ELSE i END) * INTERVAL 1 MICROSECOND AS packed
      FROM range(9) x(i))
tiles:
  - type: table
    title: Shipments
    source: shipments
    columns: [item, scanned, units, sent, tier, paid, packed]
    summaries: charts
`;

// #440. The joint review's five DECIMAL values, a hundredth apart where a double holds none of them, and the types a
// number cannot show: TIME, INTERVAL, a list and a struct of DECIMALs.
const EXACT = `title: Exact summaries
query: false
sources:
  sales: {read: "read_parquet('sales.parquet')"}
tiles:
  - type: table
    title: Exact
    summaries: charts
    sql: >-
      SELECT * FROM (VALUES
      (1, 12345678901234567.8900::DECIMAL(21,4), TIME '12:34:56.789', INTERVAL 1 HOUR, [1.50::DECIMAL(9,2)], {'amount': 0.02::DECIMAL(9,2)}),
      (2, 12345678901234567.9000, TIME '01:02:03', INTERVAL '1 year 2 months 3 days 04:05:06.789', [2.25, 3.00], {'amount': 1.10}),
      (3, 12345678901234567.9100, TIME '02:00:00', INTERVAL 2 HOUR, [], {'amount': 2.00}),
      (4, 12345678901234567.9200, TIME '03:00:00', INTERVAL 3 HOUR, NULL, NULL),
      (5, 12345678901234567.9300, TIME '04:00:00', INTERVAL 4 HOUR, [4.00], {'amount': 4.00})) t(id, amount, h, duration, price, reading)
`;

function build(name, yaml) {
  fs.writeFileSync(path.join(dir, `${name}.yaml`), yaml);
  execFileSync(cliCommand, cliArgs(["build", `${name}.yaml`, "--out", `${name}.html`]), { cwd: dir, stdio: "pipe" });
}

test.beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-summaries-"));
  fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  build("explorer", EXPLORER);
  build("classic", CLASSIC);
  build("modes", MODES);
  build("types", TYPES);
  build("exact", EXACT);
  build("wide", WIDE);
  build("wide-frozen", WIDE.replace("page_size: 1,", "page_size: 1, fields: {id: {freeze: left}},"));
  build("sampling", SAMPLING);
  build("instants", INSTANTS);
  build("fractional-instants", FRACTIONAL_INSTANTS);
  build("stamps", STAMPS);
  build("focus", FOCUS);
  build("focus-frozen", FOCUS.replace("summaries: charts}", "summaries: charts, fields: {moment: {freeze: right}, units: {freeze: right}}}"));
  build("desk", DESK);
  build("desk-pair", DESK.replace("columns: [item, scanned, units, sent, tier, paid, packed]", "columns: [tier, packed]"));
  for (const design of ["market-desk", "timetable-board"]) build(design, EXPLORER.replace("design: explorer", `design: ${design}`).replace("columns: [order_date, region, channel, revenue]}", "columns: [order_date, region, channel, revenue], summaries: true}"));
  build("visible-grid", EXPLORER.replace("design: explorer", "design: visible-grid").replace("columns: [order_date, region, channel, revenue]}", "columns: [order_date, region, channel, revenue], summaries: true, search: false, filters: false}"));
  build("german", `locale: de-DE\n${CLASSIC.replace("columns: [order_date, region, channel, revenue]}", "columns: [order_date, region, channel, revenue], summaries: true}")}`);
  build("report", CLASSIC.replace("design: classic-bi", "design: report").replace("columns: [order_date, region, channel, revenue]}", "columns: [order_date, region, channel, revenue], summaries: true}"));
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const open = (page, name) => page.goto(pathToFileURL(path.join(dir, `${name}.html`)).href);
const tile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}(?: ·|$)`) });
const header = (table, column) => table.getByRole("columnheader", { name: new RegExp(`^${column}(?:\\s|$)`, "i") });
const summary = (table, column) => header(table, column).getByRole("group", { name: `Summary for ${column}`, exact: true });
const rows = table => table.locator("tbody tr");
const pills = table => table.getByRole("list", { name: "Table filters", exact: true });
const toggle = table => table.getByRole("button", { name: "Summaries", exact: true });
function watch(page) {
  const errors = [];
  page.on("console", message => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", error => errors.push(String(error)));
  return errors;
}

const titleButton = (table, column) => header(table, column).getByRole("button", { name: column, exact: true });
// Where keyboard focus is, judged by its bounding box against the table's scroll area (the part of the table one can see).
const focusPlace = page => page.evaluate(() => {
  const node = document.activeElement;
  if (!node || node === document.body) return "BODY";
  const view = node.closest("table")?.parentElement;
  if (!view) return "outside the table";
  const [box, frame] = [node.getBoundingClientRect(), view.getBoundingClientRect()];
  const [left, top] = [frame.left + view.clientLeft, frame.top + view.clientTop];
  const inside = box.width > 0 && box.height > 0 && box.left >= left - 1 && box.right <= left + view.clientWidth + 1 && box.top >= top - 1 && box.bottom <= top + view.clientHeight + 1;
  return inside ? "visible in the table" : `clipped at x ${Math.round(box.left)}–${Math.round(box.right)}, table x ${Math.round(left)}–${Math.round(left + view.clientWidth)}`;
});
const scrolls = table => table.getByRole("table").evaluate(node => [node.parentElement.scrollLeft, node.parentElement.scrollTop, window.scrollX, window.scrollY]);

// Holds back the lazy summary loads on request, so the state between the rebuild and its bars can be observed.
const holdable = page => page.addInitScript(() => {
  const Real = window.IntersectionObserver;
  const held = [];
  window.IntersectionObserver = class extends Real {
    constructor(callback, options) {
      super((entries, observer) => (window.holdSummaries ? held.push(() => callback(entries, observer)) : callback(entries, observer)), options);
    }
  };
  // `keep`: how many of the first held notices stay held, e.g. 1 for the one from before the first scroll.
  window.releaseSummaries = (keep = 0) => {
    window.holdSummaries = keep > 0;
    for (const run of held.splice(keep)) run();
  };
});
// Holds back the engine's last reply to each query on request (its statement is closed), so that several results can
// arrive in one task, before the browser looks at the layout again.
const holdableReplies = page => page.addInitScript(() => {
  const Real = window.Worker;
  const closing = new Set();
  const held = [];
  window.Worker = class extends Real {
    postMessage(message, ...rest) {
      if (message?.type === "CLOSE_PREPARED") closing.add(message.messageId);
      super.postMessage(message, ...rest);
    }
    addEventListener(type, listener, ...rest) {
      super.addEventListener(type, type !== "message" ? listener : event => (window.holdReplies && closing.has(event.data?.requestId) ? held.push(() => listener(event)) : listener(event)), ...rest);
    }
  };
  window.heldReplies = () => held.length;
  window.releaseReplies = () => {
    window.holdReplies = false;
    for (const run of held.splice(0)) run();
  };
});
const deskSummary = (table, column) => header(table, column).getByRole("group", { name: `Spaltenübersicht für ${column}`, exact: true });
// Every summary in or beside the table's scroll area (the ones its lazy loader asks for) has drawn its statistics.
const summariesLoaded = table => expect.poll(() => table.getByRole("table").evaluate(node => {
  const frame = node.parentElement.getBoundingClientRect();
  const near = [...node.querySelectorAll("thead th > [role=group]")].filter(group => {
    const box = group.getBoundingClientRect();
    return box.right > frame.left - 190 && box.left < frame.right + 190;
  });
  return near.length > 0 && near.every(group => group.children[1]?.textContent.trim());
}), { timeout: 10000 }).toBe(true);
// Left edge, width and height of every column header, in CSS pixels.
const headerBoxes = table => table.getByRole("columnheader").evaluateAll(nodes => nodes.map(node => {
  const box = node.getBoundingClientRect();
  return [box.left, box.width, box.height].map(Math.round);
}));
const headerShift = (a, b) => Math.max(...a.flatMap((box, i) => box.map((value, j) => Math.abs(value - b[i][j]))));
const wholeInWindow = locator => locator.evaluate(node => {
  const box = node.getBoundingClientRect();
  return box.width > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth ? "whole in the window" : `y ${Math.round(box.top)}–${Math.round(box.bottom)} of ${window.innerHeight}`;
});

// Activates one summary bar and follows the focus: at once on the column's title button, visible, then by Tab on the first new bar.
async function expectFocusFollowsActivation(page, table, { column, bar, how, kept }) {
  await summary(table, column).scrollIntoViewIfNeeded();
  const control = summary(table, column).getByRole("button", { name: bar, exact: true });
  await control.scrollIntoViewIfNeeded();
  if (how === "pointer") await control.click();
  else {
    await control.focus();
    await page.keyboard.press(how);
  }
  await expect(rows(table)).toHaveCount(kept);
  // The rows and the header are painted together: focus is placed by then, not after the lazy summary query.
  expect.soft(await focusPlace(page)).toBe("visible in the table");
  const title = titleButton(table, column);
  await expect.soft(title).toBeFocused({ timeout: 5000 });
  await expect(title).toBeInViewport({ timeout: 5000 });
  if (how !== "pointer") expect(await title.evaluate(node => node.matches(":focus-visible") && getComputedStyle(node).outlineStyle !== "none")).toBe(true);
  expect(await header(table, column).getAttribute("aria-sort")).toBeNull();
  const first = summary(table, column).getByRole("button").first();
  await expect(first).toBeVisible();
  expect(await focusPlace(page)).toBe("visible in the table");
  await expect(title).toBeFocused({ timeout: 5000 });
  await page.keyboard.press("Tab"); // the column's menu button (#418), then the bars
  await expect(page.getByRole("button", { name: /^Options for / }).and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused({ timeout: 5000 });
  expect(await focusPlace(page)).toBe("visible in the table");
  await table.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(rows(table)).toHaveCount(8);
}

async function expectCaptionsContained(table, column, labels) {
  for (const label of labels) {
    const control = summary(table, column).getByRole("button", { name: new RegExp(`^${label}:`) });
    const caption = control.getByText(label, { exact: true });
    await expect(caption).toBeVisible();
    const [controlBox, captionBox] = await Promise.all([control.boundingBox(), caption.boundingBox()]);
    if (!controlBox || !captionBox) throw new Error(`${column} ${label} has no rendered geometry`);
    expect(controlBox.y + controlBox.height).toBeGreaterThanOrEqual(captionBox.y + captionBox.height - 1);
    expect(await control.evaluate(node => node.scrollHeight <= node.clientHeight + 2)).toBe(true);
  }
}

async function expectActionableTargets(table) {
  for (const column of ["region", "revenue"]) {
    const group = summary(table, column);
    await group.scrollIntoViewIfNeeded();
    const controls = group.getByRole("button");
    await expect(controls.first()).toBeVisible();
    const boxes = await controls.evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }));
    for (const box of boxes) {
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
    boxes.sort((a, b) => a.x - b.x);
    for (let i = 1; i < boxes.length; i++) {
      const [a, b] = [boxes[i - 1], boxes[i]];
      expect(Math.hypot((b.x + b.width / 2) - (a.x + a.width / 2), (b.y + b.height / 2) - (a.y + a.height / 2))).toBeGreaterThanOrEqual(24);
    }
  }
}

async function barTrackContrast(table) {
  const group = summary(table, "revenue");
  await group.scrollIntoViewIfNeeded();
  const control = group.getByRole("button").first();
  await expect(control).toBeVisible();
  return control.evaluate(node => {
    const rgba = color => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const surface = rgba(getComputedStyle(node.closest("tr")).backgroundColor);
    const resolved = rect => {
      const color = rgba(getComputedStyle(rect).fill);
      const alpha = color[3] / 255;
      return color.slice(0, 3).map((channel, i) => channel * alpha + surface[i] * (1 - alpha));
    };
    const luminance = rgb => {
      const [r, g, b] = rgb.map(channel => {
        const srgb = channel / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [track, value] = [...node.querySelectorAll("rect")].map(rect => luminance(resolved(rect)));
    return (Math.max(track, value) + 0.05) / (Math.min(track, value) + 0.05);
  });
}

test("explorer acceptance: badges, exact stats, equal region bars and EU click filter", async ({ page }) => {
  const errors = watch(page);
  await open(page, "explorer");
  const table = tile(page, "Sales");
  await expect(rows(table)).toHaveCount(12);
  const revenue = summary(table, "revenue");
  await expect(revenue).toContainText("DEC");
  await expect(revenue).toContainText("100.00 – 270.00");
  await expect(revenue).not.toContainText("% null");
  await expect(revenue.locator("svg").first()).toBeVisible();
  await expect(revenue.getByTitle(/Avg:/)).toHaveAttribute("title", /Avg: 188\.38/);
  await expect(revenue.getByTitle(/Avg:/)).toHaveAttribute("title", /Distinct: 12/);
  await expect(revenue.getByTitle(/Avg:/)).toHaveAttribute("title", /Nulls: 0 \(0%\)/);
  const region = summary(table, "region");
  await expect(region).toContainText("TEXT");
  await expect(region).toContainText("2 unique");
  const eu = region.getByRole("button", { name: "EU: 6 rows", exact: true });
  const us = region.getByRole("button", { name: "US: 6 rows", exact: true });
  await expect(eu).toBeVisible();
  await expect(us).toBeVisible();
  const heights = await Promise.all([eu, us].map(bar => bar.locator("rect").nth(1).evaluate(rect => rect.getBoundingClientRect().height)));
  expect(heights[0]).toBeGreaterThan(0);
  expect(heights[0]).toBe(heights[1]);
  expect(await header(table, "region").getAttribute("aria-sort")).toBeNull();
  await eu.click();
  await expect(pills(table)).toContainText("region equals EU");
  await expect(rows(table)).toHaveCount(6);
  await expect(summary(table, "region")).toContainText("1 unique");
  await expect(summary(table, "revenue")).toContainText("100.00 – 180.00");
  const download = page.waitForEvent("download");
  await table.getByRole("combobox", { name: /Download Sales/i }).selectOption("csv");
  await (await download).saveAs(path.join(dir, "summary-eu.csv"));
  const csv = fs.readFileSync(path.join(dir, "summary-eu.csv"), "utf8").trim().split(/\r?\n/);
  expect(csv[0]).toBe("order_date,region,channel,revenue");
  expect(csv.slice(1)).toHaveLength(6);
  for (const line of csv.slice(1)) expect(line).toMatch(/^[^,]+,EU,/);
  expect(await header(table, "region").getAttribute("aria-sort")).toBeNull();
  expect(errors).toEqual([]);
});

test("mode defaults, true alias, stats-only, disabled controls and print toggle", async ({ page }) => {
  const errors = watch(page);
  await open(page, "classic");
  const classic = tile(page, "Sales");
  await expect(rows(classic)).toHaveCount(12);
  await expect(toggle(classic)).toHaveAttribute("aria-pressed", "false");
  await expect(summary(classic, "revenue")).toHaveCount(0);
  await toggle(classic).click();
  await expect(toggle(classic)).toHaveAttribute("aria-pressed", "true");
  await expect(summary(classic, "revenue")).toContainText("100.00 – 270.00");
  await toggle(classic).click();
  await expect(summary(classic, "revenue")).toHaveCount(0);

  await open(page, "modes");
  const alias = tile(page, "Alias");
  await expect(toggle(alias)).toHaveAttribute("aria-pressed", "true");
  await expect(summary(alias, "region").locator("svg").first()).toBeVisible();
  const stats = tile(page, "Stats");
  await expect(summary(stats, "revenue")).toContainText("100.00 – 270.00");
  await expect(summary(stats, "revenue").locator("svg")).toHaveCount(0);
  const regionStats = summary(stats, "region");
  await expect(regionStats).toContainText("2 unique");
  await expect(regionStats).not.toContainText("Cannot read properties of null");
  await expect(regionStats.getByTitle(/Distinct:/)).toHaveAttribute("title", /Distinct: 2/);
  await expect(regionStats.getByTitle(/Distinct:/)).toHaveAttribute("title", /Nulls: 0 \(0%\)/);
  await expect(regionStats.locator("svg")).toHaveCount(0);
  const quiet = tile(page, "Quiet");
  await expect(toggle(quiet)).toHaveAttribute("aria-pressed", "false");
  await expect(quiet.getByRole("searchbox")).toHaveCount(0);
  await expect(quiet.getByRole("button", { name: "+ Filter", exact: true })).toHaveCount(0);
  await toggle(quiet).click();
  await expect(summary(quiet, "region")).toContainText("2 unique");
  await summary(quiet, "region").getByRole("button", { name: "EU: 6 rows", exact: true }).click();
  await expect(rows(quiet)).toHaveCount(6);
  await expect(pills(quiet)).toContainText("region equals EU");

  await open(page, "report");
  const report = tile(page, "Sales");
  await expect(summary(report, "region")).toContainText("2 unique");
  await page.emulateMedia({ media: "print" });
  await expect(toggle(report)).toBeHidden();
  expect(errors).toEqual([]);
});

test("large DECIMAL summaries and their bins are exact; TIME, INTERVAL, lists and structs show their values", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 1800, height: 1000 });
  await open(page, "exact");
  const table = tile(page, "Exact");
  await expect(rows(table)).toHaveCount(5);
  const cells = n => rows(table).nth(n).getByRole("cell");
  await expect(cells(0)).toHaveText(["1", "12,345,678,901,234,567.8900", "12:34:56.789", "01:00:00", "[1.50]", '{"amount":0.02}']);
  await expect(cells(1)).toHaveText(["2", "12,345,678,901,234,567.9000", "01:02:03", "1 year 2 months 3 days 04:05:06.789", "[2.25,3.00]", '{"amount":1.10}']);
  await expect(cells(3)).toHaveText(["4", "12,345,678,901,234,567.9200", "03:00:00", "03:00:00", "", ""]);
  for (const [column, code] of [["amount", "DEC"], ["h", "TIME"], ["duration", "TIME"], ["price", "LIST/STRUCT"], ["reading", "LIST/STRUCT"]]) await expect(summary(table, column).locator(".badge")).toHaveText(code);
  const amount = summary(table, "amount");
  await expect(amount).toContainText("12,345,678,901,234,567.8900 – 12,345,678,901,234,567.9300");
  await expect(summary(table, "h")).toContainText("01:02:03 – 12:34:56.789");
  await expect(summary(table, "duration")).toContainText("01:00:00 – 1 year 2 months 3 days 04:05:06.789");
  // Each value has its own bin; the third one filters to the third row, by its digits.
  for (const cents of ["8900", "9000", "9100", "9200", "9300"]) await expect(amount.getByRole("button", { name: `12,345,678,901,234,567.${cents} – 12,345,678,901,234,567.${cents}: 1 rows`, exact: true })).toBeVisible();
  await amount.getByRole("button", { name: "12,345,678,901,234,567.9100 – 12,345,678,901,234,567.9100: 1 rows", exact: true }).click();
  await expect(pills(table).getByText("amount between 12345678901234567.9100 – 12345678901234567.9100", { exact: true })).toBeVisible();
  await expect(rows(table)).toHaveCount(1);
  await expect(cells(0).first()).toHaveText("3");
  // The row viewer shows the same values, a list indented.
  await table.getByRole("button", { name: "Inspect row 1", exact: true }).click();
  const viewer = table.getByRole("dialog", { name: "Row viewer" });
  await expect(viewer.getByRole("definition")).toHaveText(["3", "12345678901234567.9100", "02:00:00", "02:00:00", "[]", '{\n  "amount": 2.00\n}'], { useInnerText: true });
  await page.keyboard.press("Escape");
  await pills(table).getByRole("button", { name: "Clear filters" }).click();
  await expect(rows(table)).toHaveCount(5);
  // A value typed into the filter form keeps the digits a double would round away.
  await table.getByRole("button", { name: "+ Filter" }).click();
  const form = table.getByRole("form", { name: "New filter" });
  await form.getByLabel("Column").selectOption("amount");
  await form.getByLabel("Operator").selectOption("=");
  await form.getByLabel("Value").fill("12345678901234567.92");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(rows(table)).toHaveCount(1);
  await expect(cells(0).first()).toHaveText("4");
  expect(errors).toEqual([]);
});

test("all eight type badges, nulls, tooltips, high-cardinality and boolean activation", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 1800, height: 1000 });
  await open(page, "types");
  const table = tile(page, "Types");
  await expect(rows(table)).toHaveCount(4);
  for (const [column, code] of [["tiny", "INT"], ["amount", "DEC"], ["floating", "NUM"], ["label", "TEXT"], ["day", "DATE"], ["moment", "TIME"], ["flag", "BOOL"], ["items", "LIST/STRUCT"]]) {
    await expect(summary(table, column)).toContainText(code);
  }
  const amount = summary(table, "amount");
  await expect(amount).toContainText("100.00 – 200.00");
  await expect(amount).toContainText("25% null");
  await expect(amount.getByTitle(/Avg:/)).toHaveAttribute("title", /Avg: 133\.33/);
  await expect(amount.getByTitle(/Avg:/)).toHaveAttribute("title", /Distinct: 2/);
  await expect(amount.getByTitle(/Avg:/)).toHaveAttribute("title", /Nulls: 1 \(25%\)/);
  const label = summary(table, "label");
  await expect(label).toContainText("2 unique");
  await expect(label).toContainText("25% null");
  await expect(label.getByTitle(/Distinct:/)).toHaveAttribute("title", /Distinct: 2/);
  await expect(label.getByTitle(/Distinct:/)).toHaveAttribute("title", /Nulls: 1 \(25%\)/);
  const flag = summary(table, "flag");
  await expect(flag).toContainText("66.67% true");
  await expect(flag).toContainText("25% null");
  await expect(flag.getByTitle(/Distinct:/)).toHaveAttribute("title", /True: 2 rows/);
  await expect(flag.getByTitle(/Distinct:/)).toHaveAttribute("title", /False: 1 rows/);
  await expectCaptionsContained(table, "label", ["EU", "US"]);
  await expectCaptionsContained(table, "flag", ["True", "False"]);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await expectCaptionsContained(table, "label", ["EU", "US"]);
  await expectCaptionsContained(table, "flag", ["True", "False"]);
  await page.evaluate(() => { document.documentElement.style.fontSize = "16px"; });
  await page.setViewportSize({ width: 1800, height: 1000 });
  const day = summary(table, "day");
  await day.getByRole("button", { name: "2025-01-01 – 2025-01-01: 2 rows", exact: true }).click();
  await expect(rows(table)).toHaveCount(2);
  await expect(pills(table)).toContainText("day between 2025-01-01 – 2025-01-01");
  await table.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(rows(table)).toHaveCount(4);
  const nested = summary(table, "items");
  // The last column lies beyond the lazy loader's reach, and a redraw no longer narrows the header to bring it in.
  await nested.scrollIntoViewIfNeeded();
  await expect(nested).toContainText("50% non-null");
  await expect(nested).toContainText("50% null");
  await expect(nested.getByRole("img", { name: "Non-null: 2 rows", exact: true })).toBeVisible();
  await expect(nested.getByRole("img", { name: "Null: 2 rows", exact: true })).toBeVisible();
  await expect(nested.getByRole("button")).toHaveCount(0);
  await flag.getByRole("button", { name: "True: 2 rows", exact: true }).click();
  await expect(rows(table)).toHaveCount(2);
  await expect(pills(table)).toContainText("flag is true");
  const falseBar = summary(table, "flag").getByRole("button", { name: "False: 0 rows", exact: true });
  await falseBar.focus();
  await page.keyboard.press("Space");
  await expect(rows(table)).toHaveCount(1);
  await expect(pills(table)).toContainText("flag is false");
  await expect(pills(table)).not.toContainText("flag is true");

  const unsignedTable = tile(page, "Unsigned");
  const unsigned = summary(unsignedTable, "quantity");
  await expect(unsigned).toContainText("INT");
  await expect(unsigned).toContainText("0 – 2");
  await expect(unsigned).not.toContainText("3 unique");
  await unsigned.getByRole("button", { name: "0 – 0: 1 rows", exact: true }).click();
  await expect(rows(unsignedTable)).toHaveCount(1);
  await expect(pills(unsignedTable)).toContainText("quantity between 0 – 0");

  const high = summary(tile(page, "Highcard"), "label");
  await expect(high).toContainText("20 unique");
  await expect(high.getByRole("img", { name: /Top value K00: 5% of non-null rows/ })).toBeVisible();
  await expect(high.getByRole("button")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a timestamp bin filters its exact instant and writes a legible between pill", async ({ page }) => {
  const errors = watch(page);
  await open(page, "instants");
  const table = tile(page, "Instants");
  await expect(rows(table)).toHaveCount(3);
  const moment = summary(table, "moment");
  await expect(moment).toContainText("TIME");
  await moment.getByRole("button", { name: "2025-01-05 09:00:00 – 2025-01-05 09:00:00: 1 rows", exact: true }).click();
  await expect(rows(table)).toHaveCount(1);
  await expect(pills(table)).toContainText("moment between 2025-01-05 09:00:00 – 2025-01-05 09:00:00");
  await expect(table).toContainText("1 rows (filtered)");
  expect(errors).toEqual([]);
});

test("a fractional timestamp bin preserves its filter bounds, selected row and CSV", async ({ page }) => {
  const errors = watch(page);
  await open(page, "fractional-instants");
  const table = tile(page, "Fractional instants");
  await expect(rows(table)).toHaveCount(2);
  const moment = summary(table, "moment");
  const bin = moment.getByRole("button", { name: "2025-01-05 09:00:00.5 – 2025-01-05 09:00:00.5: 1 rows", exact: true });
  await expect(bin).toBeVisible({ timeout: 5000 });
  await bin.click();
  await expect(rows(table)).toHaveCount(1, { timeout: 5000 });
  await expect(pills(table)).toContainText("moment between 2025-01-05 09:00:00.5 – 2025-01-05 09:00:00.5", { timeout: 5000 });
  await expect(table).toContainText("1 rows (filtered)", { timeout: 5000 });
  const download = page.waitForEvent("download");
  await table.getByRole("combobox", { name: /Download Fractional instants/i }).selectOption("csv");
  await (await download).saveAs(path.join(dir, "summary-fractional-instant.csv"));
  const csv = fs.readFileSync(path.join(dir, "summary-fractional-instant.csv"), "utf8").trim().split(/\r?\n/);
  expect(csv).toEqual(["moment", "2025-01-05 09:00:00.5"]);
  // Three instants one microsecond apart: each bin names its own instant in title and accessible name, and selects that row.
  const micro = tile(page, "Microseconds");
  await expect(rows(micro)).toHaveCount(3);
  for (const [id, instant] of [[501, "2024-11-03 05:15:00.5"], [502, "2024-11-03 05:15:00.500001"], [503, "2024-11-03 05:15:00.500002"]]) {
    const own = summary(micro, "moment").getByRole("button", { name: `${instant} – ${instant}: 1 rows`, exact: true });
    await expect(own).toHaveCount(1);
    await expect(own).toHaveAttribute("title", `${instant} – ${instant}: 1 rows`);
    await own.click();
    await expect(rows(micro).locator("td:first-of-type")).toHaveText([String(id)]);
    await micro.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(rows(micro)).toHaveCount(3);
  }
  expect(errors).toEqual([]);
});

// Clicks each occupied bin of `column` in turn: the bin announces one row, and the table then shows exactly that fixture row.
async function expectBinsSelectTheirRows(table, column) {
  const bins = summary(table, column).getByRole("button");
  for (const [i, id] of [1, 2, 3].entries()) {
    await expect(bins).toHaveCount(3);
    await expect(bins.nth(i)).toHaveAccessibleName(/: 1 rows$/);
    await bins.nth(i).click();
    await expect(table).toContainText("1 rows (filtered)");
    await expect(rows(table).locator("td:first-of-type")).toHaveText([String(id)]);
    await table.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(rows(table)).toHaveCount(3);
  }
}

for (const timezoneId of ["UTC", "America/New_York", "Asia/Kolkata"]) {
  test(`every timestamp type's bins select the rows they announce in ${timezoneId}`, async ({ browser }) => {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    const errors = watch(page);
    await open(page, "stamps");
    const events = tile(page, "Events");
    await expect(rows(events)).toHaveCount(3);
    await expectBinsSelectTheirRows(events, "moment");
    const types = tile(page, "Stamp types");
    await expect(rows(types)).toHaveCount(3);
    for (const column of ["s", "ms", "ns", "tz"]) {
      await expect(summary(types, column)).toContainText("TIME");
      await expectBinsSelectTheirRows(types, column);
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("only a date-only timestamp pill is offered to the dashboard, keeps its rows and survives its link", async ({ page, context }) => {
  const errors = watch(page);
  await open(page, "stamps");
  const events = tile(page, "Events");
  const ids = rows(events).locator("td:first-of-type");
  const promote = events.getByRole("button", { name: /^Apply to dashboard/ });
  await expect(ids).toHaveText(["1", "2", "3"]);
  const initialHash = new URL(page.url()).hash;
  // The 15:00 bin names an instant: the dashboard's date filter means whole days, so the pill is not offered to it.
  await summary(events, "moment").getByRole("button").nth(1).click();
  await expect(ids).toHaveText(["2"]);
  await expect(pills(events)).toContainText("moment between ");
  await expect(promote).toHaveCount(0);
  await expect(pills(events)).toContainText("moment between 2025-01-05 15:00:00 – 2025-01-05 15:00:00");
  expect(new URL(page.url()).hash).toBe(initialHash);
  await events.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(ids).toHaveText(["1", "2", "3"]);
  // The form's plain days mean whole days on both sides: 5 January holds rows 1 and 2.
  await events.getByRole("button", { name: "+ Filter", exact: true }).click();
  await events.getByRole("combobox", { name: "Column", exact: true }).selectOption("moment");
  await events.getByLabel(/^Operator/).selectOption({ label: "between" });
  for (const field of await events.locator("input[type=date]").all()) await field.fill("2025-01-05");
  await events.getByRole("button", { name: "Add", exact: true }).click();
  await expect(pills(events)).toContainText("moment between 2025-01-05 – 2025-01-05");
  await expect(ids).toHaveText(["1", "2"]);
  await promote.click();
  await expect(pills(events)).toBeHidden();
  await expect(ids).toHaveText(["1", "2"]);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain("date=2025-01-05..2025-01-05");
  const fresh = await context.newPage();
  await fresh.goto(page.url());
  await expect(rows(tile(fresh, "Events")).locator("td:first-of-type")).toHaveText(["1", "2"]);
  expect(decodeURIComponent(new URL(fresh.url()).hash)).toContain("date=2025-01-05..2025-01-05");
  expect(errors).toEqual([]);
});

test("horizontal IntersectionObserver loads only nearby columns, including after paging", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 900, height: 800 });
  await open(page, "wide");
  const table = tile(page, "Wide");
  await expect(rows(table)).toHaveCount(1);
  await expect(summary(table, "c01")).toContainText("0 – 2");
  await expect(summary(table, "c20").getByTitle(/Avg:/)).toHaveCount(0);
  await table.getByRole("table").evaluate(node => { node.parentElement.scrollLeft = node.parentElement.scrollWidth; });
  await expect(summary(table, "c20")).toContainText("0 – 2", { timeout: 10000 });
  await table.getByRole("table").evaluate(node => { node.parentElement.scrollLeft = 0; });
  await table.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(rows(table).first()).toHaveText(/1/);
  await expect(summary(table, "c01")).toContainText("0 – 2");
  await expect(summary(table, "c20").getByTitle(/Avg:/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("sampling is deterministic above 100,000 rows and absent at the boundary", async ({ page }) => {
  const errors = watch(page);
  await open(page, "sampling");
  const sampled = summary(tile(page, "Sampling"), "id");
  const boundary = summary(tile(page, "Boundary"), "id");
  const sampledTip = sampled.getByTitle(/Sampled/);
  await expect(sampledTip).toHaveAttribute("title", /Sampled \(50,000 rows\)/);
  await expect(sampledTip).toHaveAttribute("title", /Distinct: 50,000/);
  await expect(boundary.getByTitle(/Avg:/)).toHaveAttribute("title", /Nulls: 0 \(0%\)/);
  await expect(boundary.getByTitle(/Avg:/)).not.toHaveAttribute("title", /Sampled/);
  const before = await sampledTip.getAttribute("title");
  const range = await sampled.textContent();
  await page.reload();
  const reloaded = summary(tile(page, "Sampling"), "id").getByTitle(/Sampled/);
  await expect(reloaded).toHaveAttribute("title", before);
  await expect(summary(tile(page, "Sampling"), "id")).toHaveText(range);
  expect(errors).toEqual([]);
});

test("numeric keyboard bins, global filter updates and page Reset preserve the shared pipeline", async ({ page }) => {
  const errors = watch(page);
  await open(page, "explorer");
  const table = tile(page, "Sales");
  const bin = summary(table, "revenue").getByRole("button", { name: "230.50 – 240.00: 2 rows", exact: true });
  await expect(bin).toBeVisible();
  await header(table, "revenue").getByRole("button", { name: "revenue", exact: true }).focus();
  for (let i = 0; i < 12 && !(await bin.evaluate(node => node === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(bin).toBeFocused({ timeout: 5000 });
  const title = titleButton(table, "revenue");
  expect(await focusPlace(page)).toBe("visible in the table");
  const before = await scrolls(table);
  await page.keyboard.press("Space");
  await expect(rows(table)).toHaveCount(2);
  // Focus moves to the column's title in the same paint; that title was visible already, so nothing scrolls.
  await expect(title).toBeFocused({ timeout: 5000 });
  expect(await scrolls(table)).toEqual(before);
  await expect(pills(table)).toContainText("revenue between 230.50 – 240.00");
  await expect(pills(table).getByRole("button", { name: /Remove revenue between/ })).toHaveCount(1);
  expect(await header(table, "revenue").getAttribute("aria-sort")).toBeNull();
  // Re-scaled filtered bins come only from the filtered rows: no remembered range or zero count contradicts them.
  const currentBins = summary(table, "revenue").getByRole("button");
  await expect(currentBins).toHaveCount(2);
  expect(await currentBins.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")))).toEqual([
    "230.50 – 230.50: 1 rows",
    "240.00 – 240.00: 1 rows",
  ]);
  const firstBin = summary(table, "revenue").getByRole("button", { name: "230.50 – 230.50: 1 rows", exact: true });
  await expect(title).toBeFocused();
  await page.keyboard.press("Tab"); // the column's menu button (#418), then the bars
  await expect(page.getByRole("button", { name: /^Options for / }).and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(firstBin).toBeFocused();
  const secondBin = summary(table, "revenue").getByRole("button", { name: "240.00 – 240.00: 1 rows", exact: true });
  await page.keyboard.press("Tab");
  await expect(secondBin).toBeFocused({ timeout: 5000 });
  await page.keyboard.press("Space");
  await expect(rows(table)).toHaveCount(1);
  await expect(pills(table)).toContainText("revenue between 240.00 – 240.00");
  await expect(pills(table)).not.toContainText("revenue between 230.50 – 240.00");
  await expect(pills(table).getByRole("button", { name: /Remove revenue between/ })).toHaveCount(1);
  await expect(summary(table, "revenue").getByRole("button")).toHaveCount(1);
  const remainingBin = summary(table, "revenue").getByRole("button", { name: "240.00 – 240.00: 1 rows", exact: true });
  await expect(remainingBin).toBeVisible();
  await expect(title).toBeFocused();
  expect(await header(table, "revenue").getAttribute("aria-sort")).toBeNull();
  await page.keyboard.press("Tab"); // the column's menu button (#418), then the bars
  await expect(page.getByRole("button", { name: /^Options for / }).and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(remainingBin).toBeFocused();
  // Sorting by the title button keeps focus on it, as before.
  await title.focus();
  await page.keyboard.press("Enter");
  await expect(header(table, "revenue")).toHaveAttribute("aria-sort", "ascending");
  await expect(title).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(header(table, "revenue")).not.toHaveAttribute("aria-sort");
  await table.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(rows(table)).toHaveCount(12);

  await setFilter(page, "region", "EU");
  await expect(rows(table)).toHaveCount(6);
  await expect(summary(table, "revenue")).toContainText("100.00 – 180.00");
  await expect(summary(table, "region")).toContainText("1 unique");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(rows(table)).toHaveCount(12);
  await expect(summary(table, "revenue")).toContainText("100.00 – 270.00");
  await expect(summary(table, "region")).toContainText("2 unique");

  await summary(table, "region").getByRole("button", { name: "EU: 6 rows", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows(table)).toHaveCount(6);
  await expect(pills(table)).toContainText("region equals EU");
  await summary(table, "region").getByRole("button", { name: "US: 0 rows", exact: true }).click();
  await expect(rows(table)).toHaveCount(6);
  await expect(pills(table)).toContainText("region equals US");
  await expect(pills(table)).not.toContainText("region equals EU");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(rows(table)).toHaveCount(12);
  await expect(pills(table)).toBeHidden();
  await expect(summary(table, "region")).toContainText("2 unique");
  expect(errors).toEqual([]);
});

// Histogram, Top-K and boolean bars by Enter, Space and pointer: each viewport rotates the pairing, so all nine are covered.
const FOCUS_BARS = [{ column: "units", bar: "93 – 94: 2 rows", kept: 2 }, { column: "label", bar: "b: 3 rows", kept: 3 }, { column: "flag", bar: "True: 4 rows", kept: 4 }];
for (const [i, { name, viewport, rootText }] of [{ name: "1440x900", viewport: { width: 1440, height: 900 } }, { name: "390x844", viewport: { width: 390, height: 844 } }, { name: "320x844 with 200% root text", viewport: { width: 320, height: 844 }, rootText: "32px" }].entries()) {
  test(`activating a summary bar moves focus to its visible column title at ${name}`, async ({ page }) => {
    const errors = watch(page);
    await page.setViewportSize(viewport);
    await open(page, "focus");
    if (rootText) await page.evaluate(size => { document.documentElement.style.fontSize = size; }, rootText);
    const table = tile(page, "Work");
    await expect(rows(table)).toHaveCount(8);
    for (const [j, bar] of FOCUS_BARS.entries()) await expectFocusFollowsActivation(page, table, { ...bar, how: ["Enter", "Space", "pointer"][(i + j) % 3] });
    expect(errors).toEqual([]);
  });
}

test("focus is on the visible column title while the rebuilt column's bars are not loaded yet", async ({ page }) => {
  const errors = watch(page);
  await holdable(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "focus");
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const table = tile(page, "Work");
  await expect(rows(table)).toHaveCount(8);
  const bin = summary(table, "moment").getByRole("button").first();
  await bin.scrollIntoViewIfNeeded();
  await bin.focus();
  await page.evaluate(() => { window.holdSummaries = true; });
  await page.keyboard.press("Space");
  await expect(rows(table)).toHaveCount(2);
  expect(await focusPlace(page)).toBe("visible in the table");
  const title = titleButton(table, "moment");
  await expect(title).toBeFocused({ timeout: 5000 });
  await expect(summary(table, "moment").getByRole("button")).toHaveCount(0);
  await expect(title).toBeInViewport({ timeout: 5000 });
  await page.evaluate(() => window.releaseSummaries());
  const first = summary(table, "moment").getByRole("button").first();
  await expect(first).toBeVisible();
  expect(await focusPlace(page)).toBe("visible in the table");
  await expect(title).toBeFocused({ timeout: 5000 });
  await page.keyboard.press("Tab"); // the column's menu button (#418), then the bars
  await expect(page.getByRole("button", { name: /^Options for / }).and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused({ timeout: 5000 });
  expect(await focusPlace(page)).toBe("visible in the table");
  expect(errors).toEqual([]);
});

// Issue #454. The first summaries widen their columns. Nothing in the table has the focus: the reader only scrolled.
// The column that stays is the first one that starts in the table's scroll area, or the one that fills it: the columns
// after it in view widen too.
for (const { name, viewport, rootText, file, title, count, column, pin } of [
  { name: "320x844 with 200% root text", viewport: { width: 320, height: 844 }, rootText: "32px", file: "focus", title: "Work", count: 8, column: "units" },
  { name: "1024x768", viewport: { width: 1024, height: 768 }, file: "wide", title: "Wide", count: 1, column: "c12" },
  { name: "1024x768 past a pinned column", viewport: { width: 1024, height: 768 }, file: "wide", title: "Wide", count: 1, column: "c12", pin: true },
  { name: "1024x768, at the table's start", viewport: { width: 1024, height: 768 }, file: "wide", title: "Wide", count: 1, column: "id" },
  // Pinned columns that take more than two thirds of the scroll area scroll with the others: they are columns in view.
  { name: "320x844 with 200% root text, on a pinned column that scrolls", viewport: { width: 320, height: 844 }, rootText: "32px", file: "focus-frozen", title: "Work", count: 8, column: "units" },
]) {
  test(`a column scrolled into view stays there while the summaries before it load at ${name}`, async ({ page }) => {
    const errors = watch(page);
    await holdable(page);
    await page.addInitScript(() => { window.holdSummaries = true; });
    await page.setViewportSize(viewport);
    await open(page, file);
    if (rootText) await page.evaluate(size => { document.documentElement.style.fontSize = size; }, rootText);
    const table = tile(page, title);
    await expect(rows(table)).toHaveCount(count);
    if (pin) {
      await table.getByRole("button", { name: "Options for id", exact: true }).click();
      await page.getByRole("menuitem", { name: "Pin left", exact: true }).click();
      await page.keyboard.press("Escape");
      await page.evaluate(() => document.activeElement.blur());
    }
    const head = header(table, column);
    await head.scrollIntoViewIfNeeded();
    await expect(head).toBeInViewport({ timeout: 5000 });
    const view = table.getByRole("table").locator("xpath=..");
    // Scrolled past the columns before it, except at the start; no summary is drawn yet.
    expect(await view.evaluate(node => node.scrollLeft > 0)).toBe(column !== "id");
    await expect(table.getByRole("columnheader").getByTitle(/Avg:/)).toHaveCount(0);
    // Where the columns that scroll begin: after the pinned column, which widens too, or at the scroll area's left edge.
    const start = async () => {
      const box = await (pin ? header(table, "id") : view).boundingBox();
      return box.x + (pin ? box.width : 0);
    };
    // At doubled text the column scrolled to is wider than the scroll area and fills it.
    const first = rootText ? column : await table.getByRole("table").evaluate((node, [from, skip]) => [...node.querySelectorAll("thead th[scope=col]")].slice(skip).find(th => th.getBoundingClientRect().left >= from).dataset.column, [await start(), pin ? 1 : 0]);
    if (column !== "id") expect(first).not.toBe("id");
    const left = async () => (await header(table, first).boundingBox()).x - await start();
    const before = await left();
    const width = async () => (await header(table, "id").boundingBox()).width; // the first column, before the view
    const narrow = await width();
    await page.evaluate(() => window.releaseSummaries());
    // Its own summary loads without another scroll, and so do those of the columns before it, which widen.
    await expect(summary(table, column).getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
    await summariesLoaded(table);
    if (column !== "id") expect(await width()).toBeGreaterThan(narrow);
    expect(Math.abs(await left() - before), `pixels ${first}, the first column in view, moved sideways`).toBeLessThanOrEqual(1);
    expect(await focusPlace(page)).toBe("BODY");
    expect(errors).toEqual([]);
  });
}

// The state of the CI failure (#454): the summaries before the column arrive after the scroll and before the lazy loader
// has looked at the column, so its own summary is not asked for yet.
test("a column scrolled into view stays there and loads when the summaries before it arrive first", async ({ page }) => {
  const errors = watch(page);
  await holdable(page);
  await holdableReplies(page);
  await page.addInitScript(() => {
    window.holdSummaries = true;
    document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "32px"; }); // before the table is drawn
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "focus");
  const table = tile(page, "Work");
  await expect(rows(table)).toHaveCount(8);
  await page.evaluate(() => {
    window.holdReplies = true;
    window.releaseSummaries();
  });
  // Only `id` and `moment` are near the scroll area: two queries each, all four answered and held.
  await expect.poll(() => page.evaluate(() => window.heldReplies()), { timeout: 10000 }).toBe(4);
  await expect(table.getByRole("columnheader").getByTitle(/Avg:/)).toHaveCount(0);
  const head = header(table, "units");
  const before = await head.evaluate(node => {
    node.scrollIntoView({ inline: "start", block: "nearest" });
    const { left } = node.getBoundingClientRect();
    window.releaseReplies(); // in the task of the scroll
    return left;
  });
  await expect(summary(table, "units").getByRole("button", { name: "93 – 94: 2 rows", exact: true })).toBeVisible({ timeout: 10000 });
  await expect(summary(table, "id").getByTitle(/Avg:/)).toHaveCount(1);
  expect(Math.abs((await head.boundingBox()).x - before), "pixels units moved sideways").toBeLessThanOrEqual(1);
  expect(await focusPlace(page)).toBe("BODY");
  expect(errors).toEqual([]);
});

test("a table with a pinned column stays at its start while its first summaries load at 390 px", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "wide-frozen");
  const table = tile(page, "Wide");
  await expect(rows(table)).toHaveCount(1);
  await expect(summary(table, "id").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
  await summariesLoaded(table);
  expect((await scrolls(table))[0]).toBe(0);
  expect(errors).toEqual([]);
});

// The pinned column widens with its summary: at 390 px it then takes more than two thirds of the scroll area and scrolls
// with the others; at 600 px it is pinned again.
test("the first column in view stays while the pinned column before it starts to scroll, and when it is pinned again", async ({ page }) => {
  const errors = watch(page);
  await holdable(page);
  await page.addInitScript(() => { window.holdSummaries = true; });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "wide-frozen");
  const table = tile(page, "Wide");
  await expect(rows(table)).toHaveCount(1);
  const view = table.getByRole("table").locator("xpath=..");
  const x = async column => (await header(table, column).boundingBox()).x;
  const right = async column => { const box = await header(table, column).boundingBox(); return box.x + box.width; };
  const width = async column => (await header(table, column).boundingBox()).width;
  const edge = async () => (await view.boundingBox()).x;
  // c12 at the pinned column's edge, c11 under it. The columns around c12 load first, so c11 has widened to before the
  // scroll area when the pinned column's own summary lets go of it: c12 is the first column in view before and after.
  await view.evaluate((node, by) => { node.scrollLeft += by; }, await x("c12") - await right("id"));
  expect(Math.abs(await x("id") - await edge()), "id is pinned").toBeLessThanOrEqual(1);
  const before = await x("c12");
  await page.evaluate(() => window.releaseSummaries(1));
  await expect(summary(table, "c11").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
  await expect(summary(table, "c12").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
  await expect(summary(table, "id").getByTitle(/Avg:/)).toHaveCount(0);
  await page.evaluate(() => window.releaseSummaries());
  await expect(summary(table, "id").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
  await summariesLoaded(table);
  expect(await right("id"), "id scrolls with the others").toBeLessThan(await edge());
  expect(Math.abs(await x("c12") - before), "pixels c12 moved sideways").toBeLessThanOrEqual(1);

  await page.evaluate(() => { window.holdSummaries = true; });
  await page.setViewportSize({ width: 600, height: 844 });
  // c18 at the pinned column's edge: the columns before it are under the pinned one, near enough to load.
  await view.evaluate((node, by) => { node.scrollLeft += by; }, await x("c18") - await edge() - await width("id"));
  await expect.poll(async () => Math.abs(await x("id") - await edge()), { timeout: 5000 }).toBeLessThanOrEqual(1); // pinned again
  await expect(summary(table, "c17").getByTitle(/Avg:/)).toHaveCount(0);
  const [narrow, gap] = [await width("c17"), await x("c18") - await right("id")];
  await page.evaluate(() => window.releaseSummaries());
  await expect(summary(table, "c17").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
  await summariesLoaded(table);
  expect(await width("c17")).toBeGreaterThan(narrow);
  expect(Math.abs(await x("id") - await edge()), "id is pinned").toBeLessThanOrEqual(1);
  expect(Math.abs(await x("c18") - await right("id") - gap), "pixels c18 moved from the pinned column").toBeLessThanOrEqual(1);
  expect(await focusPlace(page)).toBe("BODY");
  expect(errors).toEqual([]);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  test(`a table scrolled to its right end stays there while its summaries load at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    const errors = watch(page);
    await holdable(page);
    await page.addInitScript(() => { window.holdSummaries = true; });
    await page.setViewportSize(viewport);
    await open(page, "wide");
    const table = tile(page, "Wide");
    await expect(rows(table)).toHaveCount(1);
    const view = table.getByRole("table").locator("xpath=..");
    const toEnd = () => view.evaluate(node => node.scrollWidth - node.clientWidth - node.scrollLeft);
    await view.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    expect(await toEnd()).toBeLessThanOrEqual(1);
    await expect(header(table, "c20")).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.releaseSummaries());
    await expect(summary(table, "c20").getByTitle(/Avg:/)).toHaveCount(1, { timeout: 10000 });
    await summariesLoaded(table);
    expect(await toEnd(), "pixels from the right end").toBeLessThanOrEqual(1);
    await expect(header(table, "c20")).toBeInViewport({ ratio: 1 });
    expect(await focusPlace(page)).toBe("BODY");
    expect(errors).toEqual([]);
  });
}

// Issue #417, decision A: a redraw empties the header's summaries; the columns keep their place while those load again.
test("sorting by keyboard at 390 px keeps every focused title visible, also against the reader's own scrolling", async ({ page }) => {
  const errors = watch(page);
  await holdable(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "desk");
  const table = tile(page, "Shipments");
  await expect(rows(table)).toHaveCount(9);
  for (const column of ["item", "scanned", "units", "sent", "tier", "paid", "packed"]) {
    const title = titleButton(table, column);
    await title.focus();
    await summariesLoaded(table);
    expect(await focusPlace(page), `${column} before`).toBe("visible in the table");
    const before = await headerBoxes(table);
    await page.evaluate(() => { window.holdSummaries = true; });
    await page.keyboard.press("Enter");
    await expect(header(table, column)).toHaveAttribute("aria-sort", "ascending");
    // The new header is drawn, its summaries are not.
    await expect(deskSummary(table, column).getByRole("button")).toHaveCount(0);
    const drawn = await headerBoxes(table);
    expect.soft(headerShift(before, drawn), `${column}: pixels a header moved or changed when the sorted header was drawn`).toBe(0);
    await page.evaluate(() => window.releaseSummaries());
    await summariesLoaded(table);
    await expect(title).toBeFocused();
    expect.soft(await focusPlace(page), `${column} after`).toBe("visible in the table");
    expect.soft(headerShift(drawn, await headerBoxes(table)), `${column}: pixels a header moved or changed while its summaries loaded`).toBe(0);
  }
  // The reader scrolls back to the start while the summaries of a sort are on their way: the table stays there.
  const view = table.getByRole("table").locator("xpath=..");
  await titleButton(table, "packed").focus();
  await summariesLoaded(table);
  expect(await view.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await page.evaluate(() => { window.holdSummaries = true; });
  await page.keyboard.press("Enter");
  await expect(header(table, "packed")).toHaveAttribute("aria-sort", "descending");
  await view.hover();
  await page.mouse.wheel(-5000, 0);
  await expect.poll(() => view.evaluate(node => node.scrollLeft)).toBe(0);
  await page.evaluate(() => window.releaseSummaries());
  await summariesLoaded(table);
  expect(await view.evaluate(node => node.scrollLeft)).toBe(0);
  expect(errors).toEqual([]);
});

// The first redraw after a size change is as stable as any other: the header was measured at the new size already.
for (const [from, to] of [[[1440, 900], [390, 844]], [[390, 844], [1440, 900]], [[1440, 900], [700, 844]]]) {
  test(`the first keyboard sort after resizing from ${from[0]} to ${to[0]} px keeps the focused title visible`, async ({ page }) => {
    const errors = watch(page);
    const table = tile(page, "Shipments");
    for (const column of ["packed", "units", "tier"]) {
      await page.setViewportSize({ width: from[0], height: from[1] });
      await open(page, "desk");
      await expect(rows(table)).toHaveCount(9);
      await summariesLoaded(table);
      await page.setViewportSize({ width: to[0], height: to[1] });
      const title = titleButton(table, column);
      await title.focus();
      await summariesLoaded(table);
      expect(await focusPlace(page), `${column} before`).toBe("visible in the table");
      const before = await headerBoxes(table);
      await page.keyboard.press("Enter");
      await expect(header(table, column)).toHaveAttribute("aria-sort", "ascending");
      await summariesLoaded(table);
      await expect(title).toBeFocused();
      expect.soft(await focusPlace(page), `${column} after`).toBe("visible in the table");
      expect.soft(headerShift(before, await headerBoxes(table)), `${column}: pixels a header moved or changed through the sort`).toBe(0);
    }
    expect(errors).toEqual([]);
  });
}

test("activating a bar under a visible title scrolls nothing at 1440 px, and keeps the title in the window at 320 px with doubled text", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "desk");
  let table = tile(page, "Shipments");
  await expect(rows(table)).toHaveCount(9);
  await summariesLoaded(table);
  await deskSummary(table, "units").getByRole("button", { name: "51 – 52: 2 Zeilen", exact: true }).focus();
  await titleButton(table, "units").evaluate(node => new Promise(done => requestAnimationFrame(() => done(node))));
  expect(await titleButton(table, "units").evaluate(node => {
    const [box, frame] = [node.getBoundingClientRect(), node.closest("table").parentElement.getBoundingClientRect()];
    return box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom;
  })).toBe(true);
  const before = await scrolls(table);
  await page.keyboard.press("Space");
  await expect(rows(table)).toHaveCount(2);
  await summariesLoaded(table);
  await expect(titleButton(table, "units")).toBeFocused();
  expect(await focusPlace(page)).toBe("visible in the table");
  expect.soft(await scrolls(table)).toEqual(before);

  await page.setViewportSize({ width: 320, height: 844 });
  table = tile(page, "Shipments");
  // The text is doubled before the table is drawn, or after it has finished at the normal size.
  for (const doubled of ["at first", "after loading"]) {
    const double = () => page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await open(page, "desk-pair");
    if (doubled === "at first") await double();
    await expect(rows(table)).toHaveCount(9);
    await summariesLoaded(table);
    if (doubled === "after loading") {
      await double();
      await summariesLoaded(table);
    }
    const bin = deskSummary(table, "packed").getByRole("button").first();
    await bin.focus();
    // The bar sits at the window's bottom edge: a header that grows after the redraw would push its title below it.
    await bin.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().bottom - window.innerHeight + 4));
    expect(await wholeInWindow(bin)).toBe("whole in the window");
    await page.keyboard.press("Space");
    await expect(rows(table)).toHaveCount(8);
    await summariesLoaded(table);
    await expect(titleButton(table, "packed")).toBeFocused();
    expect(await focusPlace(page), `text doubled ${doubled}`).toBe("visible in the table");
    expect(await wholeInWindow(titleButton(table, "packed")), `text doubled ${doubled}`).toBe("whole in the window");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  expect(errors).toEqual([]);
});

// A slow machine handles a scroll event a frame or more after the scroll, when the table may have grown already: what
// grew is told apart from what the reader scrolled. Each step below does both in one task, so no frame comes between.
test("a scroll event that arrives after the table has grown does not give the focused control up", async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 320, height: 844 });
  const table = tile(page, "Shipments");
  const bin = deskSummary(table, "packed").getByRole("button").first();
  const loaded = async () => {
    await open(page, "desk-pair");
    await expect(rows(table)).toHaveCount(9);
    await summariesLoaded(table);
  };
  // The table's own scroll to the bar that takes the focus, and all text doubled before that scroll's event.
  await loaded();
  await bin.evaluate(node => {
    node.focus();
    document.documentElement.style.fontSize = "32px";
  });
  await summariesLoaded(table);
  await expect(bin).toBeFocused();
  expect.soft(await focusPlace(page), "the table's own scroll").toBe("visible in the table");
  expect.soft(await wholeInWindow(bin), "the table's own scroll").toBe("whole in the window");

  // The reader's scroll that leaves the bar at the window's bottom edge, and its filter pill above the table before that scroll's event.
  await loaded();
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await summariesLoaded(table);
  await bin.focus();
  await bin.evaluate(node => {
    window.scrollBy(0, node.getBoundingClientRect().bottom - window.innerHeight + 4);
    node.click();
  });
  await expect(rows(table)).toHaveCount(8);
  await summariesLoaded(table);
  await expect(titleButton(table, "packed")).toBeFocused();
  expect.soft(await focusPlace(page), "the reader's scroll").toBe("visible in the table");
  expect.soft(await wholeInWindow(titleButton(table, "packed")), "the reader's scroll").toBe("whole in the window");

  expect(errors).toEqual([]);
});

test("a kept summary size ends with the window width, the text size or the Summaries toggle that it was measured under", async ({ page }) => {
  const errors = watch(page);
  const table = tile(page, "Shipments");
  const switchSummaries = () => table.getByRole("button", { name: "Spaltenübersichten", exact: true }).click();
  const sizes = async () => (await headerBoxes(table)).map(([, width, height]) => [width, height]);
  const sortTier = async () => {
    await expect(rows(table)).toHaveCount(9);
    await summariesLoaded(table);
    await titleButton(table, "tier").click();
    await expect(header(table, "tier")).toHaveAttribute("aria-sort", "ascending");
    await summariesLoaded(table);
  };
  // Switched off and on, the summaries have no predecessor to take a size from: the sorted table's natural sizes.
  const natural = async () => {
    await sortTier();
    await switchSummaries();
    await expect(deskSummary(table, "tier")).toHaveCount(0);
    await switchSummaries();
    await summariesLoaded(table);
    return sizes();
  };
  // Two columns share the wide table; on the phone they are as narrow as their summaries again.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "desk-pair");
  const phone = await natural();
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "desk-pair");
  await sortTier();
  expect((await sizes())[0][0]).toBeGreaterThan(phone[0][0] + 100);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(sizes).toEqual(phone);
  // The sort after the resize draws the sizes a fresh phone page has.
  await titleButton(table, "tier").click();
  await expect(header(table, "tier")).toHaveAttribute("aria-sort", "descending");
  await summariesLoaded(table);
  expect(await sizes()).toEqual(phone);

  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, "desk-pair");
  const small = await natural();
  await open(page, "desk-pair");
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await sortTier();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect((await sizes())[1][0]).toBeGreaterThan(small[1][0] + 100);
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  // The summaries and each column's own floor of 6.25rem let go at once, and the next sort keeps those sizes.
  await expect.poll(sizes).toEqual(small);
  await titleButton(table, "tier").click();
  await expect(header(table, "tier")).toHaveAttribute("aria-sort", "descending");
  await summariesLoaded(table);
  expect(await sizes()).toEqual(small);

  // A column far outside the scroll area is not asked for again: it keeps its drawn size through a sort, until the toggle.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "desk");
  await expect(rows(table)).toHaveCount(9);
  await summariesLoaded(table);
  const drawn = (await sizes())[0][0];
  await titleButton(table, "packed").focus();
  await summariesLoaded(table);
  await page.keyboard.press("Enter");
  await expect(header(table, "packed")).toHaveAttribute("aria-sort", "ascending");
  await summariesLoaded(table);
  expect((await sizes())[0][0]).toBe(drawn);
  await switchSummaries();
  await expect(deskSummary(table, "packed")).toHaveCount(0);
  await switchSummaries();
  await summariesLoaded(table);
  // An unloaded summary is as wide as its column's floor of 6.25rem.
  expect((await sizes())[0][0]).toBe(100);
  expect(errors).toEqual([]);
});

test("summary value and track keep 3:1 contrast in every built-in design and theme", async ({ page }) => {
  const errors = watch(page);
  for (const name of ["classic", "explorer", "visible-grid", "market-desk", "timetable-board", "report"]) {
    await open(page, name);
    const table = tile(page, "Sales");
    if (name === "classic") await toggle(table).click();
    await expect(summary(table, "revenue")).toContainText("100.00 – 270.00");
    const dark = page.getByRole("checkbox", { name: "Dark theme", exact: true });
    if (await dark.isChecked()) await dark.uncheck();
    expect(await barTrackContrast(table), `${name} light`).toBeGreaterThanOrEqual(3.05);
    await dark.check();
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("night");
    expect(await barTrackContrast(table), `${name} dark`).toBeGreaterThanOrEqual(3.05);
  }
  expect(errors).toEqual([]);
});

test("320 px, doubled text, visible focus, accessible bars and German labels meet the floor", async ({ page }) => {
  const errors = watch(page);
  for (const name of ["classic", "explorer", "visible-grid"]) {
    await page.setViewportSize({ width: 320, height: 800 });
    await open(page, name);
    const table = tile(page, "Sales");
    await expect(rows(table)).toHaveCount(12);
    const button = toggle(table);
    await button.focus();
    expect(await button.evaluate(node => {
      const style = getComputedStyle(node);
      return style.outlineStyle !== "none" || style.boxShadow !== "none";
    })).toBe(true);
    if (name === "classic") {
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-pressed", "true");
    }
    await expect(summary(table, "region")).toContainText("2 unique");
    if (name === "visible-grid") {
      await expect(table.getByRole("searchbox")).toHaveCount(0);
      await expect(table.getByRole("button", { name: "+ Filter", exact: true })).toHaveCount(0);
    }
    await expectActionableTargets(table);
    const bars = summary(table, "region").getByRole("button");
    for (let i = 0; i < await bars.count(); i++) await expect(bars.nth(i)).toHaveAttribute("aria-label", /.+/);
    await bars.first().focus();
    expect(await bars.first().evaluate(node => {
      const style = getComputedStyle(node);
      return style.outlineStyle !== "none" || style.boxShadow !== "none";
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    if (name === "explorer") {
      await button.click();
      await button.click();
    }
    await expectActionableTargets(table);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  await open(page, "german");
  const german = tile(page, "Sales");
  const button = german.getByRole("button", { name: "Spaltenübersichten", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  const region = header(german, "region").getByRole("group", { name: "Spaltenübersicht für region", exact: true });
  await expect(region).toContainText("2 eindeutige Werte");
  await expect(region.getByRole("button", { name: "EU: 6 Zeilen", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
