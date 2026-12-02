// Spec 0005 acceptance 1: every existing fixture config renders the same page as the base commit of the current plan task.
// Plan 0006 task D1 makes classic-bi the default design (spec 0006 §1): for a config without `design` and `size` the
// embedded #dashboard data is still byte-identical; the CSS and the accessibility tree are its deliberate difference.
// Plan 0007 task M1 (spec 0007 §5, §7): the #dashboard data is byte-identical to M1's base. Its deliberate difference is
// the dimension control, a button with a checkbox list in place of a `<select>`, one chip per selected value, and the
// shell's contract version (2); so the CSS and the accessibility tree are not compared. Plan 0011 task U2's lone-row
// layout and live region are likewise outside this comparison: the `role="status"` region is excluded by that name.
// Plan 0008 task B3 adds the renderer-owned zoom toolbar and x-range slider to every line/area/scatter tile (unless
// `zoom: false`). That is the deliberate rendered-page difference; embedded dashboard data remains byte-identical.
import { test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { samePage } from "./same-page.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test.skip(({ browserName }) => browserName !== "chromium", "the comparison is of two builds, not of a browser");

const configs = [
  "fixtures/hand/dashboard.yaml",
  "fixtures/hand/acceptance.yaml",
  "fixtures/hand/pivot-table.yaml",
  "fixtures/hand/presets.yaml",
  "fixtures/hand/upstream.yaml",
  "fixtures/hand/sections.yaml",
  "fixtures/formats/dashboard.yaml",
  "fixtures/volume/dashboard.yaml",
];

// The volume fixture is generated into a per-run temp dir so this spec never writes or deletes the shared
// fixtures/volume/sales.parquet that tests/volume.spec.mjs may be reading in another worker (issue #151).
// It is built inside the volume test, so discovery and the other comparisons never run DuckDB (issue #199).
function withVolumeConfig(run) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-volume-"));
  try {
    fs.mkdirSync(path.join(tmp, "hand"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "volume"), { recursive: true });
    fs.copyFileSync(path.join(root, "fixtures/hand/targets.xlsx"), path.join(tmp, "hand/targets.xlsx"));
    fs.copyFileSync(path.join(root, "fixtures/volume/dashboard.yaml"), path.join(tmp, "volume/dashboard.yaml"));
    const sql = fs.readFileSync(new URL("../tools/gen-volume.sql", import.meta.url), "utf8").replace(
      "'fixtures/volume/sales.parquet'",
      `'${path.join(tmp, "volume/sales.parquet").replaceAll("'", "''")}'`,
    );
    execFileSync("duckdb", [], { cwd: root, input: sql });
    run(path.join(tmp, "volume/dashboard.yaml"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

for (const config of configs) {
  const volume = config === "fixtures/volume/dashboard.yaml";
  // Stable title: the per-run volume config lives in a fresh temp dir.
  const name = volume ? `${config} (per run)` : config;
  test(`${name} embeds the same dashboard data as the base commit`, () => {
    if (volume) withVolumeConfig((tmpConfig) => samePage(tmpConfig, config));
    else samePage(config, config);
  });
}
