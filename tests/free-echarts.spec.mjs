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
