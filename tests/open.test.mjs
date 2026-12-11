// Openable sources at the build (spec 0015 §1–2, plan 0015 T1): the page carries the openable sources'
// read, combine and contract while an ordinary source's SQL never reaches it; start: empty embeds the
// contract's columns with no rows; the combined sample snapshot equals the hand-computed totals in
// fixtures/open/README.md (the oracle, worked out on paper there, never a query result); the build stays
// byte-identical across two runs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "fixtures", "open");
const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
const totals = re => readme.match(re).slice(1, 3).map(Number);

const build = out => spawnSync(cliCommand, cliArgs(["build", "fixtures/open/dashboard.yaml", "--out", out]), { cwd: root, encoding: "utf8" });
// The embedded snapshot of one source, decoded from its data: URL.
const embedded = (html, source) => Buffer.from(html.match(new RegExp(`"${source}":"data:application/octet-stream;base64,([^"]+)"`))[1], "base64");
const ask = (sql, cwd) => JSON.parse(execFileSync("duckdb", ["-no-agent", "-json", "-c", sql], { encoding: "utf8", cwd }))[0];
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test("the page carries the openable sources' read, combine and contract, not the ordinary source's SQL", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-leak-"));
  try {
    const out = path.join(tmp, "ofendaten.html");
    const r = build(out);
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(out, "utf8");
    assert.ok(html.includes("read_xlsx({{file}}"), "the workbook read travels");
    assert.ok(html.includes("read_csv({{file}}"), "the csv read travels");
    assert.ok(html.includes("SELECT DISTINCT * FROM {{rows}}"), "the combine travels");
    assert.ok(html.includes('{"name":"datum","type":"DATE"}'), "the contract travels");
    assert.ok(!html.includes("'O1' AS ofen"), "the ordinary source's SQL stays on the author's machine");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("start: empty embeds the contract's columns with no rows", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-empty-"));
  try {
    fs.cpSync(dir, tmp, { recursive: true });
    const config = path.join(tmp, "dashboard.yaml");
    fs.writeFileSync(config, fs.readFileSync(config, "utf8").replaceAll("start: sample", "start: empty"));
    const out = path.join(tmp, "ofendaten.html");
    const r = spawnSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", out]), { cwd: tmp, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr); // the tiles were still checked against the full sample
    const html = fs.readFileSync(out, "utf8");
    for (const source of ["ofen", "wochen"]) {
      fs.writeFileSync(path.join(tmp, `${source}.parquet`), embedded(html, source));
      assert.equal(ask(`SELECT count(*)::INT AS n FROM read_parquet('${source}.parquet')`, tmp).n, 0, source);
    }
    assert.deepEqual(
      ask("SELECT list(column_name) AS cols FROM (DESCRIBE SELECT * FROM read_parquet('ofen.parquet'))", tmp).cols,
      ["datum", "ofen", "schicht", "gas_m3", "__row"],
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("the combined sample snapshot equals the README's hand-computed totals", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-totals-"));
  try {
    const out = path.join(tmp, "ofendaten.html");
    const r = build(out);
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(out, "utf8");
    const expected = [
      ["ofen", /combined workbooks, deduped: (\d+) rows, ([\d.]+)/],
      ["wochen", /combined CSVs, deduped: (\d+) rows, ([\d.]+)/],
    ];
    for (const [source, re] of expected) {
      fs.writeFileSync(path.join(tmp, `${source}.parquet`), embedded(html, source));
      const got = ask(`SELECT count(*)::INT AS n, sum(gas_m3) AS s FROM read_parquet('${source}.parquet')`, tmp);
      assert.deepEqual([got.n, got.s], totals(re), source);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a glob sample without combine stacks the raw rows in file order", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-glob-"));
  try {
    // A glob (a string, not a list) matches weeks 30–32; without `combine` the stack keeps every row,
    // including the one week 32 repeats from week 31. Expected from the README's per-file lines:
    // 3 + 3 + 4 = 10 rows, 330.0 + 360.0 + 460.0 = 1150.0.
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), `title: Glob
name: glob
sources:
  wochen:
    open: {sample: "${dir}/week_2026_3*.csv", start: sample}
    read: "read_csv({{file}})"
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM wochen"}
`);
    const out = path.join(tmp, "glob.html");
    const r = spawnSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", out]), { cwd: tmp, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    fs.writeFileSync(path.join(tmp, "wochen.parquet"), embedded(fs.readFileSync(out, "utf8"), "wochen"));
    const got = ask("SELECT count(*)::INT AS n, sum(gas_m3) AS s FROM read_parquet('wochen.parquet')", tmp);
    assert.deepEqual([got.n, got.s], [3 + 3 + 4, 330.0 + 360.0 + 460.0]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("two consecutive builds with an openable source are byte-identical", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "open-determinism-"));
  try {
    const a = path.join(tmp, "a.html");
    const b = path.join(tmp, "b.html");
    for (const out of [a, b]) {
      const r = build(out);
      assert.equal(r.status, 0, r.stderr);
    }
    assert.equal(sha256(a), sha256(b));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
