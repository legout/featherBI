// Issue #359: a lakehouse table is read at its current version. tests/sources.spec.mjs already builds every local format
// (Delta, Iceberg and DuckLake included) from fixtures/formats; this adds the case a folder of Parquet files would get
// wrong. The Delta table is written in the test from the hand fixture (fixtures/hand/sales.parquet: 12 rows, revenue
// 2,260.50; EU 6 rows, 850.00), built with the real CLI, and the page's embedded snapshot is read back. Needs the
// network once for `INSTALL delta`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sales = path.join(root, "fixtures/hand/sales.parquet");
const python = (cwd, script) => spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script], { cwd, encoding: "utf8" });
const cli = (cwd, ...args) => spawnSync("uv", ["run", "--locked", "--project", root, "featherbi", ...args], { cwd, encoding: "utf8" });
const ok = r => assert.equal(r.status, 0, `${r.error || ""}\n${r.stdout}\n${r.stderr}`);

// The snapshot the page embeds for `sales`, as count and revenue, read back with DuckDB.
function snapshot(cwd, html) {
  const page = fs.readFileSync(path.join(cwd, html), "utf8");
  const data = JSON.parse(page.match(/<script type="application\/json" id="dashboard">([\s\S]*?)<\/script>/)[1]);
  const url = data.snapshots.sales;
  fs.writeFileSync(path.join(cwd, "snapshot.parquet"), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  const r = python(cwd, "import duckdb; print(*duckdb.sql(\"SELECT count(*), sum(revenue) FROM 'snapshot.parquet'\").fetchall()[0])");
  ok(r);
  return r.stdout.trim();
}
function build(cwd, source) {
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), `title: Lake
name: lake
sources:
  sales:
${source}
dims:
  region: {col: region}
tiles:
  - type: kpi
    title: Revenue
    format: currency
    sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}"
`);
  ok(cli(cwd, "build", "dashboard.yaml", "--out", "lake.html"));
  return snapshot(cwd, "lake.html");
}
function inTmp(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lakehouse-"));
  try { fn(tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// A Delta table is its log, not its folder: after a commit that adds a file of EU rows and removes the first file, the
// snapshot is the table's current version (6 EU rows, 850.00), although both Parquet files are still in the folder.
test("a Delta table builds as a snapshot source at its current version (delta_scan)", () => inTmp(tmp => {
  ok(python(tmp, `import duckdb, glob, json, os, time
c = duckdb.connect(); c.execute("INSTALL delta; LOAD delta")
c.execute("COPY (SELECT * FROM read_parquet('${sales}')) TO 'sales_delta' (FORMAT delta)")
first = os.path.basename(glob.glob("sales_delta/*.parquet")[0])
c.execute("COPY (SELECT * FROM read_parquet('${sales}') WHERE region = 'EU') TO 'sales_delta/eu.parquet' (FORMAT parquet)")
now = int(time.time() * 1000)
with open("sales_delta/_delta_log/00000000000000000001.json", "w") as f:
    f.write(json.dumps({"commitInfo": {"timestamp": now, "operation": "WRITE"}}) + "\\n")
    f.write(json.dumps({"add": {"path": "eu.parquet", "partitionValues": {}, "size": os.path.getsize("sales_delta/eu.parquet"), "modificationTime": now, "dataChange": True}}) + "\\n")
    f.write(json.dumps({"remove": {"path": first, "deletionTimestamp": now, "dataChange": True}}) + "\\n")
print(*c.execute("SELECT count(*), sum(revenue) FROM delta_scan('sales_delta')").fetchone())`));
  assert.equal(fs.readdirSync(path.join(tmp, "sales_delta")).filter(f => f.endsWith(".parquet")).length, 2);
  assert.equal(build(tmp, `    read: "delta_scan('sales_delta')"`), "6 850.00");
}));
