// Spec 0008 §5, §6 and acceptance 8 and 10 (range filters): the weather example built with the real CLI and opened over
// file://. Expected figures are worked on paper in examples/weather/README.md ("Temperature band"): 10–20 °C has 171
// observations (average 15, maximum 20, minimum 10, precipitation 102), ≥ 10 °C has 198, ≤ 20 °C has 243, all 270.
import { execFileSync } from "node:child_process";
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));

const DESIGNS = ["classic-bi", "market-desk", "timetable-board", "visible-grid"];
const ALL_DESIGNS = [...DESIGNS, "report", "explorer"];

let tmp;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranges-"));
  execFileSync("duckdb", ["-no-agent"], { cwd: tmp, input: fs.readFileSync(`${root}examples/weather/make.sql`, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
  const yaml = fs.readFileSync(`${root}examples/weather/dashboard.yaml`, "utf8");
  for (const design of ALL_DESIGNS) fs.writeFileSync(path.join(tmp, `${design}.yaml`), `design: ${design}\n${yaml}`);
  fs.writeFileSync(path.join(tmp, "precision.yaml"), `title: Precision
name: precision
sources:
  t:
    read: "(VALUES (1::BIGINT, 5), (9007199254740992::BIGINT, 10), (9007199254740993::BIGINT, 20), (NULL::BIGINT, 1000)) v(tick, amount)"
ranges:
  tick: {col: tick}
tiles:
  - { type: kpi, title: Amount, sql: "SELECT COALESCE(SUM(amount), 0) AS value FROM t WHERE {{filters:t}}" }
`);
  fs.writeFileSync(path.join(tmp, "mixed.yaml"), `title: Mixed
name: mixed
sources:
  actuals: { read: "(SELECT 1.25::DECIMAL(38,20) AS amount)" }
  limits: { read: "(SELECT 9223372036854775807::BIGINT AS amount)" }
ranges:
  amount: {col: amount}
tiles:
  - { type: kpi, title: Actuals, sql: "SELECT COUNT(*) AS value FROM actuals WHERE {{filters:actuals}}" }
  - { type: kpi, title: Limits, sql: "SELECT COUNT(*) AS value FROM limits WHERE {{filters:limits}}" }
`);
  fs.writeFileSync(path.join(tmp, "float-integers.yaml"), `title: Float integers
name: float-integers
sources:
  big: {read: "(VALUES (9007199254740992::BIGINT), (9007199254740993::BIGINT)) v(tick)"}
  positive: {read: "(VALUES (9007199254740992::FLOAT, 'low'), (18014398509481984::FLOAT, 'high')) v(tick, label)"}
  negative: {read: "(VALUES (-9007199254740992::FLOAT, 'near'), (-18014398509481984::FLOAT, 'far')) v(tick, label)"}
  small: {read: "(VALUES (100000000::FLOAT, 'below'), (100000008::FLOAT, 'above')) v(tick, label)"}
ranges:
  ticks: {col: tick}
tiles:
  - {type: table, title: Positive, source: positive, columns: [tick, label]}
  - {type: table, title: Negative, source: negative, columns: [tick, label]}
  - {type: table, title: Small, source: small, columns: [tick, label]}
  - {type: table, title: Big, source: big, columns: [tick]}
`);
  fs.writeFileSync(path.join(tmp, "float-scores.yaml"), `title: Float scores
name: float-scores
sources:
  scores: {read: "(VALUES (1.2::FLOAT), (2.3::FLOAT)) v(score)"}
ranges:
  scores: {col: score}
tiles:
  - {type: table, title: Scores, source: scores, columns: [score]}
  - {type: kpi, title: Count, sql: "SELECT COUNT(*) AS value FROM scores WHERE {{filters:scores}}"}
  - {type: kpi, title: Count again, sql: "SELECT COUNT(*) AS value FROM scores WHERE {{filters:scores}}"}
  - {type: kpi, title: Count third, sql: "SELECT COUNT(*) AS value FROM scores WHERE {{filters:scores}}"}
`);
  // Two counters a double cannot tell apart; step also exercises a range named like an object member.
  fs.writeFileSync(path.join(tmp, "counters.yaml"), `title: Counters
name: counters
sources:
  t:
    read: "(VALUES (9007199254740992::BIGINT, 1, 10), (9007199254740993::BIGINT, 2, 20)) v(tick, step, amount)"
ranges:
  tick: {col: tick}
  __proto__: {col: step}
tiles:
  - { type: kpi, title: Amount, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}" }
`);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Built once per worker. -> the page's URL
function built(config, ...args) {
  const out = path.join(tmp, `${config}${args.length ? "-shell" : ""}.html`);
  if (!fs.existsSync(out)) execFileSync(cliCommand, cliArgs(["build", `${config}.yaml`, "--out", out, ...args]), { cwd: tmp, stdio: "pipe" });
  return pathToFileURL(out).href;
}
function watch(page) {
  const errors = [];
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", e => errors.push(String(e)));
  return errors;
}
const tile = (page, title) => page.getByRole("group", { name: title, exact: true });
const tableTile = (page, title) => page.getByRole("group", { name: new RegExp(`^${title}(?: ·|$)`) });
const shows = (page, title, text) => expect(tile(page, title).getByText(text, { exact: true }), title).toBeVisible();
const chips = page => page.getByLabel("Active filters").locator(":scope > *");
const hash = page => new URL(page.url()).hash;
const least = page => page.getByRole("spinbutton", { name: "temperature minimum" });
const most = page => page.getByRole("spinbutton", { name: "temperature maximum" });
// Types into a number input and leaves it, as a viewer does; an empty text empties it.
async function enter(input, text) {
  await input.fill(text);
  await input.blur();
}

for (const design of DESIGNS) {
  test(`inputs and chip (${design}): the 10–20 °C band, cleared by its chip and by Reset`, async ({ page }) => {
    const errors = watch(page);
    await page.goto(built(design));
    await shows(page, "Observations", "270");
    // The inputs carry the build's bounds: Peak 2 + 0 and Valley 14 + 9.
    await expect(least(page)).toHaveAttribute("min", "2");
    await expect(most(page)).toHaveAttribute("max", "23");
    await expect(least(page)).toHaveValue("");
    await enter(least(page), "10");
    await enter(most(page), "20");
    await shows(page, "Observations", "171");
    await shows(page, "Average °C", "15");
    await shows(page, "Maximum °C", "20");
    await shows(page, "Minimum °C", "10");
    await shows(page, "Precipitation, sum of station totals mm", "102");
    await expect(chips(page)).toHaveText(["temperature: 10 – 20×"]);
    expect(hash(page)).toBe("#temperature=10..20");
    await page.getByRole("button", { name: "Remove temperature: 10 – 20" }).click();
    await shows(page, "Observations", "270");
    await expect(chips(page)).toHaveCount(0);
    await expect(least(page)).toHaveValue("");
    await expect(most(page)).toHaveValue("");
    expect(hash(page)).toBe("");
    await enter(most(page), "20");
    await shows(page, "Observations", "243");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await shows(page, "Observations", "270");
    await expect(most(page)).toHaveValue("");
    expect(hash(page)).toBe("");
    expect(errors).toEqual([]);
  });
}

test("open endpoints: a minimum alone and a maximum alone filter inclusively, survive reopening; both empty clears", async ({ page, context }) => {
  const errors = watch(page);
  const url = built("classic-bi");
  await page.goto(url);
  await shows(page, "Observations", "270");
  await enter(least(page), "10");
  await shows(page, "Observations", "198");
  await shows(page, "Minimum °C", "10"); // inclusive: a reading of exactly 10 stays
  await expect(chips(page)).toHaveText(["temperature: ≥ 10×"]);
  expect(hash(page)).toBe("#temperature=10..");
  // The copied link in a new tab.
  const reopened = await context.newPage();
  const reopenedErrors = watch(reopened);
  await reopened.goto(page.url());
  await shows(reopened, "Observations", "198");
  await expect(least(reopened)).toHaveValue("10");
  await expect(most(reopened)).toHaveValue("");
  await expect(chips(reopened)).toHaveText(["temperature: ≥ 10×"]);
  expect(reopenedErrors).toEqual([]);
  await reopened.close();

  await enter(least(page), "");
  await shows(page, "Observations", "270"); // both empty: no filter
  await expect(chips(page)).toHaveCount(0);
  expect(hash(page)).toBe("");
  await enter(most(page), "20");
  await shows(page, "Observations", "243");
  await shows(page, "Maximum °C", "20");
  await expect(chips(page)).toHaveText(["temperature: ≤ 20×"]);
  expect(hash(page)).toBe("#temperature=..20");
  await page.goto(`${url}#temperature=..20`);
  await page.reload();
  await shows(page, "Observations", "243");
  await expect(least(page)).toHaveValue("");
  await expect(most(page)).toHaveValue("20");
  // A minimum above the maximum is not a range: the input says so and nothing changes.
  await enter(least(page), "21");
  await expect(least(page)).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveText("The minimum is above the maximum. Lower the minimum, or raise the maximum.");
  await shows(page, "Observations", "243");
  expect(hash(page)).toBe("#temperature=..20");
  await enter(least(page), "10");
  await expect(least(page)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await shows(page, "Observations", "171");
  expect(hash(page)).toBe("#temperature=10..20");
  expect(errors).toEqual([]);
});

// Acceptance 8. February 2025 is 28 days at 3 stations: 84 observations.
test("untrusted link: reversed and non-numeric range parts are dropped, the date part applies", async ({ page }) => {
  const errors = watch(page);
  await page.goto(`${built("classic-bi")}#temperature=20..10&temperature=x..5&date=2025-02-01..2025-02-28`);
  await shows(page, "Observations", "84");
  await expect(least(page)).toHaveValue("");
  await expect(most(page)).toHaveValue("");
  await expect(chips(page)).toHaveText(["date: 2025-02-01 – 2025-02-28×"]); // no range chip; the dates are not the default
  await expect(page.getByLabel("From")).toHaveValue("2025-02-01");
  expect(errors).toEqual([]);
});

// Spec 0008 revision 3, acceptance 11.
test("exact large integers: bounds, link, inputs, chip and hash keep every digit and select the right row", async ({ page }) => {
  const errors = watch(page);
  const [low, high] = ["9007199254740992", "9007199254740993"];
  const tickMin = page.getByRole("spinbutton", { name: "tick minimum" });
  const tickMax = page.getByRole("spinbutton", { name: "tick maximum" });
  const url = built("counters");
  await page.goto(`${url}#tick=${high}..${high}`);
  await shows(page, "Amount", "20"); // the upper counter's row only
  await expect(tickMin).toHaveAttribute("min", low);
  await expect(tickMax).toHaveAttribute("max", high);
  await expect(tickMin).toHaveValue(high);
  await expect(tickMax).toHaveValue(high);
  await expect(chips(page)).toHaveText([`tick: ${high} – ${high}×`]);
  expect(hash(page)).toBe(`#tick=${high}..${high}`);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shows(page, "Amount", "30");
  await enter(tickMax, low);
  await shows(page, "Amount", "10"); // the lower counter's row only
  await expect(chips(page)).toHaveText([`tick: ≤ ${low}×`]);
  expect(hash(page)).toBe(`#tick=..${low}`);
  // One above the maximum, though the same double: not a range.
  await enter(tickMin, high);
  await expect(page.getByRole("alert")).toHaveText("The minimum is above the maximum. Lower the minimum, or raise the maximum.");
  await shows(page, "Amount", "10");
  expect(hash(page)).toBe(`#tick=..${low}`);
  // A range named like a member of every object has its bounds and filters.
  await page.goto(`${url}#__proto__=2..`);
  await page.reload();
  await shows(page, "Amount", "20");
  await expect(page.getByRole("spinbutton", { name: "__proto__ minimum" })).toHaveValue("2");
  await expect(page.getByRole("spinbutton", { name: "__proto__ minimum" })).toHaveAttribute("min", "1");
  await expect(chips(page)).toHaveText(["__proto__: ≥ 2×"]);
  expect(hash(page)).toBe("#__proto__=2..");
  // Another shell passes the same exact digits through the action.
  const shell = path.join(tmp, "plain-shell.js");
  fs.copyFileSync(`${root}tests/fixtures/plain-shell.js`, shell);
  await page.goto(built("counters", "--shell", shell));
  await shows(page, "Amount", "30");
  await enter(tickMin, high);
  await shows(page, "Amount", "20");
  expect(hash(page)).toBe(`#tick=${high}..`);
  expect(errors).toEqual([]);
});

const precisionExpect = expect.configure({ timeout: 8000 });
const precisionShows = (page, title, text) => precisionExpect(tile(page, title).getByText(text, { exact: true }), title).toBeVisible();

test("mixed endpoints select BIGINT rows without rounding", async ({ page }) => {
  const url = built("precision");
  await page.goto(`${url}#tick=1..9007199254740992`);
  await precisionShows(page, "Amount", "15"); // 5 + 10, not the next BIGINT
  await page.goto(`${url}#tick=1.5..9007199254740992`);
  await precisionShows(page, "Amount", "10"); // integer column: 1 is below 1.5
});

test("integer decimal and exponent spellings retain exact digits in links and inputs", async ({ page }) => {
  const url = built("precision");
  const input = page.getByRole("spinbutton", { name: "tick minimum" });
  const high = "9007199254740993";
  for (const spelling of ["9007199254740993.0", "9.007199254740993e15"]) {
    await page.goto(`${url}#tick=${spelling}..`);
    await precisionShows(page, "Amount", "20");
    await expect(input).toHaveValue(high);
    await expect(chips(page)).toHaveText([`tick: ≥ ${high}×`]);
    expect(hash(page)).toBe(`#tick=${high}..`);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await enter(input, spelling);
    await precisionShows(page, "Amount", "20");
    await expect(input).toHaveValue(high);
    expect(hash(page)).toBe(`#tick=${high}..`);
  }
  // A number input also takes a leading decimal point; that text, not the input's rounded number, is the value.
  await page.goto(url);
  await enter(input, ".9007199254740993e16");
  await precisionShows(page, "Amount", "20");
  expect(hash(page)).toBe(`#tick=${high}..`);
});

test("out-of-domain endpoints remain active and exclude NULL", async ({ page }) => {
  const url = built("precision");
  const k = "170141183460469231731687303715884105728";
  for (const [part, result, chip] of [[`${k}..`, "0", `≥ ${k}`], [`..${k}`, "35", `≤ ${k}`], [`-${k}..`, "35", `≥ -${k}`], [`..-${k}`, "0", `≤ -${k}`]]) {
    await page.goto(`${url}#tick=${part}`);
    await precisionExpect(chips(page)).toHaveText([`tick: ${chip}×`]);
    await precisionShows(page, "Amount", result);
    expect(hash(page)).toBe(`#tick=${part}`);
  }
});

test("mixed fixed-point table types share overall range bounds", async ({ page }) => {
  const url = built("mixed");
  const high = "9223372036854775807";
  await page.goto(`${url}#amount=1.25..${high}`);
  await shows(page, "Actuals", "1");
  await shows(page, "Limits", "1");
  await expect(page.getByRole("spinbutton", { name: "amount minimum" })).toHaveAttribute("min", "1.25");
  await expect(page.getByRole("spinbutton", { name: "amount maximum" })).toHaveAttribute("max", high);
  await page.goto(`${url}#amount=${high}..`);
  await shows(page, "Actuals", "0");
  await shows(page, "Limits", "1");
});

// Exact integer endpoints compare against stored FLOAT values, not rounded FLOAT endpoints.
for (const [title, bound, expected] of [
  ["Positive", "9007199254740993..", "high"],
  ["Negative", "..-9007199254740993", "far"],
  ["Small", "100000001..", "above"],
]) {
  test(`FLOAT shared range exact integer ${title.toLowerCase()} endpoint`, async ({ page }) => {
    await page.goto(`${built("float-integers")}#ticks=${bound}`);
    const group = tableTile(page, title);
    await expect(group.locator("tbody tr").first()).toBeVisible({ timeout: 10000 });
    await expect.soft(group.locator("tbody tr")).toHaveCount(1, { timeout: 10000 });
    await expect.soft(group.locator("tbody tr")).toContainText([expected], { timeout: 10000 });
    if (title === "Positive") {
      const download = page.waitForEvent("download", { timeout: 10000 });
      await group.getByRole("combobox", { name: /download positive/i }).selectOption("csv");
      const target = path.join(tmp, "positive.csv");
      await (await download).saveAs(target);
      const csv = fs.readFileSync(target, "utf8");
      expect.soft(csv).toContain("high");
      expect.soft(csv).not.toContain("low");
    }
  });
}

test("finite out-of-domain FLOAT link keeps all tiles and active range", async ({ page }) => {
  const errors = watch(page);
  await page.goto(`${built("float-scores")}#scores=..1e40`);
  await precisionExpect(chips(page)).toHaveText([`scores: ≤ ${"1" + "0".repeat(40)}×`]);
  await expect(tableTile(page, "Scores").locator("tbody tr")).toHaveCount(2, { timeout: 10000 });
  for (const name of ["Count", "Count again", "Count third"]) await shows(page, name, "2");
  expect(hash(page)).toBe(`#scores=..${"1" + "0".repeat(40)}`);
  expect(errors).toEqual([]);
});

test("local FLOAT integer bound compares exact value", async ({ page }) => {
  await page.goto(built("float-integers"));
  const group = tableTile(page, "Small");
  await expect(group.locator("tbody tr")).toHaveCount(2);
  await group.getByRole("button", { name: /\+\s*filter|add filter/i }).click();
  await group.getByRole("combobox", { name: /^column$/i }).selectOption({ label: "tick" });
  await group.getByLabel(/operator/i).selectOption({ label: ">=" });
  await group.getByLabel(/^value$/i).fill("100000001");
  await group.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
  await expect(group.locator("tbody tr")).toHaveCount(1, { timeout: 10000 });
  await expect(group.locator("tbody tr")).toContainText(["above"]);

  // 2^53 < 2^53 + 1 < 2^54; promotion must keep that exact bound.
  const positive = tableTile(page, "Positive");
  await expect(positive.locator("tbody tr")).toHaveCount(2);
  await positive.getByRole("button", { name: /\+\s*filter|add filter/i }).click();
  await positive.getByRole("combobox", { name: /^column$/i }).selectOption({ label: "tick" });
  await positive.getByLabel(/operator/i).selectOption({ label: ">=" });
  const value = positive.getByLabel(/^value$/i);
  await expect(value).toHaveAttribute("inputmode", "decimal");
  await value.pressSequentially("9007199254740993");
  await positive.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
  await expect(positive.getByRole("button", { name: /apply to dashboard/i })).toBeVisible();
  await expect.soft(positive.locator("tbody tr")).toHaveCount(1, { timeout: 3000 });
  await expect.soft(positive.locator("tbody tr")).toContainText(["high"], { timeout: 3000 });
  const csvLines = async name => {
    const download = page.waitForEvent("download", { timeout: 10000 });
    await positive.getByRole("combobox", { name: /download positive/i }).selectOption("csv");
    const target = path.join(tmp, name);
    await (await download).saveAs(target);
    return fs.readFileSync(target, "utf8").trim().split(/\r?\n/);
  };
  const before = await csvLines("positive-local.csv");
  expect.soft(before).toHaveLength(2);
  expect.soft(before.slice(1).join("\n")).toContain("high");
  expect.soft(before.slice(1).join("\n")).not.toContain("low");

  await positive.getByRole("button", { name: /apply to dashboard/i }).click();
  await expect.poll(() => hash(page)).toBe("#ticks=9007199254740993..");
  await expect(positive.getByRole("button", { name: /apply to dashboard/i })).toHaveCount(0);
  await expect(positive.getByRole("list", { name: "Table filters" })).toBeHidden();
  await expect.soft(positive.locator("tbody tr")).toHaveCount(1, { timeout: 10000 });
  await expect.soft(positive.locator("tbody tr")).toContainText(["high"]);
  const after = await csvLines("positive-promoted.csv");
  expect.soft(after).toHaveLength(2);
  expect.soft(after.slice(1).join("\n")).toContain("high");
  expect.soft(after.slice(1).join("\n")).not.toContain("low");
  expect.soft(after.slice(1)).toEqual(before.slice(1));

  // Both integer bounds lie strictly between the two stored FLOAT values.
  for (const bound of ["9007199254740993", "18014398509481983"]) {
    const observed = {};
    for (const [operator, expected] of [["<", ["low"]], ["<=", ["low"]], [">", ["high"]], [">=", ["high"]]]) {
      await page.goto(built("float-integers"));
      await expect(positive.locator("tbody tr")).toHaveCount(2, { timeout: 5000 });
      await positive.getByRole("button", { name: /\+\s*filter|add filter/i }).click();
      await positive.getByRole("combobox", { name: /^column$/i }).selectOption({ label: "tick" });
      const selector = positive.getByLabel(/operator/i);
      await selector.selectOption({ label: operator });
      await expect(selector).toHaveValue(operator, { timeout: 5000 });
      await positive.getByLabel(/^value$/i).fill(bound);
      await positive.getByRole("button", { name: /^(add|apply)( filter)?$/i }).click();
      const rows = positive.locator("tbody tr");
      await expect.soft(rows, `${operator} ${bound} row count`).toHaveCount(expected.length, { timeout: 5000 });
      const labels = await rows.locator("td:last-child").allTextContents();
      observed[operator] = labels;
      console.log(`FLOAT ${operator} ${bound}: ${JSON.stringify(labels)}`);
      expect.soft(labels, `${operator} ${bound} labels`).toEqual(expected);
      if (operator === "<" || operator === ">") {
        const lines = await csvLines(`positive-${operator === "<" ? "lt" : "gt"}-${bound}.csv`);
        const data = lines.slice(1);
        expect.soft(lines, `${operator} ${bound} CSV line count`).toHaveLength(1 + expected.length);
        for (const label of expected) expect.soft(data.join("\n")).toContain(label);
        for (const label of ["low", "high"].filter(label => !expected.includes(label))) expect.soft(data.join("\n")).not.toContain(label);
        const csvLabels = data.flatMap(line => ["low", "high"].filter(label => line.split(",").includes(label)));
        expect.soft(csvLabels, `${operator} ${bound} CSV matches rows`).toEqual(labels);
      }
    }
    for (const [left, right] of [["<", ">="], [">", "<="]]) {
      const combined = [...observed[left], ...observed[right]];
      expect.soft(combined, `${left} / ${right} ${bound} count`).toHaveLength(2);
      expect.soft(new Set(combined).size, `${left} / ${right} ${bound} no overlap`).toBe(2);
      expect.soft(combined.sort(), `${left} / ${right} ${bound} partition`).toEqual(["high", "low"]);
    }
  }
});

// #433 (ADR 0007 floor, WCAG 1.4.3): the Min and Max placeholders are text a reader needs, so they reach 4.5:1 on what is
// painted behind them. The ratio is worked from the painted colours: the placeholder's colour at its opacity over the
// input's and its ancestors' backgrounds, composited by the browser's own canvas.
const placeholderContrast = input => input.evaluate(node => {
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const backs = [];
  for (let n = node; n; n = n.parentElement) backs.unshift(getComputedStyle(n).backgroundColor);
  const paint = (color, alpha = 1) => Object.assign(c, { globalAlpha: alpha, fillStyle: color }).fillRect(0, 0, 1, 1);
  const lum = () => [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  paint("#fff"); // the canvas of a page without a background
  for (const back of backs) paint(back);
  const behind = lum();
  const style = getComputedStyle(node, "::placeholder");
  paint(style.color, Number(style.opacity));
  const text = lum();
  return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
});
test("regression: the range placeholders reach 4.5:1 in every built-in design, light and dark", async ({ page }) => {
  const errors = watch(page);
  for (const design of ALL_DESIGNS) {
    await page.goto(built(design));
    await expect(least(page)).toHaveAttribute("placeholder", "Min 2");
    await expect(most(page)).toHaveAttribute("placeholder", "Max 23");
    const dark = page.getByRole("checkbox", { name: "Dark theme", exact: true });
    for (const scheme of ["light", "dark"]) {
      await dark.setChecked(scheme === "dark");
      await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(scheme === "dark" ? "night" : "winter");
      for (const input of [least(page), most(page)]) expect(await placeholderContrast(input), `${design} ${scheme}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(errors).toEqual([]);
});

// Spec 0008 revision 3, acceptance 12: only an empty field opens an endpoint.
test("an invalid edit keeps the selection: text that is no number, and a value outside the bounds", async ({ page }) => {
  const errors = watch(page);
  await page.goto(`${built("classic-bi")}#temperature=10..20`);
  await shows(page, "Observations", "171");
  const kept = async message => {
    await expect(least(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toHaveText(message);
    await shows(page, "Observations", "171");
    await expect(chips(page)).toHaveText(["temperature: 10 – 20×"]);
    expect(hash(page)).toBe("#temperature=10..20");
  };
  await least(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("-"); // typed, as `fill` refuses text that is no number
  await least(page).blur();
  await kept("Enter a number, or leave the field empty.");
  await enter(least(page), "-50"); // below the snapshot's smallest value, 2
  await kept("Enter a value from 2 to 23.");
  await enter(least(page), "12");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await shows(page, "Observations", "135"); // 171 less Coast's and Peak's readings of 10 and 11: 171 − 4 · 9
  await enter(least(page), "");
  await shows(page, "Observations", "243"); // an empty field does open the endpoint
  await expect(chips(page)).toHaveText(["temperature: ≤ 20×"]);
  expect(errors).toEqual([]);
});

// Shell contract v2 (spec 0008 §6): another shell gets `page.ranges` and `filters({ranges})` and calls `range()`.
test("shell v2: the plain shell paints the bounds and the state and sets a range through the action", async ({ page }) => {
  const errors = watch(page);
  const shell = path.join(tmp, "plain-shell.js");
  fs.copyFileSync(`${root}tests/fixtures/plain-shell.js`, shell);
  await page.goto(`${built("classic-bi", "--shell", shell)}#temperature=10..`);
  await expect(page.getByText("Plain shell", { exact: true })).toBeVisible();
  await shows(page, "Observations", "198");
  await expect(least(page)).toHaveValue("10");
  await expect(least(page)).toHaveAttribute("min", "2");
  await expect(most(page)).toHaveAttribute("max", "23");
  await enter(most(page), "20");
  await shows(page, "Observations", "171");
  expect(hash(page)).toBe("#temperature=10..20");
  await page.getByRole("button", { name: "Remove temperature: 10 – 20" }).click();
  await shows(page, "Observations", "270");
  expect(hash(page)).toBe("");
  expect(errors).toEqual([]);
});
