// Spec 0021 T2: Tabulator must not be shipped after table tiles are unified.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
test("table tile assets no longer reference Tabulator", () => {
  for (const file of ["src/featherbi/assets/vendor.lock.json", "src/featherbi/assets.py", "src/featherbi/render.py", "src/featherbi/assets/renderer.js", "tools/app.css", "src/featherbi/assets/app.css"]) {
    assert.equal(/tabulator/i.test(read(file)), false, file);
  }
});

// Minimal pure test seam: buildTableQuery({ sql, sorting, snapshot, limit, offset }) returns { sql, params }.
// The production module may keep its other internals private.
test("wraps ordered WITH queries and quotes multi-sort identifiers", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const result = buildTableQuery({
    sql: 'WITH input AS (SELECT 1 AS "a""b", 2 AS score, 0 AS "__row") SELECT * FROM input ORDER BY score;',
    sorting: [{ id: 'a"b', desc: false }, { id: "score", desc: true }],
    snapshot: true, limit: 5, offset: 10,
  });
  assert.match(result.sql, /WITH\s+input[\s\S]*ORDER BY\s+score\s*\)/i);
  assert.doesNotMatch(result.sql, /score\s*;\s*\)/i);
  assert.match(result.sql, /ORDER BY\s+"a""b"\s+ASC\s+NULLS LAST\s*,\s*"score"\s+DESC\s+NULLS LAST\s*,\s*"__row"\s+ASC/i);
  assert.match(result.sql, /LIMIT\s+\$\d+\s+OFFSET\s+\$\d+/i);
  assert.deepEqual(result.params.slice(-2), [5, 10]);
});

test("live and sql tables never sort by snapshot-only __row", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const result = buildTableQuery({ sql: 'SELECT "id" FROM "live sales"', sorting: [{ id: "id", desc: false }], snapshot: false, limit: 25, offset: 0 });
  assert.match(result.sql, /"id"\s+ASC\s+NULLS LAST/i);
  assert.doesNotMatch(result.sql, /__row/i);
});
