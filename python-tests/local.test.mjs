// Python CLI checks, run in CI by `npm run test:python`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const formats = path.join(root, "fixtures/formats");
const run = (cwd, ...args) => {
  assert.ok(fs.existsSync(path.join(root, "pyproject.toml")), "Python candidate project is missing; do not fall back to a PATH executable");
  return spawnSync("uv", ["run", "--locked", "--project", root, "featherbi", ...args], { cwd, encoding: "utf8" });
};
const ok = r => assert.equal(r.status, 0, `${r.error || ""}\n${r.stdout}\n${r.stderr}`);

// Spec 0018 §1 / plan 0018 T1a: the build (filters.py) and the page (filters.mjs) expand the same SQL with parameters to
// the same statement and the same parameter list, filter values and parameters numbered together in text order.
test("filters.py and filters.mjs expand {{param:…}} with the filters alike", async () => {
  const { expand } = await import(new URL("../src/featherbi/assets/filters.mjs", import.meta.url));
  const dims = { region: { col: "region" } };
  const tableColumns = { sales: ["order_date", "region", "revenue"] };
  const params = { growth: { type: "number", default: 10 }, scenario: { type: "choice", options: ["base", "best"], default: "base" } };
  const cases = [
    ["SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) FROM sales WHERE {{filters:sales}}", { dims: { region: ["EU", "US"] }, from: null, to: null }, { growth: 20 }],
    ["SELECT {{ param: scenario }}, {{param:growth}} + {{param:growth}} WHERE {{filters:sales}}", { dims: {}, from: null, to: null }, {}],
    ["SELECT {{param:scenario}}", { dims: {}, from: null, to: null }, { scenario: "x'; DROP TABLE sales; --" }],
    // #449: a placeholder inside a comment is left as text, on both sides alike.
    ["-- {{param:growth}} {{filters:nope}}\nSELECT {{param:growth}} /* a /* {{bogus}} */ {{filters:sales}} */ FROM sales WHERE {{filters:sales}} -- {{param:nope}}", { dims: { region: ["EU"] }, from: null, to: null }, { growth: 20 }],
    ["SELECT '-- {{param:growth}}', \"/* {{param:growth}}\", $$ -- {{param:growth}} $$, $t$ /* $$ {{param:growth}} $t$ -- {{param:growth}}", { dims: {}, from: null, to: null }, {}],
    ["SELECT 'it''s -- {{param:growth}}' /* {{param:growth}}", { dims: {}, from: null, to: null }, {}],
  ];
  const script = `import json, sys
from featherbi.filters import expand
for sql, state, values in json.load(sys.stdin):
    x, params = expand(sql, state, ${JSON.stringify(dims).replaceAll('"', "'")}, None, ${JSON.stringify(tableColumns).replaceAll('"', "'")}, parameters={"params": json.loads(sys.argv[1]), "values": values})
    print(json.dumps([x, params]))`;
  const r = spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script, JSON.stringify(params)], { input: JSON.stringify(cases), encoding: "utf8" });
  ok(r);
  const python = r.stdout.trim().split("\n").map(line => JSON.parse(line));
  const js = cases.map(([sql, state, values]) => { const x = expand(sql, state, dims, null, tableColumns, [], {}, { params, values }); return [x.sql, x.params]; });
  assert.deepEqual(python, js);
  assert.deepEqual(js[3], ['-- {{param:growth}} {{filters:nope}}\nSELECT $1 /* a /* {{bogus}} */ {{filters:sales}} */ FROM sales WHERE "region" = $2 -- {{param:nope}}', [20, "EU"]]);
  assert.deepEqual(js[4], ["SELECT '-- $1', \"/* $2\", $$ -- $3 $$, $t$ /* $$ $4 $t$ -- {{param:growth}}", [10, 10, 10, 10]]);
  assert.deepEqual(js[0], ['SELECT SUM(revenue) * (1 + $1 / 100.0) FROM sales WHERE "region" IN ($2, $3)', [20, "EU", "US"]]);
});

