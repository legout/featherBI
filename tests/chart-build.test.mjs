import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("Vega data in the authored spec is rejected naming the tile", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-error-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Bad vega
name: bad-vega
sources:
  sales: {read: "read_parquet('sales.parquet')"}
dims:
  region: {col: region}
tiles:
  - type: vega
    id: bad
    title: Bad vega
    sql: "SELECT region AS r FROM sales WHERE {{filters:sales}}"
    spec:
      data: {values: []}
      mark: bar
      encoding: {x: {field: r, type: nominal}}
`);
    assert.throws(
      () => execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "x.html")]), { cwd: dir, stdio: "pipe" }),
      /tile "bad"[\s\S]*`spec` must not set `data`/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Vega select role missing from the encoding is rejected", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vega-select-error-"));
  try {
    fs.copyFileSync(path.join(root, "examples/selection", "make.sql"), path.join(dir, "make.sql"));
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(dir, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Bad select
name: bad-select
sources:
  orders: {read: "read_parquet('orders.parquet')"}
dims:
  channel: {col: channel}
tiles:
  - type: vega
    id: bad
    title: Bad select
    select: {color: channel}
    sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
    spec:
      mark: bar
      encoding: {x: {field: channel, type: nominal}, y: {field: revenue, type: quantitative}}
`);
    assert.throws(
      () => execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "x.html")]), { cwd: dir, stdio: "pipe" }),
      /tile "bad"[\s\S]*role "color": the spec has no `color` encoding with a `field`/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a free ECharts bind column missing from the result stops the build", () => {
  const example = path.join(root, "examples/free-echarts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-echarts-bad-"));
  try {
    execFileSync("duckdb", ["-no-agent"], { cwd: dir, input: fs.readFileSync(path.join(example, "make.sql")), stdio: ["pipe", "pipe", "pipe"] });
    fs.writeFileSync(path.join(dir, "dashboard.yaml"), fs.readFileSync(path.join(example, "dashboard.yaml"), "utf8").replace("y: revenue}\n  # A click", "y: total}\n  # A click"));
    let failure;
    try { execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml", "--out", path.join(dir, "o.html")]), { cwd: dir, stdio: "pipe" }); }
    catch (error) { failure = error; }
    assert.ok(failure);
    assert.match(String(failure.stderr), /missing result column "total"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
