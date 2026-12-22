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

// Proposed test seam, not a public API: extend buildTableQuery with search
// {text, columns} and filters [{column, type, op, value}], including two-element
// arrays for between/in. All generated values must be bound before pagination.
const localQuery = async ({ search, filters = [] }) => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  return buildTableQuery({ sql: 'SELECT 1 AS "a""b", 2 AS n', search, filters, limit: 25, offset: 0 });
};

test("search binds escaped literal wildcards and quoted visible identifiers", async () => {
  const r = await localQuery({ search: { text: "a%_\\b' OR 1=1 --", columns: ['a"b', "n"] } });
  assert.match(r.sql, /CAST\s*\(\s*"a""b"\s+AS\s+VARCHAR\s*\)\s+ILIKE\s+\$\d+\s+ESCAPE/i);
  assert.match(r.sql, /CAST\s*\(\s*"n"\s+AS\s+VARCHAR\s*\)\s+ILIKE/i);
  assert.doesNotMatch(r.sql, /OR 1=1/);
  assert.ok(r.params.includes("%a\\%\\_\\\\b' OR 1=1 --%"));
});

for (const { type, op, value, pattern, bound } of [
  { type: "text", op: "contains", value: "a%_\\b", pattern: /ILIKE/i, bound: "%a\\%\\_\\\\b%" },
  { type: "text", op: "not contains", value: "abc", pattern: /NOT\s+ILIKE/i, bound: "%abc%" },
  { type: "text", op: "starts with", value: "abc", pattern: /ILIKE/i, bound: "abc%" },
  { type: "text", op: "equals", value: "O'Reilly", pattern: /=\s*\$\d+/, bound: "O'Reilly" },
  ...["=", ">", ">=", "<", "<="].map(op => ({ type: "numeric", op, value: 150, pattern: new RegExp(op.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\$\\d+"), bound: 150 })),
  { type: "date", op: "before", value: "2025-02-01", pattern: /<\s*\$\d+/, bound: "2025-02-01" },
  { type: "timestamp", op: "after", value: "2025-02-01T12:00:00", pattern: />\s*\$\d+/, bound: "2025-02-01T12:00:00" },
  { type: "boolean", op: "is true", value: true, pattern: /(?:=\s*\$\d+|IS\s+TRUE)/i },
  { type: "boolean", op: "is false", value: false, pattern: /(?:=\s*\$\d+|IS\s+FALSE)/i },
  { type: "text", op: "is null", pattern: /IS\s+NULL/i },
  { type: "numeric", op: "is not null", pattern: /IS\s+NOT\s+NULL/i },
]) {
  test(`local ${type} ${op} uses a quoted column and bound value`, async () => {
    const r = await localQuery({ filters: [{ column: 'a"b', type, op, value }] });
    assert.match(r.sql, /"a""b"/);
    assert.match(r.sql, pattern);
    if (bound !== undefined) assert.ok(r.params.includes(bound), JSON.stringify(r.params));
    if (typeof value === "string") assert.ok(!r.sql.includes(value));
  });
}

test("between preserves exact bigint digits; open endpoints and multi-value IN bind separately", async () => {
  for (const [type, value] of [["numeric", ["9007199254740992", "9007199254740993"]], ["date", ["2025-01-01", "2025-02-01"]], ["timestamp", ["2025-01-01T00:00:00", "2025-02-01T00:00:00"]]]) {
    const r = await localQuery({ filters: [{ column: "n", type, op: "between", value }] });
    for (const endpoint of value) assert.ok(r.params.includes(endpoint));
    assert.match(r.sql, /BETWEEN|>=/i);
  }
  for (const [value, pattern] of [[[150, null], />=\s*\$\d+/], [[null, 220], /<=\s*\$\d+/]]) {
    const r = await localQuery({ filters: [{ column: "n", type: "numeric", op: "between", value }] });
    assert.match(r.sql, pattern);
    assert.ok(r.params.includes(value.find(x => x !== null)));
  }
  const r = await localQuery({ filters: [{ column: 'a"b', type: "text", op: "in", value: ["EU", "O'Reilly"] }] });
  assert.match(r.sql, /IN\s*\(\s*\$\d+\s*,\s*\$\d+\s*\)/i);
  assert.ok(r.params.includes("EU") && r.params.includes("O'Reilly"));
  assert.doesNotMatch(r.sql, /O'Reilly/);
});
