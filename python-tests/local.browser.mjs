// Python CLI browser journeys; known values come from the fixture READMEs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { chromium, expect as baseExpect } from "@playwright/test";
import { filterOptions, setFilter } from "../tests/filter-control.mjs";

const expect = baseExpect.configure({ timeout: 60_000 });
const root = fileURLToPath(new URL("..", import.meta.url));
const build = (cwd, config, out) => {
  expect(fs.existsSync(path.join(root, "pyproject.toml")), "Python candidate project is missing; do not fall back to a PATH executable").toBe(true);
  execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", config, "--out", out], { cwd, encoding: "utf8", stdio: "pipe" });
};

test("explicit explore true builds and shows Explore", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-explore-"));
  let browser;
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), fs.readFileSync(path.join(root, "fixtures/hand/dashboard.yaml"), "utf8") + "\nexplore: true\n");
    build(tmp, "dashboard.yaml", "result.html");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(tmp, "result.html")).href);
    await expect(page.getByRole("group", { name: "Revenue" }).getByText("$2,260.50", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeVisible();
  } finally { await browser?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("nanosecond dimension retains distinct options and filters the selected instant", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-nanos-"));
  let browser;
  try {
    build(tmp, path.join(root, "fixtures/hand/timestamps.yaml"), "result.html");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(tmp, "result.html")).href);
    const precise = page.getByRole("group", { name: "Precise amount", exact: true });
    await expect(precise.getByText("7", { exact: true })).toBeVisible();
    await expect(filterOptions(page, "ns")).toHaveText(["2025-01-05 12:00:00.123456001", "2025-01-05 12:00:00.123456002", "2025-07-05 12:00:00"]);
    await setFilter(page, "ns", "2025-01-05 12:00:00.123456002");
    await expect(precise.getByText("2", { exact: true })).toBeVisible();
  } finally { await browser?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("signed zero dimension has one distinct option and selected value", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-zero-"));
  let browser;
  try {
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({
      title: "Zero", sources: { sales: { read: "(SELECT CAST('-0.0' AS DOUBLE) AS amount UNION ALL SELECT CAST('0.0' AS DOUBLE))" } },
      dims: { amount: { col: "amount" } },
      tiles: [{ type: "kpi", title: "Rows", sql: "SELECT count(*) AS value FROM sales WHERE {{filters:sales}}" }],
    }));
    build(tmp, "dashboard.yaml", "result.html");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(tmp, "result.html")).href);
    await expect(page.getByRole("group", { name: "Rows" }).getByText("2", { exact: true })).toBeVisible();
    await expect(filterOptions(page, "amount")).toHaveText(["0"]);
    await setFilter(page, "amount", "0");
    await expect(filterOptions(page, "amount")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("group", { name: "Rows" }).getByText("2", { exact: true })).toBeVisible();
  } finally { await browser?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("nonbreaking space before AS in a placeholder builds and renders", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-nbsp-"));
  let browser;
  try {
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({
      title: "Alias", sources: { sales: { read: "(SELECT 1 AS amount)" } },
      tiles: [{ type: "kpi", title: "Total", sql: "SELECT SUM(s.amount) AS value FROM sales AS s WHERE {{filters:sales\u00a0AS s}}" }],
    }));
    build(tmp, "dashboard.yaml", "result.html");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(tmp, "result.html")).href);
    await expect(page.getByRole("group", { name: "Total" }).getByText("1", { exact: true })).toBeVisible();
  } finally { await browser?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("symlinked config uses the supplied directory for input and default output", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-link-"));
  let browser;
  try {
    const target = path.join(tmp, "template"), report = path.join(tmp, "report");
    fs.mkdirSync(target); fs.mkdirSync(report);
    fs.writeFileSync(path.join(target, "data.csv"), "amount\n99\n");
    fs.writeFileSync(path.join(report, "data.csv"), "amount\n2\n3\n");
    fs.writeFileSync(path.join(target, "dashboard.yaml"), JSON.stringify({
      title: "Linked", name: "linked", sources: { sales: { read: "read_csv('data.csv')" } },
      tiles: [{ type: "kpi", title: "Total", sql: "SELECT SUM(amount) AS value FROM sales" }],
    }));
    fs.symlinkSync(path.join(target, "dashboard.yaml"), path.join(report, "dashboard.yaml"));
    execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", path.join(report, "dashboard.yaml")], { cwd: tmp, encoding: "utf8", stdio: "pipe" });
    const output = path.join(report, "dist/linked.html");
    expect(fs.existsSync(output)).toBe(true);
    expect(fs.existsSync(path.join(target, "dist/linked.html"))).toBe(false);
    // `current/../dashboard.yaml` with current -> releases/v2 names releases/dashboard.yaml, as the OS resolves it;
    // sources and the default output stay relative to the supplied (lexical) directory.
    fs.mkdirSync(path.join(tmp, "releases/v2"), { recursive: true });
    fs.symlinkSync(path.join(tmp, "releases/v2"), path.join(tmp, "current"));
    // Its custom tile path is relative to the lexical directory too; `tiles` is an in-tree link to releases/tiles.
    const yaml = (name, extra = []) => JSON.stringify({ title: name, name, sources: { sales: { read: "read_csv('report/data.csv')" } },
      tiles: [{ type: "kpi", title: "Total", sql: "SELECT SUM(amount) AS value FROM sales" }, ...extra] });
    fs.mkdirSync(path.join(tmp, "releases/tiles"));
    const chart = "export const manifest = {customTile: 1};\nexport function mount() { return {update() {}}; }\n";
    fs.writeFileSync(path.join(tmp, "releases/tiles/chart.mjs"), chart);
    fs.symlinkSync(path.join(tmp, "releases/tiles"), path.join(tmp, "tiles"));
    fs.writeFileSync(path.join(tmp, "releases/dashboard.yaml"), yaml("physical", [{ type: "custom", title: "Chart",
      entry: "./tiles/chart.mjs", queries: { total: "SELECT SUM(amount) AS total FROM sales" } }]));
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), yaml("lexical"));
    execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", "current/../dashboard.yaml"], { cwd: tmp, encoding: "utf8", stdio: "pipe" });
    expect(fs.readFileSync(path.join(tmp, "dist/physical.html"), "utf8")).toContain(Buffer.from(chart).toString("base64"));
    expect(fs.existsSync(path.join(tmp, "dist/lexical.html"))).toBe(false);
    // A missing directory before `..` fails like any unreadable config and leaves existing output untouched.
    fs.writeFileSync(path.join(tmp, "page.html"), "existing output");
    expect(() => execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", "missing/../dashboard.yaml", "--out", "page.html"], { cwd: tmp, stdio: "pipe" })).toThrow();
    expect(fs.readFileSync(path.join(tmp, "page.html"), "utf8")).toBe("existing output");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(output).href);
    await expect(page.getByRole("group", { name: "Total" }).getByText("5", { exact: true })).toBeVisible();
  } finally { await browser?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("unchanged hand dashboard resolves its source relative to YAML and output relative to the caller", async () => {
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), "python-hand-"));
  let browser;
  try {
    build(caller, path.join(root, "fixtures/hand/dashboard.yaml"), "result.html");
    const output = path.join(caller, "result.html");
    expect(fs.existsSync(output)).toBe(true);
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(output).href);
    await expect(page.getByRole("group", { name: "Revenue" }).getByText("$2,260.50", { exact: true })).toBeVisible();
  } finally {
    await browser?.close();
    fs.rmSync(caller, { recursive: true, force: true });
  }
});

