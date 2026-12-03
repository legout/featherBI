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
// #219 switched the engines: upstream duckdb-wasm is the default and `engine: haybarn` the alternative, where the references
// were built on Haybarn 2.0.1-rc3 and upstream.yaml on duckdb-wasm 1.33.1-dev57.0. That `engine` entry is the one deliberate
// difference (owner decision on #219): a comparison checks the build's entry against the lock, swaps in the raw value its
// reference embedded and hashes the rest byte for byte, so a wrong engine and any other byte change both fail. The raw
// values are the `engine` entries of builds of 2144c58 in a detached worktree (also its lock's `engines`, compact), whose
// complete #dashboard bytes hash to the references.
const HAYBARN = `{"package":"@haybarn/haybarn-wasm","version":"2.0.1-rc3","module":{"url":"https://cdn.jsdelivr.net/npm/@haybarn/haybarn-wasm@2.0.1-rc3/dist/duckdb-browser.mjs","integrity":"sha384-m0He3HsLc92eoPX3YWlX/Z9U1kDvacYy9uGfDBpYyIXV4BOrm/lyi7SFSzWsgO7e"},"worker":{"url":"https://cdn.jsdelivr.net/npm/@haybarn/haybarn-wasm@2.0.1-rc3/dist/duckdb-browser-base.worker.js","integrity":"sha384-9VsIVFA1qLAyFhWACWFqF4tT8oTH/brUKaJr/L2C5YdmXLlPmYzRPNX8CxJcA1T/"},"wasm":{"url":"https://cdn.jsdelivr.net/npm/@haybarn/haybarn-wasm@2.0.1-rc3/dist/duckdb-base.wasm","integrity":"sha384-Gef4RBP5AMajsFulzK2tM4VWmtGKXVUMuxbfGcdnW/+Ppqvtp3FywK8ncbn8PSnu"},"extensions":{"parquet":{"url":"https://haybarn-extensions.query.farm/core/v2.0.1/wasm_eh/parquet.duckdb_extension.wasm","integrity":"sha384-ZTl7Jhng5Mz9kh81v0Uas98Bpb0QFtGfQPxQnQge1ykwxgyScbwIZeKvUmXUI+xa","note":"The engine reads Parquet through this extension, which its worker would otherwise download at the first query. The page supplies the pinned copy (assets/renderer.js); an offline build inlines it. It must stay the URL the engine's own getExtensionUrl reports."}}}`;
const UPSTREAM = `{"package":"@duckdb/duckdb-wasm","version":"1.33.1-dev57.0","module":{"url":"https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-browser.mjs","integrity":"sha384-RF03w8tOAjB/EQNjGGUEKpOIypX5Zxl4HqZZFRA1ji5N0Uf+HMhcy2iUF5a+c73k"},"worker":{"url":"https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-browser-eh.worker.js","integrity":"sha384-616ymE4xmFpn8c7NJx5YCDbQBvj6bc2GNXzyHXAzpLKY67eSN+ny6C7NpivVDaJN"},"wasm":{"url":"https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm","integrity":"sha384-hx7/cUA4WjZ97FbdvatGLCDFALBPaJCD5SVBRElBsqfOQI+z/MtkWq69oZLd7C/M"}}`;
// [SHA-256 of the reference's #dashboard bytes, the raw `engine` value it embedded]
const references = {
  "fixtures/hand/dashboard.yaml": ["ae7b82e22690ebf1dd4f7aa7df0e1b4854a30c3ab69ebc4989e3e5a033c6e8bf", HAYBARN],
  "fixtures/hand/acceptance.yaml": ["95260c9891cd3983d90e6217f216eee825376fa58cab62c50e44cd60994c9b8a", HAYBARN],
  "fixtures/hand/pivot-table.yaml": ["139c92b4c3fffb1f4aa22b1c12989cedcef6605481b50c731424a8ed1daa0e79", HAYBARN],
  "fixtures/hand/presets.yaml": ["157e48f6c214dc3da3720d9d80fec7387e277150a4a88e6b09f60bf7c83009d4", HAYBARN],
  "fixtures/hand/upstream.yaml": ["804def18753da954ab1bce67e3985667592b3dcd47710fba1748d65a1eb19566", UPSTREAM],
  "fixtures/hand/sections.yaml": ["fbe426c35dcfd2230bef682fcbe45ea94c9f0acb0fdb0058a41648b453ed620b", HAYBARN],
  "fixtures/formats/dashboard.yaml": ["5e5048e5316b070aac34bb9c4bc1c4ae8f3edaae766cdab8f1dfdb05b365c172", HAYBARN],
  "fixtures/volume/dashboard.yaml": ["6ce0cd4b9810292aa384e26ab8bd31dad4f103f2dab5d2fcc679f01842b6a4d9", HAYBARN],
};
// A config the switch renamed: [its identity in the references, the engine it pins now]. Any other config is itself, on the default engine.
const RENAMED = { "fixtures/hand/haybarn.yaml": ["fixtures/hand/upstream.yaml", "haybarn"] };
const of = config => RENAMED[config] ?? [config, "duckdb-wasm"];
const lock = JSON.parse(fs.readFileSync(new URL("../src/featherbi/assets/vendor.lock.json", import.meta.url), "utf8"));

// The raw `engine` value, the first key of the compact #dashboard JSON: from its `{` to its matching `}`, strings skipped.
function engineEntry(data) {
  expect(data.startsWith('{"engine":{'), "the #dashboard JSON opens with its engine entry").toBe(true);
  let depth = 0;
  for (let i = '{"engine":'.length; ; i++) {
    if (data[i] === '"') while (data[++i] !== '"') i += data[i] === "\\" ? 1 : 0;
    else if (data[i] === "{" || data[i] === "[") depth++;
    else if (data[i] === "}" || data[i] === "]") if (--depth === 0) return data.slice('{"engine":'.length, i + 1);
  }
}

// The #dashboard bytes of a build of `config` with the `engine` entry checked against the lock's and swapped for its reference's.
export function withReferenceEngine(data, config) {
  const [identity, engine] = of(config);
  const [, historical] = references[identity] ?? [];
  expect(historical, `reference for ${identity}`).toBeTruthy();
  const built = engineEntry(data);
  expect(JSON.parse(built), `the engine entry is the lock's ${engine}`).toEqual(lock.engines[engine]);
  return data.replace(built, () => historical);
}

export function samePage(file, config) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-same-"));
  try {
    const out = path.join(tmp, "after.html");
    execFileSync(cliCommand, cliArgs(["build", file, "--out", out]), { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe" });
    const html = fs.readFileSync(out, "utf8");
    const data = html.match(/<script type="application\/json" id="dashboard">(.*?)<\/script>/s)[1];
    const swapped = withReferenceEngine(data, config);
    expect(createHash("sha256").update(swapped, "utf8").digest("hex"), "the #dashboard data is byte-identical").toBe(references[of(config)[0]][0]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