test("Unicode placeholder alias is rejected with a tile diagnostic before output", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-placeholder-"));
  try {
    const config = {
      title: "Alias", sources: { sales: { read: "(SELECT 1 AS amount)" } },
      tiles: [{ id: "t1", type: "kpi", sql: "SELECT SUM(café.amount) AS value FROM sales AS café WHERE {{filters:sales AS café}}" }],
    };
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const result = run(tmp, "build", "dashboard.yaml", "--out", "result.html");
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /tile.*t1/is);
    assert.match(result.stderr, /placeholder/i);
    assert.equal(fs.existsSync(path.join(tmp, "result.html")), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

for (const [name, tile] of [
  ["integral decimal format", '{"id":"t1","type":"kpi","format":{"decimals":2.0},"sql":"SELECT 1 AS value"}'],
  ["array preset", '{"id":"t1","type":"echarts","preset":["bar"],"sql":"SELECT 1 AS x, 1 AS y"}'],
]) {
  test(`${name} accepted by baseline builds`, () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-config-"));
    try {
      fs.writeFileSync(path.join(tmp, "dashboard.yaml"), `{"title":"Valid","sources":{"sales":{"read":"(SELECT 1 AS amount)"}},"tiles":[${tile}]}`);
      ok(run(tmp, "build", "dashboard.yaml", "--out", "result.html"));
      assert.equal(fs.existsSync(path.join(tmp, "result.html")), true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
}

test("Python CLI exposes help and a version", () => {
  const help = run(os.tmpdir(), "--help");
  ok(help);
  assert.match(help.stdout, /\bprofile\b/);
  assert.match(help.stdout, /\bbuild\b/);
  const version = run(os.tmpdir(), "--version");
  ok(version);
  assert.match(version.stdout, /\d+\.\d+\.\d+/);
});

test("profile returns the known CSV and Excel schemas, count and samples", () => {
  const r = run(formats, "profile", "read_csv('items.csv')", "read_xlsx('items.xlsx')");
  ok(r);
  const profiles = JSON.parse(r.stdout);
  assert.equal(profiles.length, 2);
  for (const p of profiles) {
    assert.equal(p.count, 5);
    assert.deepEqual(p.schema.map(c => c.name), ["id", "name", "amount"]);
    assert.deepEqual([...p.samples.id].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
    assert.deepEqual([...p.samples.name].sort(), ["a", "b", "c", "d", "e"]);
  }
  assert.deepEqual(profiles.map(p => p.schema.map(c => c.type)), [
    ["BIGINT", "VARCHAR", "DOUBLE"], ["DOUBLE", "VARCHAR", "DOUBLE"],
  ]);
});

test("profile preserves documented statistics and BIGINT JSON values", () => {
  const hand = run(path.join(root, "fixtures/hand"), "profile", "sales.parquet");
  ok(hand);
  const [p] = JSON.parse(hand.stdout);
  const col = name => p.schema.find(c => c.name === name);
  assert.equal(p.count, 12);
  assert.deepEqual([col("revenue").min, col("revenue").max, col("revenue").nulls, col("revenue").distinct], ["100.00", "270.00", 0, 12]);
  assert.deepEqual(col("region").top, [{ value: "EU", count: 6 }, { value: "US", count: 6 }]);
  assert.deepEqual([col("order_date").min, col("order_date").max, col("order_date").step], ["2025-01-05", "2025-03-25", "10 days"]);
});

test("profile preserves unsafe BIGINT bounds", () => {
  const big = run(os.tmpdir(), "profile", "(SELECT 9007199254740993::BIGINT AS b UNION ALL SELECT 9007199254740995::BIGINT)");
  ok(big);
  const b = JSON.parse(big.stdout)[0].schema[0];
  assert.deepEqual([b.min, b.max].map(String), ["9007199254740993", "9007199254740995"]);

  const sample = run(os.tmpdir(), "profile", "(SELECT 9223372036854775807::BIGINT AS b)");
  ok(sample);
  assert.deepEqual(JSON.parse(sample.stdout)[0].samples.b, [9223372036854776000]);
});

test("snapshot SQL succeeds but a readable external CSV is denied before output", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "python-validation-"));
  try {
    fs.copyFileSync(path.join(formats, "items.csv"), path.join(tmp, "items.csv"));
    // Prove the external file is present and readable as CSV, not just missing or malformed.
    const count = execFileSync("duckdb", ["-no-agent", "-csv", "-noheader", "-c", "SELECT count(*) FROM read_csv('items.csv')"], { cwd: tmp, encoding: "utf8" });
    assert.equal(count.trim(), "5");
    const config = {
      title: "Validation", name: "validation",
      sources: { items: { read: "read_csv('items.csv')" } },
      tiles: [{ id: "t1", type: "kpi", title: "Total", sql: "SELECT SUM(amount) AS value FROM items" }],
    };
    const file = path.join(tmp, "dashboard.yaml");
    fs.writeFileSync(file, JSON.stringify(config));
    const valid = run(tmp, "build", file, "--out", "valid.html");
    ok(valid);
    assert.equal(fs.existsSync(path.join(tmp, "valid.html")), true);

    const external = path.join(tmp, "items.csv").replaceAll("'", "''");
    config.tiles[0].sql = `SELECT count(*) AS value FROM read_csv('${external}')`;
    fs.writeFileSync(file, JSON.stringify(config));
    const rejected = run(tmp, "build", file, "--out", "rejected.html");
    assert.equal(rejected.status, 1, `${rejected.error || ""}\n${rejected.stdout}\n${rejected.stderr}`);
    assert.match(rejected.stderr, /tile.*t1/is);
    assert.match(rejected.stderr, /disabled|permission|external/i);
    assert.equal(fs.existsSync(path.join(tmp, "rejected.html")), false);
    const before = fs.readFileSync(path.join(tmp, "valid.html"));
    const overwrite = run(tmp, "build", file, "--out", "valid.html");
    assert.equal(overwrite.status, 1, `${overwrite.stdout}\n${overwrite.stderr}`);
    assert.match(overwrite.stderr, /tile.*t1/is);
    assert.deepEqual(fs.readFileSync(path.join(tmp, "valid.html")), before);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
