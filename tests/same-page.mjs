// Spec 0005 acceptance 1: compare the exact embedded dashboard bytes with the historical Node build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { cliArgs, cliCommand } from "./cli.mjs";

// Captured from fa0c1e0b3b0f26dca46585027aa9bdeb89933c9d with Node v26.14.0 and DuckDB v2.0.1:
// Run `node skill/featherbi/scripts/featherbi.mjs build <absolute-config> --out <temporary-html>`
// in a detached worktree at that commit; extract the raw UTF-8 bytes between
// <script type="application/json" id="dashboard"> and </script>, then SHA-256 those bytes.
// Volume uses its YAML and targets.xlsx in sibling dirs and gen-volume.sql to generate sales.parquet;
// those inputs are unchanged between the reference commit and this capture.
// Re-captured on 2026-12-03 for the engine switch: builds of the Python builder at 2144c58 reproduce the Node hashes
// above, and the switch changes nothing but the `engine` entry of every config without `engine` (upstream duckdb-wasm
// is the default). fixtures/hand/haybarn.yaml, once upstream.yaml, names `engine: haybarn`; its data differs from the
// Node reference of upstream.yaml only in the engine entry.
const references = {
  "fixtures/hand/dashboard.yaml": "f31d59925752f44515cb7d3e695ce4898c5682a7d166b5d1e3bb028eb986bad9",
  "fixtures/hand/acceptance.yaml": "0c27254b81cc1f5970c9336cb591db2520d09a256e5f8620beb9209447d26f6d",
  "fixtures/hand/pivot-table.yaml": "0e573ef6f9eb63ab18fb338c112d668928a02f9500b591516a768c55015fc8e6",
  "fixtures/hand/presets.yaml": "3d6b2d65162dfa4cd0a5a32fa1c13faf4f71778cad1009b3bddf8ed6d4c1cc01",
  "fixtures/hand/haybarn.yaml": "39c61c9b80b7637ab8af7690d606eae810ceab7e11a153bb44e00a8eab45b247",
  "fixtures/hand/sections.yaml": "12733e255231dfc145690fa2c26424b6773e916417e9d9cb4b93dcd2194b1306",
  "fixtures/formats/dashboard.yaml": "0643e3d94292e1004c8e69f0279c94849b3dd18c6cb5552deebac0fa5e1755dd",
  "fixtures/volume/dashboard.yaml": "774ae0b710e8dad9607f2593dcdd4a0bdaed1ab527391575ef20a19b29d3d3e1",
};

export function samePage(config, identity) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-same-"));
  try {
    const out = path.join(tmp, "after.html");
    execFileSync(cliCommand, cliArgs(["build", config, "--out", out]), { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe" });
    const html = fs.readFileSync(out, "utf8");
    const data = html.match(/<script type="application\/json" id="dashboard">(.*?)<\/script>/s)[1];
    expect(references[identity], `reference for ${identity}`).toBeTruthy();
    expect(createHash("sha256").update(data, "utf8").digest("hex"), "the #dashboard data is byte-identical").toBe(references[identity]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
