// Spec 0021 T2 and T6: Tabulator and Grid.js must not be shipped after tables are unified.
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
test("table assets no longer reference Tabulator or Grid.js", () => {
  for (const file of ["src/featherbi/assets/vendor.lock.json", "src/featherbi/assets.py", "src/featherbi/render.py", "src/featherbi/assets/renderer.js", "tools/app.css", "src/featherbi/assets/app.css"]) {
    assert.equal(/tabulator|grid\.?js/i.test(read(file)), false, file);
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
  { type: "date", op: "after", value: "2025-02-01", pattern: />\s*\$\d+/, bound: "2025-02-01" },
  { type: "timestamp", op: "before", value: "2025-02-01T12:00:00", pattern: /<\s*\$\d+/, bound: "2025-02-01T12:00:00" },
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

// Execute the generated query with DuckDB's actual parameter binding. The fixture
// includes nulls, literal wildcard characters, and adjacent unsafe BIGINTs.
const semanticBase = `SELECT * FROM (VALUES
  (1, 'Alpha', 10::BIGINT, DATE '2025-01-01', TIMESTAMP '2025-01-01 12:00:00', true),
  (2, 'a%_x', 20::BIGINT, DATE '2025-02-01', TIMESTAMP '2025-02-01 12:00:00', false),
  (3, 'Beta', 9007199254740992::BIGINT, DATE '2025-03-01', TIMESTAMP '2025-03-01 12:00:00', NULL),
  (4, NULL, 9007199254740993::BIGINT, NULL, NULL, true)
) AS t(id, txt, num, day, moment, flag)`;
const execute = result => JSON.parse(execFileSync("uv", ["run", "--locked", "python", "-c", [
  "import sys,json,duckdb",
  "q=json.load(sys.stdin)",
  "print(json.dumps([r[0] for r in duckdb.connect().execute(q['sql'],q['params']).fetchall()]))",
].join(";")], { input: JSON.stringify(result), encoding: "utf8", timeout: 30000 }));

for (const [type, column, op, value, expected] of [
  ["text", "txt", "contains", "%_", [2]],
  ["text", "txt", "not contains", "a", []],
  ["text", "txt", "starts with", "Al", [1]],
  ["text", "txt", "equals", "Beta", [3]],
  ["text", "txt", "in", ["Alpha", "Beta"], [1, 3]],
  ["numeric", "num", "=", 20, [2]],
  ["numeric", "num", ">", 20, [3, 4]],
  ["numeric", "num", ">=", 20, [2, 3, 4]],
  ["numeric", "num", "<", 20, [1]],
  ["numeric", "num", "<=", 20, [1, 2]],
  ["numeric", "num", "between", [10, 20], [1, 2]],
  ["numeric", "num", "between", [null, 10], [1]],
  ["numeric", "num", "between", ["9007199254740993", null], [4]],
  ["date", "day", "before", "2025-02-01", [1]],
  ["date", "day", "after", "2025-02-01", [3]],
  ["date", "day", "between", ["2025-01-01", "2025-02-01"], [1, 2]],
  ["date", "day", "is null", undefined, [4]],
  ["date", "day", "is not null", undefined, [1, 2, 3]],
  ["timestamp", "moment", "before", "2025-02-01", [1]],
  ["timestamp", "moment", "after", "2025-02-02", [3]],
  ["timestamp", "moment", "between", ["2025-01-01", "2025-02-02"], [1, 2]],
  ["timestamp", "moment", "is null", undefined, [4]],
  ["timestamp", "moment", "is not null", undefined, [1, 2, 3]],
  ["boolean", "flag", "is true", true, [1, 4]],
  ["boolean", "flag", "is false", false, [2]],
  ["boolean", "flag", "is null", undefined, [3]],
]) {
  test(`DuckDB semantics ${type} ${op} ${JSON.stringify(value)}`, async () => {
    const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
    const result = buildTableQuery({ sql: semanticBase, filters: [{ column, type, op, value }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 });
    assert.deepEqual(execute(result), expected);
  });
}

for (const [type, value] of [["numeric", ["9007199254740992", "9007199254740993"]], ["date", ["2025-01-01", "2025-02-01"]], ["timestamp", ["2025-01-01T00:00:00", "2025-02-01T00:00:00"]]]) {
  test(`${type} between binds both endpoints`, async () => {
    const r = await localQuery({ filters: [{ column: "n", type, op: "between", value }] });
    for (const endpoint of value) assert.ok(r.params.includes(endpoint));
    assert.match(r.sql, /BETWEEN|>=/i);
  });
}
test("timestamp between compares exact instants without casting the column to a day", async () => {
  const value = ["2025-01-05T09:00:00", "2025-01-05T09:00:00"];
  const r = await localQuery({ filters: [{ column: "moment", type: "timestamp", op: "between", value }] });
  assert.match(r.sql, /"moment"\s*>=\s*\$1::TIMESTAMP\s+AND\s+"moment"\s*<=\s*\$2::TIMESTAMP/i);
  assert.doesNotMatch(r.sql, /CAST\s*\(\s*"moment"\s+AS\s+DATE\s*\)/i);
  assert.deepEqual(r.params.slice(0, 2), value);
});
test("timestamp between date-only endpoints includes the whole end day", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = `SELECT * FROM (VALUES
    (1, TIMESTAMP '2025-01-05 09:00:00'),
    (2, TIMESTAMP '2025-01-05 23:59:59.123456'),
    (3, TIMESTAMP '2025-01-06 00:00:00')
  ) t(id, moment)`;
  const value = ["2025-01-05", "2025-01-05"];
  const result = buildTableQuery({ sql, filters: [{ column: "moment", type: "timestamp", op: "between", value }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 });
  assert.deepEqual(execute(result), [1, 2]);
  assert.match(result.sql, /"moment"\s*>=\s*\$1::TIMESTAMP\s+AND\s+"moment"\s*<\s*\(\s*CAST\(\$2 AS DATE\)\s*\+\s*INTERVAL 1 DAY\s*\)/i);
  assert.deepEqual(result.params.slice(0, 2), value);
  const predicate = result.sql.slice(result.sql.lastIndexOf(" WHERE "));
  for (const endpoint of value) assert.equal(predicate.includes(endpoint), false);

  const openStart = buildTableQuery({ sql, filters: [{ column: "moment", type: "timestamp", op: "between", value: [null, value[1]] }], limit: 25, offset: 0 });
  assert.doesNotMatch(openStart.sql, /"moment"\s*>=/i);
  assert.match(openStart.sql, /"moment"\s*<\s*\(\s*CAST\(\$1 AS DATE\)\s*\+\s*INTERVAL 1 DAY\s*\)/i);
  assert.deepEqual(openStart.params.slice(0, 1), [value[1]]);
  const openEnd = buildTableQuery({ sql, filters: [{ column: "moment", type: "timestamp", op: "between", value: [value[0], null] }], limit: 25, offset: 0 });
  assert.match(openEnd.sql, /"moment"\s*>=\s*\$1::TIMESTAMP/i);
  assert.doesNotMatch(openEnd.sql, /"moment"\s*<=?/i);
  assert.deepEqual(openEnd.params.slice(0, 1), [value[0]]);
});
test("timestamp between full fractional endpoints compares exact instants", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = `SELECT * FROM (VALUES
    (1, TIMESTAMP '2025-01-05 09:00:00.499999'),
    (2, TIMESTAMP '2025-01-05 09:00:00.500000'),
    (3, TIMESTAMP '2025-01-05 09:00:00.500001')
  ) t(id, moment)`;
  const value = ["2025-01-05T09:00:00.500", "2025-01-05T09:00:00.500"];
  const result = buildTableQuery({ sql, filters: [{ column: "moment", type: "timestamp", op: "between", value }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 });
  assert.deepEqual(execute(result), [2]);
  assert.match(result.sql, /"moment"\s*>=\s*\$1::TIMESTAMP\s+AND\s+"moment"\s*<=\s*\$2::TIMESTAMP/i);
  assert.doesNotMatch(result.sql, /CAST\s*\(\s*\$\d+ AS DATE\s*\)|INTERVAL/i);
  assert.deepEqual(result.params.slice(0, 2), value);
  const predicate = result.sql.slice(result.sql.lastIndexOf(" WHERE "));
  for (const endpoint of value) assert.equal(predicate.includes(endpoint), false);
});
for (const [value, pattern] of [[[150, null], />=\s*\$\d+/], [[null, 220], /<=\s*\$\d+/]]) {
  test(`open numeric bound ${JSON.stringify(value)} binds its endpoint`, async () => {
    const r = await localQuery({ filters: [{ column: "n", type: "numeric", op: "between", value }] });
    assert.match(r.sql, pattern);
    assert.ok(r.params.includes(value.find(x => x !== null)));
  });
}
test("multi-value IN binds values separately", async () => {
  const r = await localQuery({ filters: [{ column: 'a"b', type: "text", op: "in", value: ["EU", "O'Reilly"] }] });
  assert.match(r.sql, /IN\s*\(\s*\$\d+\s*,\s*\$\d+\s*\)/i);
  assert.ok(r.params.includes("EU") && r.params.includes("O'Reilly"));
  assert.doesNotMatch(r.sql, /O'Reilly/);
});

// Column summaries: hand-derived values over four rows and twelve consecutive integers.
const executeRows = result => JSON.parse(execFileSync("uv", ["run", "--locked", "python", "-c", [
  "import sys,json,duckdb",
  "q=json.load(sys.stdin)",
  "print(json.dumps(duckdb.connect().execute(q['sql'],q['params']).fetchall()))",
].join(";")], { input: JSON.stringify(result), encoding: "utf8", timeout: 30000 }));

test("summary statistics execute with independent numeric, text and boolean expectations", async () => {
  const { buildSummaryQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = "SELECT * FROM (VALUES (1, 'EU', true), (2, 'EU', false), (3, 'US', NULL), (4, NULL, NULL)) t(n, label, flag)";
  assert.deepEqual(executeRows(buildSummaryQuery({ sql, column: "n", kind: "numeric", count: 4 })), [[4, 4, 0, 4, 1, 4, 2.5]]);
  assert.deepEqual(executeRows(buildSummaryQuery({ sql, column: "label", kind: "text", count: 4 })), [[4, 3, 1, 2]]);
  assert.deepEqual(executeRows(buildSummaryQuery({ sql, column: "flag", kind: "boolean", count: 4 })), [[4, 2, 2, 2, 1, 1]]);
});

test("summary source reuses bound base and local predicates", async () => {
  const { buildSummaryQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const result = buildSummaryQuery({
    sql: 'SELECT * FROM range(12) t(id) WHERE id >= $1', params: [2], count: 6,
    column: 'id"local', kind: "numeric", filters: [{ column: "id", type: "numeric", op: ">=", value: 6 }],
  });
  // The deliberately unknown quoted name proves identifier quoting without executing this shape.
  assert.match(result.sql, /"id""local"/);
  assert.deepEqual(result.params, [2, 6]);
  const executed = buildSummaryQuery({ sql: "SELECT * FROM range(12) t(id)", count: 6, column: "id", kind: "numeric", filters: [{ column: "id", type: "numeric", op: ">=", value: 6 }] });
  assert.deepEqual(executeRows(executed), [[6, 6, 0, 6, 6, 11, 8.5]]);
});

test("summary sampling starts only above 100,000 filtered rows", async () => {
  const { buildSummaryQuery, buildSummaryHistogramQuery, buildSummaryValuesQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  for (const build of [buildSummaryQuery, buildSummaryHistogramQuery, buildSummaryValuesQuery]) {
    for (const [count, sampled] of [[100000, false], [100001, true]]) {
      const result = build({ sql: "SELECT id FROM range(100001) t(id)", column: "id", kind: "numeric", count });
      assert.equal(result.sql.includes("USING SAMPLE 50000 ROWS (reservoir, 42)"), sampled);
      assert.match(result.sql, /__fb_filtered[\s\S]*__fb_summary/);
    }
  }
});

test("summary histogram has twelve hand-derived singleton bins", async () => {
  const { buildSummaryHistogramQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const result = buildSummaryHistogramQuery({ sql: "SELECT id FROM range(12) t(id)", column: "id", kind: "numeric", count: 12 });
  assert.deepEqual(executeRows(result), Array.from({ length: 12 }, (_, i) => [i, 1, i, i]));
});

// Three rows a day apart land in bins 0, 2 and 11; each column type keeps digits a millisecond Date would lose.
const STAMP_TYPES = `SELECT id, us, CAST(us AS TIMESTAMP_S) AS s, CAST(us AS TIMESTAMP_MS) AS ms, ns, CAST(us AS TIMESTAMPTZ) AS tz FROM (VALUES
  (1, TIMESTAMP '2025-01-05 09:00:00.500900', TIMESTAMP_NS '2025-01-05 09:00:00.500900123'),
  (2, TIMESTAMP '2025-01-05 15:00:00', TIMESTAMP_NS '2025-01-05 15:00:00.000000001'),
  (3, TIMESTAMP '2025-01-06 10:00:00', TIMESTAMP_NS '2025-01-06 10:00:00')
) t(id, us, ns)`;
for (const column of ["us", "s", "ms", "ns", "tz"]) {
  test(`timestamp histogram bounds of ${column} are exact text and select the rows their bin counts`, async () => {
    const { buildSummaryHistogramQuery, buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
    const histogram = buildSummaryHistogramQuery({ sql: STAMP_TYPES, column, kind: "timestamp", count: 3 });
    const bins = executeRows({ sql: `SELECT bin, n, lo_text, hi_text FROM (${histogram.sql})`, params: histogram.params });
    assert.deepEqual(bins.map(([bin, n]) => [bin, n]), [[0, 1], [2, 1], [11, 1]]);
    if (column === "us") assert.deepEqual(bins[0].slice(2), ["2025-01-05 09:00:00.5009", "2025-01-05 09:00:00.5009"]);
    if (column === "ns") assert.deepEqual(bins[0].slice(2), ["2025-01-05 09:00:00.500900123", "2025-01-05 09:00:00.500900123"]);
    for (const [i, [, , lo, hi]] of bins.entries()) {
      const result = buildTableQuery({ sql: STAMP_TYPES, filters: [{ column, type: "timestamp", op: "between", value: [lo, hi], exact: true }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 });
      assert.deepEqual(execute(result), [i + 1]);
      assert.deepEqual(result.params.slice(0, 2), [lo, hi]);
      assert.match(result.sql.slice(result.sql.lastIndexOf(" WHERE ")), new RegExp(`^ WHERE "${column}" >= \\$1 AND "${column}" <= \\$2 ORDER BY`));
    }
  });
}

test("summary text values bind their limit and quote identifiers", async () => {
  const { buildSummaryValuesQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const quoted = buildSummaryValuesQuery({ sql: "SELECT 'EU' AS \"a\"\"b\"", column: 'a"b', kind: "text", count: 1 });
  assert.match(quoted.sql, /CAST\("a""b" AS VARCHAR\)/);
  assert.equal(quoted.params.at(-1), 7);
  const result = buildSummaryValuesQuery({ sql: "SELECT * FROM (VALUES ('EU'), ('EU'), ('US'), (NULL)) t(label)", column: "label", kind: "text", count: 4 });
  assert.deepEqual(executeRows(result), [["EU", 2], ["US", 1]]);
});

// Spec 0021 §4 (T5). Hand-worked: under n >= 2 the rows are (2, 20), (3, NULL), (4, -5): sum 15, average n 3, v from -5 to 20.
test("footer aggregates every declared column in one statement under the local filters", async () => {
  const { buildFooterQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = "SELECT * FROM (VALUES (1, 10), (2, 20), (3, NULL), (4, -5)) t(n, v)";
  const filters = [{ column: "n", type: "numeric", op: ">=", value: 2 }];
  const result = buildFooterQuery({ sql, filters, footer: { v: "sum", n: "avg" }, spans: ["v"] });
  assert.equal(result.sql.match(/\bSELECT\b/g).length, 2); // the base statement and the one footer statement
  assert.deepEqual(executeRows(result), [[15, 3, -5, 20]]);
  assert.deepEqual(executeRows(buildFooterQuery({ sql, footer: { v: "count", n: "max" } })), [[3, 4]]);
  assert.match(buildFooterQuery({ sql: 'SELECT 1 AS "a""b"', footer: { 'a"b': "min" } }).sql, /MIN\("a""b"\) AS f0/);
  assert.throws(() => buildFooterQuery({ sql, footer: { v: "median); DROP TABLE t; --" } }), /unknown footer aggregation/);
});

test("only an absolute http or https URL becomes a link target", async () => {
  const { tableLink } = await import("../src/featherbi/assets/table-sql.mjs");
  for (const url of ["https://example.com", "http://example.com/a?b=1#c", "HTTPS://EXAMPLE.COM/Upper"]) assert.equal(tableLink(url), url);
  for (const text of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", " javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "//example.com", "/relative", "example.com", " https://example.com", "https://example.com x", "\u0001https://example.com", "https://", "https:example.com", "javascript://example.com/%0aalert(1)", "", null, 5]) assert.equal(tableLink(text), null, String(text));
});

test("row viewer JSON is indented token by token, so a number keeps its digits", async () => {
  const { tablePrettyJson } = await import("../src/featherbi/assets/table-sql.mjs");
  assert.equal(tablePrettyJson('{"id":9007199254740993,"tags":["a","b"],"none":{},"text":"a,b:{c} \\"q\\"","n":1.10}'), [
    "{",
    '  "id": 9007199254740993,',
    '  "tags": [',
    '    "a",',
    '    "b"',
    "  ],",
    '  "none": {},',
    '  "text": "a,b:{c} \\"q\\"",',
    '  "n": 1.10',
    "}",
  ].join("\n"));
  assert.equal(tablePrettyJson(" [ ] "), "[]");
  for (const text of ["plain", "12", '"text"', "{not json}", "[1,", "", null, 5]) assert.equal(tablePrettyJson(text), null, String(text));
});

// Spec 0021 §5 (T5, #440). A row's key is the last column of its page, whatever the columns are named. Rows 2 and 5 are
// equal in every column, and one column is named like the key once was: each row is still found alone, under the
// search (which keeps 2 to 5) and in another sort than the one it was checked in.
test("selected rows are found again by their keys: equal rows apart, under the filters and in any sort", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = "SELECT * FROM (VALUES (1, 'a x'), (2, 'b y'), (3, 'b z'), (4, 'b w'), (2, 'b y')) t(__fb_key, label)";
  const search = { text: "b", columns: ["label"] };
  const page = buildTableQuery({ sql, search, sorting: [{ id: "label", desc: true }], key: true, limit: 10, offset: 0 });
  const keyed = executeRows(page);
  assert.deepEqual(keyed.map(row => row.slice(0, 2)), [[3, "b z"], [2, "b y"], [2, "b y"], [4, "b w"]]); // the user's column is kept
  assert.equal(new Set(keyed.map(row => row.at(-1))).size, 4); // also the two equal rows have keys of their own
  // The same rows have the same keys on another page of another sort.
  const resorted = executeRows(buildTableQuery({ sql, search, sorting: [{ id: "label", desc: false }], key: true, limit: 2, offset: 2 }));
  assert.deepEqual(resorted.map(row => row[1]), ["b y", "b z"]);
  assert.equal(resorted[1].at(-1), keyed[0].at(-1));
  assert.ok([keyed[1].at(-1), keyed[2].at(-1)].includes(resorted[0].at(-1)));
  const names = ["__fb_key", "label"]; // the statement's columns
  const one = buildTableQuery({ sql, search, sorting: [{ id: "__fb_key", desc: false }], columns: ["label", "__fb_key"], keys: [keyed[1].at(-1)], names });
  assert.deepEqual(one.params.slice(-1), [keyed[1].at(-1)]); // bound, never spliced into the statement
  assert.deepEqual(executeRows(one), [["b y", 2]]); // one of the two equal rows, not both
  const two = buildTableQuery({ sql, search, sorting: [{ id: "__fb_key", desc: true }], columns: ["label", "__fb_key"], keys: [keyed[3].at(-1), keyed[0].at(-1)], names });
  assert.deepEqual(executeRows(two), [["b w", 4], ["b z", 3]]);
  assert.deepEqual(executeRows(buildTableQuery({ sql, keys: [] })), []);
  assert.deepEqual(executeRows(buildTableQuery({ sql, keys: ["' OR 1=1 --"], names })), []);
});

// #440: the checked rows of a `click:` table are the rows whose column holds one of the dimension's selected values, on
// every page. The values are named as the filter options are: the engine's text of a TIMESTAMP or TIME.
test("the rows of a dimension's selected values are found and counted over every page", async () => {
  const { buildTableQuery, buildCountQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = `SELECT * FROM (VALUES (1, TIMESTAMP '2025-01-03 04:05:06.123456', TIME '12:34:56.789', 'EU'), (2, TIMESTAMP '2025-01-03 04:05:06.123457', TIME '12:34:56.789', 'US'),
    (3, TIMESTAMP '2025-01-03 04:05:06.123456', TIME '01:02:03', 'EU'), (4, NULL, NULL, NULL)) t(id, moment, h, region)`;
  const ids = chosen => executeRows(buildTableQuery({ sql, sorting: [{ id: "id", desc: true }], columns: ["id"], chosen })).flat();
  assert.deepEqual(ids({ column: "moment", names: ["2025-01-03 04:05:06.123456"] }), [3, 1]);
  assert.deepEqual(ids({ column: "h", names: ["12:34:56.789", "01:02:03"] }), [3, 2, 1]);
  assert.deepEqual(ids({ column: "region", names: ["' OR 1=1 --"] }), []);
  assert.deepEqual(ids({ column: "region", names: [] }), []);
  const count = buildCountQuery({ sql, filters: [{ column: "id", type: "numeric", op: ">=", value: 2 }], chosen: { column: "region", names: ["EU", "US"] } });
  assert.deepEqual(count.params, [2, "EU", "US"]);
  assert.deepEqual(executeRows(count), [[3, 4, 2]]); // under the filter, without it, and the checked rows under it
});

// #440, the joint review's five values: a double holds none of them. Their extremes, the bins and a bin's filter are exact.
const DECIMALS = "SELECT * FROM (VALUES (1, 12345678901234567.8900), (2, 12345678901234567.9000), (3, 12345678901234567.9100), (4, 12345678901234567.9200), (5, 12345678901234567.9300)) t(id, amount)";
test("a large DECIMAL column has exact extremes, bins of its own values and a filter per bin", async () => {
  const { buildSummaryQuery, buildSummaryHistogramQuery, buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const stats = buildSummaryQuery({ sql: DECIMALS, column: "amount", kind: "numeric", count: 5 });
  assert.deepEqual(executeRows({ sql: `SELECT CAST(min AS VARCHAR), CAST(max AS VARCHAR) FROM (${stats.sql})`, params: stats.params }), [["12345678901234567.8900", "12345678901234567.9300"]]);
  const histogram = buildSummaryHistogramQuery({ sql: DECIMALS, column: "amount", kind: "numeric", fixed: true, count: 5 });
  const bins = executeRows({ sql: `SELECT bin, n, CAST(lo AS VARCHAR), CAST(hi AS VARCHAR) FROM (${histogram.sql})`, params: histogram.params });
  // (value - least) / (greatest - least) * 12, the last value in the last bin: 0, 3, 6, 9, 11.
  assert.deepEqual(bins, [0, 3, 6, 9, 11].map((bin, i) => [bin, 1, `12345678901234567.${89 + i}00`, `12345678901234567.${89 + i}00`]));
  for (const [i, [, , lo, hi]] of bins.entries()) {
    const result = buildTableQuery({ sql: DECIMALS, filters: [{ column: "amount", type: "numeric", op: "between", value: [lo, hi], exact: true }], limit: 25, offset: 0 });
    assert.deepEqual(execute(result), [i + 1]);
    assert.deepEqual(result.params.slice(0, 2), [lo, hi]);
  }
  // A value typed into the filter form keeps the digits a double would round away.
  for (const [op, value, expected] of [["=", "12345678901234567.91", [3]], [">", "12345678901234567.91", [4, 5]], ["between", ["12345678901234567.895", "12345678901234567.91"], [2, 3]]]) {
    assert.deepEqual(execute(buildTableQuery({ sql: DECIMALS, filters: [{ column: "amount", type: "numeric", op, value }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 })), expected, op);
  }
});

// Siblings of the DECIMAL case: an integer column's bins lie on its exact values, beyond 2^53 and at a BIGINT's ends.
test("integer histograms place values a double cannot tell apart, without overflow at the type's ends", async () => {
  const { buildSummaryHistogramQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const bins = sql => {
    const q = buildSummaryHistogramQuery({ sql, column: "v", kind: "numeric", fixed: "HUGEINT", count: 3 });
    return executeRows({ sql: `SELECT bin, n, CAST(lo AS VARCHAR), CAST(hi AS VARCHAR) FROM (${q.sql})`, params: q.params });
  };
  assert.deepEqual(bins("SELECT * FROM (VALUES (9007199254740992::BIGINT), (9007199254740993), (9007199254740994)) t(v)"), [[0, 1, "9007199254740992", "9007199254740992"], [6, 1, "9007199254740993", "9007199254740993"], [11, 1, "9007199254740994", "9007199254740994"]]);
  assert.deepEqual(bins("SELECT * FROM (VALUES ((-9223372036854775808)::BIGINT), (0), (9223372036854775807)) t(v)").map(([bin, n]) => [bin, n]), [[0, 1], [6, 1], [11, 1]]);
  assert.deepEqual(bins("SELECT * FROM (VALUES (18446744073709551615::UBIGINT), (0)) t(v)").map(([bin, n]) => [bin, n]), [[0, 1], [11, 1]]);
});

test("clipboard rows are tab-separated and quote what would break a cell", async () => {
  const { tableTsv } = await import("../src/featherbi/assets/table-sql.mjs");
  assert.equal(tableTsv([["ab\tcd\nef"]]), '"ab\tcd\nef"'); // one cell is one field (#440)
  assert.equal(tableTsv([["a", "b"], ["1", "x\ty"], ['say "hi"', "two\nlines"], ["", "9007199254740993"]]), 'a\tb\n1\t"x\ty"\n"say ""hi"""\t"two\nlines"\n\t9007199254740993');
});

// #441: the Query panel wraps the typed statement, so what follows its last token must go and nothing else.
test("statementBody drops trailing comments and semicolons, never text inside strings, identifiers or the statement", async () => {
  const { statementBody } = await import("../src/featherbi/assets/filters.mjs");
  for (const [typed, body] of [
    ["SELECT 2 AS a -- end", "SELECT 2 AS a"],
    ["SELECT 2 AS a; -- end", "SELECT 2 AS a"],
    ["SELECT 2 AS a -- end;\n", "SELECT 2 AS a"],
    ["SELECT 2 AS a /* one /* nested */ ; */ ;; ", "SELECT 2 AS a"],
    ["SELECT 1 -- first\n, 2 -- second", "SELECT 1 -- first\n, 2"],
    ["SELECT 'it''s -- not; a comment'", "SELECT 'it''s -- not; a comment'"],
    ['SELECT 1 AS "a -- ""b"; --', 'SELECT 1 AS "a -- ""b"'],
    ["SELECT $$ -- ; $$ AS a, $t$ /* $t$ AS b; /* done */", "SELECT $$ -- ; $$ AS a, $t$ /* $t$ AS b"],
    ["SELECT 7 - -1;", "SELECT 7 - -1"],
    ["-- only a comment", ""],
  ]) assert.equal(statementBody(typed), body, typed);
});

// #447: what the scanner cannot close it leaves alone, whole, for the engine to reject. Never a shortened statement: the
// joint review's `SELECT ... FROM sales /* add adjustment\nWHERE region='EU'` ran without its WHERE.
test("statementBody returns a text with an open comment, string, quoted name or dollar quote whole, and DuckDB rejects it", async () => {
  const { statementBody } = await import("../src/featherbi/assets/filters.mjs");
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const open = [
    "SELECT SUM(revenue) AS total FROM sales /* add adjustment\nWHERE region='EU'",
    "SELECT 1 AS a /* one /* nested */ still open\n, 2 AS b",
    "SELECT 1 AS a; /* open",
    "SELECT 'open -- ;",
    "SELECT 1 AS a, 'it''s open\n; -- x",
    'SELECT 1 AS "open name -- ;',
    "SELECT $$ open -- ;",
    "SELECT $tag$ open $$ ; -- x",
    "/* only an open comment",
  ];
  for (const typed of open) assert.equal(statementBody(typed), typed, typed);
  // As a table would run them, over a table that exists: an error each, no rows.
  const errors = JSON.parse(execFileSync("uv", ["run", "--locked", "python", "-c", [
    "import sys,json,duckdb",
    "c=duckdb.connect()",
    "c.execute(\"CREATE TABLE sales AS SELECT 'EU' AS region, 1 AS revenue\")",
    "out=[]",
    "for q in json.load(sys.stdin):\n  try:\n    c.execute(q['sql'],q['params']).fetchall(); out.append(None)\n  except Exception as e:\n    out.append(str(e).split(chr(10))[0])",
    "print(json.dumps(out))",
  ].join("\n")], { input: JSON.stringify(open.map(typed => buildTableQuery({ sql: statementBody(typed), limit: 25, offset: 0 }))), encoding: "utf8", timeout: 30000 }));
  for (const [i, error] of errors.entries()) assert.match(String(error), /Parser Error/, open[i]);
});

// Several statements in one DuckDB process: [{sql, params}] -> their rows. One thread, as the page's engine has: with
// several an unordered GROUP BY returns its rows in another order from run to run, which no paging can follow.
const executeAll = queries => JSON.parse(execFileSync("uv", ["run", "--locked", "python", "-c", [
  "import sys,json,duckdb",
  "c=duckdb.connect(config={'threads':1})",
  "print(json.dumps([c.execute(q['sql'],q['params']).fetchall() for q in json.load(sys.stdin)],default=str))",
].join(";")], { input: JSON.stringify(queries), encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024 }));

// #447 (spec 0021 §1, §5): the pages of a table are its rows, each once, whatever the sort leaves equal; the download is
// the pages in a row; and the rows found again by the keys their pages carried are those rows. 600 rows with a seven-
// valued column, a three-valued one with NULLs and a constant: every sort below leaves ties across page boundaries.
const TIES = "SELECT i AS id, 'g' || (i * 7919 % 7) AS grp, CASE WHEN i % 5 = 0 THEN NULL ELSE i % 3 END AS part, 'same' AS txt FROM range(600) t(i)";
const GROUPED = `SELECT grp, part, COUNT(*) AS n, MIN(id) AS first FROM (${TIES}) GROUP BY grp, part`;
const REVIEW = "SELECT * FROM (VALUES (1, 'a'), (2, 'a'), (3, 'z'), (4, 'a')) t(id, txt)";
const TWINS = "SELECT * FROM (VALUES (1, 'a'), (1, 'a'), (2, 'z'), (1, 'a')) t(id, txt)";
const SNAPSHOT = `SELECT *, row_number() OVER () AS "__row" FROM (${TIES} ORDER BY ALL)`;
for (const [name, sql, columns, sorting, size, snapshot] of [
  ["the review's four rows by txt", REVIEW, ["id", "txt"], [{ id: "txt", desc: false }], 2],
  ["the review's four rows by txt descending", REVIEW, ["id", "txt"], [{ id: "txt", desc: true }], 2],
  ["three equal rows of four", TWINS, ["id", "txt"], [{ id: "txt", desc: false }], 2],
  ["one sort column", TIES, ["id", "grp", "part", "txt"], [{ id: "grp", desc: false }], 50],
  ["one sort column, descending", TIES, ["id", "grp", "part", "txt"], [{ id: "grp", desc: true }], 25],
  ["a constant sort column", TIES, ["id", "grp", "part", "txt"], [{ id: "txt", desc: false }], 50],
  ["two sort columns with NULLs", TIES, ["id", "grp", "part", "txt"], [{ id: "part", desc: true }, { id: "grp", desc: false }], 50],
  ["no sort at all", TIES, ["id", "grp", "part", "txt"], [], 50],
  ["a GROUP BY statement", GROUPED, ["grp", "part", "n", "first"], [{ id: "part", desc: false }], 5],
  ["a GROUP BY statement without a sort", GROUPED, ["grp", "part", "n", "first"], [], 5],
  ["a snapshot source with __row", SNAPSHOT, ["id", "grp", "part", "txt"], [{ id: "grp", desc: false }], 50, true],
  ["a snapshot source without a sort", SNAPSHOT, ["id", "grp", "part", "txt"], [], 50, true],
]) {
  test(`pages, download and selected rows are the same rows in one order: ${name}`, async () => {
    const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
    const names = snapshot ? [...columns, "__row"] : columns; // every column of the statement, in its order
    const [[[total]], whole] = executeAll([{ sql: `SELECT COUNT(*) FROM (${sql})`, params: [] }, { sql: `SELECT ${columns.join(", ")} FROM (${sql})`, params: [] }]);
    const common = { sql, sorting, snapshot, columns };
    const pages = executeAll(Array.from({ length: Math.ceil(total / size) }, (_, i) => buildTableQuery({ ...common, key: true, limit: size, offset: i * size })));
    const paged = pages.flat();
    const text = rows => rows.map(row => JSON.stringify(row)).sort();
    assert.equal(paged.length, total);
    assert.deepEqual(text(paged.map(row => row.slice(0, -1))), text(whole)); // every row once: the same multiset
    const keys = paged.map(row => row.at(-1));
    assert.equal(new Set(keys).size, total); // no row twice, also of equal ones
    // The download, and the rows of every key (select all on every page), in the pages' order.
    const [download, selected, half] = executeAll([buildTableQuery(common), buildTableQuery({ ...common, keys, names }), buildTableQuery({ ...common, keys: keys.filter((_, i) => i % 2), names })]);
    assert.deepEqual(download, paged.map(row => row.slice(0, -1)));
    assert.deepEqual(selected, download);
    assert.deepEqual(half, download.filter((_, i) => i % 2));
    // The sort is the reader's: each sort column in its direction, NULLs last.
    const at = Object.fromEntries(columns.map((column, i) => [column, i]));
    for (let i = 1; i < download.length; i++) {
      for (const { id, desc } of sorting) {
        const [a, b] = [download[i - 1][at[id]], download[i][at[id]]];
        if (a === b) continue;
        assert.ok(b === null || (a !== null && (desc ? a > b : a < b)), `${id} at row ${i}: ${a}, ${b}`);
        break;
      }
    }
  });
}

// #449 (spec 0021 §5): one rule answers for a `click:` table's row whether its checkbox is enabled, whether it is checked,
// whether it counts and whether it is copied. Generated over every pair of a dimension's type and a column's type.
//
// The rule, stated here apart from the product: every value has a name, and a row stands for the option of the same
// name, character by character. A value's name is what the build writes for an option of its type: DuckDB's text of
// the value; a FLOAT or DOUBLE is the double it holds (an integral one as its digits); a TIMESTAMP WITH TIME ZONE is
// its instant, written in UTC. NULL has no name. Enabled: the row's name is the name of an offered option. Checked,
// counted and copied: it is the name of a selected option. Every name below is written by hand from that statement.
// Per type: the column's DDL, then [literal, name] in the type's own order, each distinct.
const RULE_TYPES = [
  ["VARCHAR", "VARCHAR", ["'01'", "'1'", "'1.0'", "'1.50'", "'2025-01-05'", "'2025-01-05 00:00:00'", "'2025-01-05 12:00:00.5+00'", "'2025-01-05 13:00:00.5+01'", "'3'", "'3.00'", "'9007199254740993'", "'EU'", "'eu'", "'true'"].map(v => [v, v.slice(1, -1)])],
  ["VARCHAR NOCASE", "VARCHAR COLLATE NOCASE", [["'1'", "1"], ["'EU'", "EU"], ["'eu'", "eu"], ["'US'", "US"]]],
  ["BOOLEAN", "BOOLEAN", [["false", "false"], ["true", "true"]]],
  ["SMALLINT", "SMALLINT", [["-1", "-1"], ["1", "1"], ["3", "3"]]],
  ["BIGINT", "BIGINT", [["1", "1"], ["3", "3"], ["9007199254740992", "9007199254740992"], ["9007199254740993", "9007199254740993"]]],
  ["HUGEINT", "HUGEINT", [["3", "3"], ["9007199254740993", "9007199254740993"], ["170141183460469231731687303715884105727", "170141183460469231731687303715884105727"]]],
  ["FLOAT", "FLOAT", [["0.1", "0.10000000149011612"], ["1.5", "1.5"], ["3", "3"]]],
  ["DOUBLE", "DOUBLE", [["0.00009", "9e-05"], ["0.0001", "0.0001"], ["0.1", "0.1"], ["1", "1"], ["1.5", "1.5"], ["3", "3"], ["9007199254740992", "9007199254740992"]]],
  ["DECIMAL(18,2)", "DECIMAL(18,2)", [["0.10", "0.10"], ["1.00", "1.00"], ["1.50", "1.50"], ["3.00", "3.00"]]],
  ["DECIMAL(20,0)", "DECIMAL(20,0)", [["3", "3"], ["9007199254740992", "9007199254740992"], ["9007199254740993", "9007199254740993"]]],
  ["DECIMAL(38,10)", "DECIMAL(38,10)", [["1.5", "1.5000000000"], ["3", "3.0000000000"], ["9007199254740993", "9007199254740993.0000000000"], ["12345678901234567890.0123456789", "12345678901234567890.0123456789"]]],
  ["DATE", "DATE", [["'2025-01-05'", "2025-01-05"], ["'2025-01-06'", "2025-01-06"]]],
  ["TIMESTAMP", "TIMESTAMP", [["'2025-01-03 04:05:06.123456'", "2025-01-03 04:05:06.123456"], ["'2025-01-05 00:00:00'", "2025-01-05 00:00:00"], ["'2025-01-05 12:00:00.5'", "2025-01-05 12:00:00.5"]]],
  ["TIMESTAMP_NS", "TIMESTAMP_NS", [["'2025-01-03 04:05:06.123456'", "2025-01-03 04:05:06.123456"], ["'2025-01-03 04:05:06.123456789'", "2025-01-03 04:05:06.123456789"], ["'2025-01-05 00:00:00'", "2025-01-05 00:00:00"]]],
  ["TIMESTAMPTZ", "TIMESTAMPTZ", [["'2025-01-05 00:00:00+00'", "2025-01-05 00:00:00+00"], ["'2025-01-05 13:00:00.5+01'", "2025-01-05 12:00:00.5+00"], ["'2025-07-01 14:00:00+02'", "2025-07-01 12:00:00+00"]]],
  ["TIME", "TIME", [["'00:00:00'", "00:00:00"], ["'12:34:56'", "12:34:56"], ["'12:34:56.789'", "12:34:56.789"]]],
];
// One table per type: its values in the order above as ids 1, 2, …, then a NULL row.
const ruleTables = RULE_TYPES.map(([, ddl, values], i) => `CREATE TABLE r${i} (id INTEGER, v ${ddl}); INSERT INTO r${i} VALUES ${[...values.map(([literal], k) => `(${k + 1}, ${literal})`), `(${values.length + 1}, NULL)`].join(", ")}`);
const python = (lines, input) => JSON.parse(execFileSync("uv", ["run", "--locked", "python", "-c", lines.join("\n")], { input: JSON.stringify(input), encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024 }));
test("a click: table's enabled, checked, counted and copied rows are one rule over every pair of dimension and column type", async () => {
  const { buildTableQuery, buildCountQuery, tableOptionNames } = await import("../src/featherbi/assets/table-sql.mjs");
  // What each type offers as a dimension: the build's own options (filters.py), on a machine east of UTC.
  const built = python([
    "import sys,json,duckdb",
    "from featherbi.filters import build_model",
    "from featherbi.sources import rows",
    "c=duckdb.connect()",
    "c.execute(\"SET TimeZone='Europe/Berlin'\")",
    "out=[]",
    "for i,sql in enumerate(json.load(sys.stdin)):",
    "  c.execute(sql)",
    "  m,_=build_model({'dims':{'d':{'col':'v'}}},{f'r{i}':['v']},lambda q:rows(c,q))",
    "  out.append({'options':m['options']['d'],'zoned':'d' in m.get('zoned',[])})",
    "print(json.dumps(out))",
  ], ruleTables);
  const dims = RULE_TYPES.map(([type, , values], i) => {
    const { options, zoned } = built[i];
    // The build offers each distinct value once, in the type's order; under NOCASE 'EU' and 'eu' are one value.
    const offered = type === "VARCHAR NOCASE" ? values.filter(([, name]) => options.includes(name)) : values;
    assert.equal(options.length, offered.length, `${type}: ${JSON.stringify(options)}`);
    return { type, options, zoned, names: offered.map(([, name]) => name) }; // names[k] is the name of options[k]
  });
  const picks = options => [[], options.slice(0, 1), options.filter((_, k) => k % 2 === 1), options];
  // Every statement the page would run, in one engine west of UTC: per column its page, per case its count and its copy.
  const queries = [];
  const cases = [];
  RULE_TYPES.forEach(([column, , values], c) => {
    const sql = `SELECT * FROM r${c}`;
    const sorting = [{ id: "id", desc: false }];
    const page = queries.push(buildTableQuery({ sql, sorting, columns: ["id"], option: "v", limit: 25, offset: 0 })) - 1;
    for (const dim of dims) {
      const byName = tableOptionNames(dim.options, dim.zoned);
      picks(dim.options).forEach((selected, s) => {
        // The page's own step: the names of the options in the set.
        const chosen = { column: "v", names: [...byName].filter(([, option]) => selected.includes(option)).map(([name]) => name) };
        const count = queries.push(buildCountQuery({ sql, chosen })) - 1;
        const copy = queries.push(buildTableQuery({ sql, sorting, columns: ["id"], chosen })) - 1;
        const named = picked => new Set(dim.names.filter((_, k) => picked.includes(dim.options[k])));
        const rowsOf = names => values.map(([, name], k) => (names.has(name) ? k + 1 : 0)).filter(Boolean);
        cases.push({ label: `${dim.type} options, ${column} column, selection ${s}`, dim, byName, selected, page, count, copy, enabled: rowsOf(named(dim.options)), chosen: rowsOf(named(selected)) });
      });
    }
  });
  const results = python([
    "import sys,json,duckdb",
    "tables,queries=json.load(sys.stdin)",
    "c=duckdb.connect(config={'threads':1})",
    "c.execute(\"SET TimeZone='America/New_York'\")",
    "for sql in tables: c.execute(sql)",
    "print(json.dumps([c.execute(q['sql'],q['params']).fetchall() for q in queries],default=str))",
  ], [ruleTables, queries]);
  assert.equal(cases.length, RULE_TYPES.length ** 2 * 4);
  const failed = [];
  for (const { label, dim, byName, selected, page, count, copy, enabled, chosen } of cases) {
    try {
      const rows = results[page].map(([id, name]) => ({ id, option: byName.get(name) })); // the page reads the row's option
      const able = rows.filter(row => row.option !== undefined);
      assert.ok(able.every(row => dim.options.includes(row.option)), "a written option is one the dimension offers");
      assert.deepEqual(able.map(row => row.id), enabled, "enabled");
      assert.deepEqual(rows.filter(row => selected.includes(row.option)).map(row => row.id), chosen, "checked");
      assert.deepEqual(able.filter(row => selected.includes(row.option)).map(row => row.id), chosen, "enabled and chosen");
      assert.deepEqual(results[copy].flat(), chosen, "copied");
      assert.equal(results[count][0].at(-1), chosen.length, "counted");
    } catch (error) {
      failed.push(`${label}: ${error.message.split("\n")[0]}`);
    }
  }
  assert.equal(failed.length, 0, `${failed.length} of ${cases.length} cases failed:\n${failed.slice(0, 40).join("\n")}`);
});

// #447 (older defect of the joint review): digits typed into a filter on a DECIMAL column compare as exactly those digits.
// The form hands them over as text (tests/table-interactive.spec.mjs); each expectation is the plain comparison by hand.
const WIDE = "SELECT * FROM (VALUES (1, 100000000000000.0000::DECIMAL(20,4)), (2, 100000000000000.0001), (3, 100000000000000.0002), (4, -2.5000), (5, 7.0000), (6, NULL)) t(id, amount)";
for (const [op, value, expected] of [
  ["=", "100000000000000.0000", [1]],
  ["=", "100000000000000", [1]],
  ["=", "100000000000000.00010", [2]],
  ["=", "100000000000000.00015", []],
  ["=", "7", [5]],
  ["=", "7.0", [5]],
  ["=", "-2.5", [4]],
  ["<", "100000000000000.0001", [1, 4, 5]],
  ["<=", "100000000000000.0001", [1, 2, 4, 5]],
  [">", "100000000000000.0000", [2, 3]],
  [">=", "100000000000000.00015", [3]],
  ["<", "-2.5", []],
  ["<=", "-2.50", [4]],
  ["between", ["100000000000000.0001", "100000000000000.0002"], [2, 3]],
  ["between", ["-3", "7"], [4, 5]],
  ["between", [null, "100000000000000"], [1, 4, 5]],
  ["between", ["100000000000000.00005", null], [2, 3]],
]) {
  test(`typed DECIMAL filter ${op} ${JSON.stringify(value)} matches exactly`, async () => {
    const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
    assert.deepEqual(execute(buildTableQuery({ sql: WIDE, filters: [{ column: "amount", type: "numeric", op, value }], sorting: [{ id: "id", desc: false }], limit: 25, offset: 0 })), expected);
  });
}

// #447: a result may name its columns as the table's own statements name theirs. Every statement answers as it does over
// the same rows under plain names.
test("columns named like the table's internal names change no result", async () => {
  const sqlOf = await import("../src/featherbi/assets/table-sql.mjs");
  const data = "(VALUES (1, 'x', 10, 5.5, 'p'), (2, 'y', 20, 6.5, 'q'), (2, 'y', 20, 6.5, 'q'), (3, NULL, 30, NULL, 'q'))";
  const plain = ["c1", "c2", "c3", "c4", "c5"];
  const answers = names => {
    const sql = `SELECT * FROM ${data} t(${names.map(n => `"${n}"`).join(", ")})`;
    const [a, b, c, d, e] = names;
    const filters = [{ column: c, type: "numeric", op: ">=", value: 10 }];
    const search = { text: "q", columns: [e, b] };
    const sorting = [{ id: b, desc: true }];
    const queries = [
      sqlOf.buildTableQuery({ sql, sorting, key: true, limit: 10, offset: 0 }),
      sqlOf.buildTableQuery({ sql, sorting, search, filters, columns: [e, a], option: a, limit: 2, offset: 1 }),
      sqlOf.buildTableQuery({ sql, sorting, chosen: { column: b, names: ["y"] } }),
      sqlOf.buildCountQuery({ sql, search, filters, chosen: { column: a, names: ["2", "3"] } }),
      sqlOf.buildFooterQuery({ sql, filters, footer: { [c]: "sum", [a]: "max", [d]: "avg" }, spans: [c, d] }),
      sqlOf.buildValuesQuery({ sql, column: e }),
      sqlOf.buildValuesQuery({ sql, column: a, search: "2" }),
      sqlOf.buildSummaryQuery({ sql, column: c, kind: "numeric", count: 4 }),
      sqlOf.buildSummaryQuery({ sql, column: b, kind: "text", count: 4 }),
      sqlOf.buildSummaryHistogramQuery({ sql, column: c, kind: "numeric", fixed: "HUGEINT", count: 4 }),
      sqlOf.buildSummaryHistogramQuery({ sql, column: d, kind: "numeric", count: 4 }),
      sqlOf.buildSummaryValuesQuery({ sql, column: e, count: 4 }),
    ];
    const results = executeAll(queries);
    // The rows of the first page's keys, found again: every row, also the two equal ones.
    const keys = results[0].map(row => row.at(-1));
    return [...results, ...executeAll([sqlOf.buildTableQuery({ sql, sorting, keys, names }), sqlOf.buildTableQuery({ sql, sorting, keys: keys.slice(1, 2), names, columns: [e, a] })])];
  };
  const expected = answers(plain);
  assert.equal(expected.at(-2).length, 4);
  assert.equal(expected.at(-1).length, 1);
  for (const names of [
    ["__fb_base", "__row", "n", "value", "total"],
    ["n", "value", "bin", "lo", "hi"],
    ["f0", "f1", "lo0", "hi0", "chosen"],
    ["total", "non_null", "min", "max", "avg"],
    ["axis_value", "__fb_filtered", "__fb_summary", "__fb_values", "__fb_bins"],
    ["__fb_bounds", "null_count", "distinct_count", "lo_text", "__fb_base"].slice(0, 4).concat("row_number"),
  ]) assert.deepEqual(answers(names), expected, names.join(", "));
});

// The joint review's two rows: NULL under a column named like the table's own statement.
test("rows are selected one by one under a column named __fb_base", async () => {
  const { buildTableQuery } = await import("../src/featherbi/assets/table-sql.mjs");
  const sql = "SELECT * FROM (VALUES (NULL, 'A'), (NULL, 'B')) t(__fb_base, txt)";
  const page = executeRows(buildTableQuery({ sql, key: true, limit: 25, offset: 0 }));
  const keys = page.map(row => row.at(-1));
  assert.ok(keys[0] != null && keys[1] != null && keys[0] !== keys[1], JSON.stringify(keys));
  assert.deepEqual(executeRows(buildTableQuery({ sql, keys: [keys[1]], names: ["__fb_base", "txt"] })), [[null, "B"]]);
  // Without its columns' names a statement cannot say which rows the keys name, and a name twice names no one column.
  assert.throws(() => buildTableQuery({ sql, keys }), /column names/);
  assert.throws(() => buildTableQuery({ sql, keys, names: ["a", "A"] }), /two columns of one name/);
});
