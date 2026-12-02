// P1 candidate browser journeys; known values come from the fixture READMEs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { chromium, expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 60_000 });
const root = fileURLToPath(new URL("..", import.meta.url));
const build = (cwd, config, out) => {
  expect(fs.existsSync(path.join(root, "pyproject.toml")), "Python candidate project is missing; do not fall back to a PATH executable").toBe(true);
  execFileSync("uv", ["run", "--locked", "--project", root, "featherbi", "build", config, "--out", out], { cwd, encoding: "utf8", stdio: "pipe" });
};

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
