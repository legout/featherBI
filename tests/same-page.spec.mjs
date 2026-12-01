// Spec 0005 acceptance 1: every existing fixture config renders the same page as the base commit of the current plan task.
// Plan 0006 task D1 makes classic-bi the default design (spec 0006 §1): for a config without `design` and `size` the
// embedded #dashboard data is still byte-identical; the CSS and the accessibility tree are its deliberate difference.
// Plan 0007 task M1 (spec 0007 §5, §7): the #dashboard data is byte-identical to M1's base. Its deliberate difference is
// the dimension control, a button with a checkbox list in place of a `<select>`, one chip per selected value, and the
// shell's contract version (2); so the CSS and the accessibility tree are not compared.
// Plan 0008 task B3 adds the renderer-owned zoom toolbar and x-range slider to every line/area/scatter tile (unless
// `zoom: false`). That is the deliberate rendered-page difference; embedded dashboard data remains byte-identical.
import { test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { samePage } from "./same-page.mjs";

const BASE = "fa0c1e0b3b0f26dca46585027aa9bdeb89933c9d"; // M1 base (plan 0007)
const root = fileURLToPath(new URL("..", import.meta.url));

// The volume fixture is generated into a per-run temp dir so this spec never writes or deletes the shared
// fixtures/volume/sales.parquet that tests/volume.spec.mjs may be reading in another worker (issue #151).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-volume-"));
fs.mkdirSync(path.join(tmp, "hand"), { recursive: true });
fs.mkdirSync(path.join(tmp, "volume"), { recursive: true });
fs.copyFileSync(path.join(root, "fixtures/hand/targets.xlsx"), path.join(tmp, "hand/targets.xlsx"));
fs.copyFileSync(path.join(root, "fixtures/volume/dashboard.yaml"), path.join(tmp, "volume/dashboard.yaml"));
const sql = fs.readFileSync(new URL("../tools/gen-volume.sql", import.meta.url), "utf8").replace(
  "'fixtures/volume/sales.parquet'",
  `'${path.join(tmp, "volume/sales.parquet").replaceAll("'", "''")}'`,
);
execFileSync("duckdb", [], { cwd: root, input: sql });
const volumeConfig = path.join(tmp, "volume/dashboard.yaml");
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

test.skip(({ browserName }) => browserName !== "chromium", "the comparison is of two builds, not of a browser");

const configs = [
  "fixtures/hand/dashboard.yaml",
  "fixtures/hand/acceptance.yaml",
  "fixtures/hand/pivot-table.yaml",
  "fixtures/hand/presets.yaml",
  "fixtures/hand/upstream.yaml",
  "fixtures/hand/sections.yaml",
  "fixtures/formats/dashboard.yaml",
  volumeConfig,
];

for (const config of configs) {
  // Stable title: the per-run volume config lives in a fresh temp dir in every worker process.
  const name = config === volumeConfig ? "fixtures/volume/dashboard.yaml (per run)" : config;
  test(`${name} embeds the same dashboard data as the base commit`, async ({ page }) => {
    await samePage(page, BASE, config, { dataOnly: true });
  });
}