test("CSV and Excel snapshots show the hand-counted rows and sum", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-formats-"));
  let browser;
  try {
    for (const file of ["items.csv", "items.xlsx"]) fs.copyFileSync(path.join(root, "fixtures/formats", file), path.join(tmp, file));
    const config = {
      title: "Formats", name: "formats",
      sources: { csv: { read: "read_csv('items.csv')" }, excel: { read: "read_xlsx('items.xlsx')" } },
      tiles: [
        ...["csv", "excel"].flatMap(source => [
          { type: "kpi", title: `${source} rows`, sql: `SELECT count(*) AS value FROM ${source}` },
          { type: "kpi", title: `${source} total`, format: "currency", sql: `SELECT sum(amount::DOUBLE) AS value FROM ${source}` },
          { type: "table", title: `${source} ordered`, sql: `SELECT id, name, __row FROM ${source} ORDER BY id` },
        ]),
      ],
    };
    const yaml = path.join(tmp, "dashboard.yaml");
    fs.writeFileSync(yaml, JSON.stringify(config));
    build(tmp, yaml, "result.html");
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(tmp, "result.html")).href);
    for (const source of ["csv", "excel"]) {
      await expect(page.getByRole("group", { name: `${source} rows`, exact: true }).getByText("5", { exact: true })).toBeVisible();
      await expect(page.getByRole("group", { name: `${source} total`, exact: true }).getByText("$150.75", { exact: true })).toBeVisible();
      const cells = page.getByRole("group", { name: `${source} ordered · 5 rows`, exact: true }).getByRole("gridcell");
      await expect(cells).toHaveText(["1", "a", "1", "2", "b", "2", "3", "c", "3", "4", "d", "4", "5", "e", "5"]);
    }
  } finally {
    await browser?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
