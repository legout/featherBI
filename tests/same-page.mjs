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
const references = {
  "fixtures/hand/dashboard.yaml": "ae7b82e22690ebf1dd4f7aa7df0e1b4854a30c3ab69ebc4989e3e5a033c6e8bf",
  "fixtures/hand/acceptance.yaml": "95260c9891cd3983d90e6217f216eee825376fa58cab62c50e44cd60994c9b8a",
  "fixtures/hand/pivot-table.yaml": "139c92b4c3fffb1f4aa22b1c12989cedcef6605481b50c731424a8ed1daa0e79",
  "fixtures/hand/presets.yaml": "157e48f6c214dc3da3720d9d80fec7387e277150a4a88e6b09f60bf7c83009d4",
  "fixtures/hand/upstream.yaml": "804def18753da954ab1bce67e3985667592b3dcd47710fba1748d65a1eb19566",
  "fixtures/hand/sections.yaml": "fbe426c35dcfd2230bef682fcbe45ea94c9f0acb0fdb0058a41648b453ed620b",
  "fixtures/formats/dashboard.yaml": "5e5048e5316b070aac34bb9c4bc1c4ae8f3edaae766cdab8f1dfdb05b365c172",
  "fixtures/volume/dashboard.yaml": "6ce0cd4b9810292aa384e26ab8bd31dad4f103f2dab5d2fcc679f01842b6a4d9",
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
