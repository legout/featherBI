import assert from "node:assert/strict";
import test from "node:test";
import { defaultRange, engineLine, expand, isParamValue, latestWins, namesParam, parseHash, readable, scopedPass, serializeHash } from "../src/featherbi/assets/filters.mjs";

// Expected SQL and params are hand-written from spec 0001 §Filters and spec 0007 §2 (a dimension holds a set of values).
const dims = { region: { col: "region", cols: { targets: "region_code" } }, channel: { col: "channel" } };
const date = { col: "order_date", cols: { targets: "month" } };
const tableColumns = { sales: ["order_date", "region", "channel", "revenue"], targets: ["region_code", "month", "target"], notes: ["id", "text"] };
const none = { dims: {}, from: null, to: null };
const run = (sql, state, exclude) => expand(sql, state, dims, date, tableColumns, exclude);

test("no active filter expands to TRUE", () => {
  assert.deepEqual(run("SELECT 1 FROM sales WHERE {{filters:sales}}", none), { sql: "SELECT 1 FROM sales WHERE TRUE", params: [] });
});

test("one dimension is bound as a parameter", () => {
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...none, dims: { region: ["EU"] } }), { sql: 'WHERE "region" = $1', params: ["EU"] });
});

test("several values of a dimension are one IN list, every value bound, in the order given; an empty set is All", () => {
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...none, dims: { region: ["EU", "US"], channel: ["Online"] } }), { sql: 'WHERE "region" IN ($1, $2) AND "channel" = $3', params: ["EU", "US", "Online"] });
  assert.deepEqual(run("FROM sales s JOIN targets t ON 1=1 WHERE {{filters:sales AS s}} AND {{filters:targets AS t}}", { ...none, dims: { region: ["EU", "US"] } }), {
    sql: 'FROM sales s JOIN targets t ON 1=1 WHERE "s"."region" IN ($1, $2) AND "t"."region_code" IN ($3, $4)',
    params: ["EU", "US", "EU", "US"],
  });
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...none, dims: { region: ["EU", "US"], channel: ["Online", "Retail"] } }, ["region"]), { sql: 'WHERE "channel" IN ($1, $2)', params: ["Online", "Retail"] });
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...none, dims: { region: [] } }), { sql: "WHERE TRUE", params: [] });
  // An id beyond a double is an option as its digits; in a list with plain numbers every value is bound as text, so the
  // engine compares exact integers. A list of one type is bound as it is.
  const ids = { id: { col: "id" } };
  assert.deepEqual(expand("WHERE {{filters:t}}", { ...none, dims: { id: [7, "9007199254740993"] } }, ids, null, { t: ["id"] }), { sql: 'WHERE "id" IN ($1, $2)', params: ["7", "9007199254740993"] });
  assert.deepEqual(expand("WHERE {{filters:t}}", { ...none, dims: { id: [7, 8] } }, ids, null, { t: ["id"] }), { sql: 'WHERE "id" IN ($1, $2)', params: [7, 8] });
  // A value is never written into the SQL text, whatever it holds.
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...none, dims: { region: ["EU", "x') OR 1=1 --"] } }), { sql: 'WHERE "region" IN ($1, $2)', params: ["EU", "x') OR 1=1 --"] });
});

test("an alias qualifies the columns", () => {
  assert.deepEqual(run("FROM sales s WHERE {{filters:sales AS s}}", { ...none, dims: { channel: ["Online"] } }), { sql: 'FROM sales s WHERE "s"."channel" = $1', params: ["Online"] });
});

test("a table without the dimension is not filtered by it", () => {
  assert.deepEqual(run("WHERE {{filters:notes}}", { dims: { region: ["EU"] }, from: "2025-01-01", to: "2025-03-31" }), { sql: "WHERE TRUE", params: [] });
});

test("two tables: per-table cols, one placeholder per table, parameters in text order", () => {
  const state = { dims: { region: ["EU"], channel: ["Online"] }, from: "2025-01-01", to: "2025-03-31" };
  assert.deepEqual(run("FROM sales s JOIN targets t ON 1=1 WHERE {{filters:sales AS s}} AND {{filters:targets AS t}}", state), {
    sql:
      'FROM sales s JOIN targets t ON 1=1 WHERE "s"."region" = $1 AND "s"."channel" = $2 AND CAST("s"."order_date" AS DATE) BETWEEN CAST($3 AS DATE) AND CAST($4 AS DATE)' +
      ' AND "t"."region_code" = $5 AND CAST("t"."month" AS DATE) BETWEEN CAST($6 AS DATE) AND CAST($7 AS DATE)',
    params: ["EU", "Online", "2025-01-01", "2025-03-31", "EU", "2025-01-01", "2025-03-31"],
  });
});

test("exclude drops that dimension, and only that one", () => {
  const state = { dims: { region: ["EU"], channel: ["Online"] }, from: null, to: null };
  assert.deepEqual(run("WHERE {{filters:sales}}", state, ["region"]), { sql: 'WHERE "channel" = $1', params: ["Online"] });
});

// Spec 0008 §1: a range filter holds {min, max}, each a finite number or null; a non-null endpoint is inclusive.
const ranges = { revenue: { col: "revenue", cols: { targets: "target" } } };
const ranged = (sql, state, exclude) => expand(sql, state, dims, date, tableColumns, exclude, ranges);

test("a range is BETWEEN with both endpoints, >= with a minimum only, <= with a maximum only, each bound", () => {
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: 10, max: 20 } } }), { sql: 'WHERE "revenue" BETWEEN $1 AND $2', params: [10, 20] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: 10, max: null } } }), { sql: 'WHERE "revenue" >= $1', params: [10] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: null, max: 20 } } }), { sql: 'WHERE "revenue" <= $1', params: [20] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: 0, max: null } } }), { sql: 'WHERE "revenue" >= $1', params: [0] }); // 0 is an endpoint
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: -1.5, max: 0 } } }), { sql: 'WHERE "revenue" BETWEEN $1 AND $2', params: [-1.5, 0] });
  // Both endpoints null, no entry, or a state without ranges: no filter.
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: null, max: null } } }), { sql: "WHERE TRUE", params: [] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: {} }), { sql: "WHERE TRUE", params: [] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", none), { sql: "WHERE TRUE", params: [] });
});

test("a range combines with dimensions and the date by AND, per table and alias, and exclude drops it", () => {
  const state = { dims: { region: ["EU", "US"] }, from: "2025-01-01", to: "2025-03-31", ranges: { revenue: { min: 10, max: 20 } } };
  assert.deepEqual(ranged("FROM sales s JOIN targets t ON 1=1 WHERE {{filters:sales AS s}} AND {{filters:targets AS t}}", state), {
    sql:
      'FROM sales s JOIN targets t ON 1=1 WHERE "s"."region" IN ($1, $2) AND CAST("s"."order_date" AS DATE) BETWEEN CAST($3 AS DATE) AND CAST($4 AS DATE) AND "s"."revenue" BETWEEN $5 AND $6' +
      ' AND "t"."region_code" IN ($7, $8) AND CAST("t"."month" AS DATE) BETWEEN CAST($9 AS DATE) AND CAST($10 AS DATE) AND "t"."target" BETWEEN $11 AND $12',
    params: ["EU", "US", "2025-01-01", "2025-03-31", 10, 20, "EU", "US", "2025-01-01", "2025-03-31", 10, 20],
  });
  assert.deepEqual(ranged("WHERE {{filters:notes}}", state), { sql: "WHERE TRUE", params: [] }); // a table without the column
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, dims: { channel: ["Online"] }, ranges: { revenue: { min: 10, max: null } } }, ["revenue"]), { sql: 'WHERE "channel" = $1', params: ["Online"] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, dims: { channel: ["Online"] }, ranges: { revenue: { min: null, max: 20 } } }, ["channel"]), { sql: 'WHERE "revenue" <= $1', params: [20] });
});

// Spec 0008 revision 3: an integer beyond a double is an endpoint as its exact digits (a string), bound as text and cast.
test("an exact integer endpoint is bound as its digits and cast, next to plain numbers", () => {
  const big = "9007199254740993";
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: big, max: big } } }), { sql: 'WHERE "revenue" BETWEEN CAST($1 AS HUGEINT) AND CAST($2 AS HUGEINT)', params: [big, big] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: 10, max: big } } }), { sql: 'WHERE "revenue" BETWEEN $1 AND CAST($2 AS HUGEINT)', params: [10, big] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: "-9007199254740993", max: null } } }), { sql: 'WHERE "revenue" >= CAST($1 AS HUGEINT)', params: ["-9007199254740993"] });
  assert.deepEqual(ranged("WHERE {{filters:sales}}", { ...none, ranges: { revenue: { min: null, max: big } } }), { sql: 'WHERE "revenue" <= CAST($1 AS HUGEINT)', params: [big] });
});

// A range may be named like a member of every object; `JSON.parse` gives the own key a YAML mapping gives.
test("a range named __proto__ filters, parses and serializes like any other", () => {
  const proto = JSON.parse('{"__proto__": {"col": "revenue"}}');
  const chosen = JSON.parse('{"__proto__": {"min": 2, "max": null}}');
  assert.deepEqual(expand("WHERE {{filters:sales}}", { ...none, ranges: chosen }, dims, date, tableColumns, [], proto), { sql: 'WHERE "revenue" >= $1', params: [2] });
  const page = { ...model, ranges: proto };
  const parsed = parseHash("#__proto__=2..", page);
  assert.equal(Object.hasOwn(parsed.ranges, "__proto__"), true);
  assert.deepEqual(parsed.ranges, chosen);
  assert.equal(serializeHash(parsed, page), "#__proto__=2..");
  assert.equal(serializeHash({ ...state(), ranges: {} }, page), "");
});

test("an unknown table or placeholder is an error", () => {
  assert.throws(() => run("{{filters:ghost}}", none), /ghost/);
  assert.throws(() => run("{{nope}}", none), /nope/);
});

// Spec 0018 §1: `{{param:<name>}}` is always a bound parameter, numbered in text order with the filter values.
const params = { growth: { type: "number", default: 10 }, scenario: { type: "choice", options: ["base", "best"], default: "base" } };
const withParams = (sql, state, values) => expand(sql, state, dims, date, tableColumns, [], {}, { params, values });

test("a parameter is a bound value, in text order with the filter values", () => {
  assert.deepEqual(
    withParams("SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) FROM sales WHERE {{filters:sales}}", { ...none, dims: { region: ["EU"] } }, { growth: 20 }),
    { sql: 'SELECT SUM(revenue) * (1 + $1 / 100.0) FROM sales WHERE "region" = $2', params: [20, "EU"] },
  );
});

test("a parameter without a value in the state takes its default; spaces inside the braces are allowed", () => {
  assert.deepEqual(withParams("SELECT {{ param: growth }} AS g, {{param:scenario}} AS s", none, {}), { sql: "SELECT $1 AS g, $2 AS s", params: [10, "base"] });
});

test("a parameter used twice is bound twice", () => {
  assert.deepEqual(withParams("SELECT {{param:growth}} + {{param:growth}}", none, { growth: 5 }), { sql: "SELECT $1 + $2", params: [5, 5] });
});

test("a parameter value that looks like SQL stays a value", () => {
  const hostile = "x'; DROP TABLE sales; --";
  assert.deepEqual(withParams("SELECT {{param:scenario}}", none, { scenario: hostile }), { sql: "SELECT $1", params: [hostile] });
});

test("an unknown parameter is an error naming it; without params the placeholder is unknown", () => {
  assert.throws(() => withParams("SELECT {{param:nope}}", none, {}), /\{\{param:nope\}\}/);
  assert.throws(() => run("SELECT {{param:growth}}", none), /param:growth/);
});

// Spec 0018 §1: a parameter's valid values, and its place in the link as `p.<name>` when it differs from its default.
test("a number parameter takes finite numbers within min and max and on the step grid; a choice takes its options", () => {
  const growth = { type: "number", default: 10, min: 0, max: 50, step: 5 };
  for (const v of [0, 10, 50, 25]) assert.equal(isParamValue(growth, v), true, String(v));
  for (const v of [7, 60, -5, NaN, Infinity, "10", null]) assert.equal(isParamValue(growth, v), false, String(v));
  assert.equal(isParamValue({ type: "number", default: 0.3, step: 0.1 }, 0.3), true); // 0.1 + 0.2 is on a 0.1 grid
  assert.equal(isParamValue({ type: "number", default: 1 }, -1e9), true); // no bounds, no step
  const scenario = { type: "choice", options: ["base", "best"], default: "base" };
  assert.equal(isParamValue(scenario, "best"), true);
  assert.equal(isParamValue(scenario, "worst"), false);
  assert.equal(isParamValue({ type: "choice", options: [1, 2], default: 1 }, "1"), false); // the option, not its text
});

// Review of #353: a large value off the grid is refused; the tolerance is the rounding of doubles, not a share of n.
test("a number parameter refuses a large value off the step grid and keeps decimal steps", () => {
  const step1 = { type: "number", default: 0, step: 1 };
  assert.equal(isParamValue(step1, 1000000000.5), false);
  assert.equal(isParamValue(step1, 1000000000), true);
  assert.equal(isParamValue({ type: "number", default: 0, step: 0.1 }, 12.3), true);
  assert.equal(isParamValue({ type: "number", default: 0, min: 0.5, step: 0.25 }, 1.25), true);
  assert.equal(isParamValue({ type: "number", default: 0, min: 0.5, step: 0.25 }, 1.3), false);
});

// Review of #353: the keyword is matched as `expand` matches it (any case), the name exactly.
test("namesParam finds a parameter by its exact name, the keyword in any case", () => {
  assert.equal(namesParam("SELECT {{param:growth}}", "growth"), true);
  assert.equal(namesParam("SELECT {{ PARAM: growth }}", "growth"), true);
  assert.equal(namesParam("SELECT {{param:Growth}}", "growth"), false);
  assert.equal(namesParam("SELECT {{param:growth2}}", "growth"), false);
  assert.equal(namesParam("SELECT 1", "growth"), false);
});

// #449 (spec 0012 §2, spec 0018 §1): a placeholder inside a SQL comment is the comment's text: it binds nothing, names
// no table or parameter and is no error, wherever the comment stands. Inside a string or a quoted name it is expanded
// as before. Expected statements are written by hand.
test("a placeholder inside a comment is left as text and binds nothing", () => {
  const parameters = { params: { growth: { type: "number", default: 10 } }, values: { growth: 20 } };
  const eu = { dims: { region: ["EU"] }, from: null, to: null };
  const run = sql => expand(sql, eu, dims, null, tableColumns, [], {}, parameters);
  for (const [sql, expected, params] of [
    // The reviewer's statement (#420): a commented-out WHERE at the end.
    ["SELECT COUNT(*) FROM sales -- WHERE {{filters:sales}}", "SELECT COUNT(*) FROM sales -- WHERE {{filters:sales}}", []],
    ["SELECT COUNT(*) FROM sales /* WHERE {{filters:sales}} */", "SELECT COUNT(*) FROM sales /* WHERE {{filters:sales}} */", []],
    // Start, middle and end; filters and parameters; the numbering counts only what is bound.
    ["-- {{param:growth}} {{filters:sales}}\nSELECT {{param:growth}} FROM sales /* {{filters:sales}} */ WHERE {{filters:sales}} -- {{param:growth}}", '-- {{param:growth}} {{filters:sales}}\nSELECT $1 FROM sales /* {{filters:sales}} */ WHERE "region" = $2 -- {{param:growth}}', [20, "EU"]],
    // Block comments nest; a line comment ends at its line.
    ["SELECT 1 /* a /* {{param:growth}} */ {{filters:sales}} */ + {{param:growth}}", "SELECT 1 /* a /* {{param:growth}} */ {{filters:sales}} */ + $1", [20]],
    ["SELECT 1 -- {{param:growth}}\n + {{param:growth}}", "SELECT 1 -- {{param:growth}}\n + $1", [20]],
    // What would be an error in the statement is none in a comment: an unknown table, parameter or placeholder.
    ["SELECT 1 -- {{filters:nope}} {{param:nope}} {{bogus}}", "SELECT 1 -- {{filters:nope}} {{param:nope}} {{bogus}}", []],
    // A comment sign inside a string or a quoted name is no comment: the placeholder there is expanded as before.
    ["SELECT '-- {{param:growth}}', \"/* {{param:growth}}\", $$ -- {{param:growth}} $$ FROM sales WHERE {{filters:sales}}", "SELECT '-- $1', \"/* $2\", $$ -- $3 $$ FROM sales WHERE \"region\" = $4", [20, 20, 20, "EU"]],
    ["SELECT 'it''s -- {{param:growth}}' /* {{param:growth}} */", "SELECT 'it''s -- $1' /* {{param:growth}} */", [20]],
    // A comment left open is one to its end; the engine reports it.
    ["SELECT {{param:growth}} /* {{param:growth}}", "SELECT $1 /* {{param:growth}}", [20]],
  ]) assert.deepEqual(run(sql), { sql: expected, params }, sql);
  assert.throws(() => run("SELECT 1 /* x */ WHERE {{filters:nope}}"), /not a source/);
  assert.throws(() => run("SELECT 1 -- x\n{{bogus}}"), /unknown placeholder \{\{bogus\}\}/);
});
test("namesParam does not find a parameter inside a comment", () => {
  assert.equal(namesParam("SELECT 1 -- {{param:growth}}", "growth"), false);
  assert.equal(namesParam("SELECT 1 /* {{param:growth}} /* x */ {{param:growth}} */", "growth"), false);
  assert.equal(namesParam("/* x */ SELECT {{param:growth}} -- y", "growth"), true);
  assert.equal(namesParam("SELECT '-- {{param:growth}}'", "growth"), true);
});

// Review of #353: a pass's scope lives per group, and it is consumed only by a pass that finished current. A group's full
// refresh stays full until it ran, whatever another group or a later narrow request does.
const held = () => {
  const started = [];
  const fill = title => () => new Promise(resolve => started.push({ title, resolve }));
  const release = title => started.filter(s => s.title === title && !s.done).forEach(s => ((s.done = true), s.resolve()));
  return { started, fill, release };
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const groupPass = (tiles, log, { fill }) =>
  scopedPass(async (newest, which) => {
    await Promise.all(tiles.filter(tile => !which || which(tile)).map(async tile => {
      await fill(tile.title)();
      if (newest()) log.push(tile.title);
    }));
  });

test("scopedPass: a full refresh pending in one group is not narrowed when another group's refresh ends", async () => {
  const h = held();
  const painted = [];
  const a = groupPass([{ title: "A Revenue" }], painted, h);
  const b = groupPass([{ title: "B Grown", growth: true }, { title: "B Revenue" }], painted, h);
  const growth = tile => Boolean(tile.growth);
  a.widen(null); a.change(); await flush();            // tab A, full
  b.widen(null); b.change(); await flush();            // tab B, full; both held
  h.release("A Revenue"); await flush(); await flush(); // A ends while B is pending
  b.widen(growth); b.change(); await flush();          // a parameter changes on B
  h.release("B Grown"); h.release("B Revenue"); await flush(); await flush(); // B's old fills end, superseded
  h.release("B Grown"); h.release("B Revenue"); await flush(); await flush(); // the queued pass
  assert.deepEqual(h.started.filter(s => s.title === "B Revenue").length, 2, "B Revenue runs again in the queued pass");
  assert.deepEqual(painted.sort(), ["A Revenue", "B Grown", "B Revenue"]);
});

test("scopedPass: a narrow request during a full pass keeps the next pass full; after it ends, narrow again", async () => {
  const h = held();
  const painted = [];
  const pass = groupPass([{ title: "Grown", growth: true }, { title: "Revenue" }], painted, h);
  const growth = tile => Boolean(tile.growth);
  pass.widen(null); pass.change(); await flush();
  pass.widen(growth); pass.change(); await flush();     // while the full pass runs
  h.release("Grown"); h.release("Revenue"); await flush(); await flush();
  assert.deepEqual(h.started.map(s => s.title), ["Grown", "Revenue", "Grown", "Revenue"]);
  h.release("Grown"); h.release("Revenue"); await flush(); await flush();
  assert.deepEqual(painted.sort(), ["Grown", "Revenue"]);
  pass.widen(growth); pass.change(); await flush();     // nothing pending now: only the parameter's tile
  assert.deepEqual(h.started.slice(4).map(s => s.title), ["Grown"]);
});

test("hash: a parameter that differs from its default is `p.<name>=<value>` after the date, and parses back", () => {
  const model = { dims: { region: {} }, options: { region: ["EU", "US"] }, date: null, range: {}, params: { growth: { type: "number", default: 10, min: 0, max: 50, step: 5 }, scenario: { type: "choice", options: ["base", "best case"], default: "base" } } };
  const state = { dims: { region: ["EU"] }, params: { growth: 20, scenario: "best case" } };
  const hash = serializeHash(state, model);
  assert.equal(hash, "#region=EU&p.growth=20&p.scenario=best%20case");
  assert.deepEqual(parseHash(hash, model).params, { growth: 20, scenario: "best case" });
  assert.equal(serializeHash({ dims: {}, params: { growth: 10 } }, model), ""); // the default is not in the link
});

test("hash: an invalid parameter part is ignored and the default stays", () => {
  const model = { dims: {}, options: {}, date: null, range: {}, params: { growth: { type: "number", default: 10, min: 0, max: 50, step: 5 }, scenario: { type: "choice", options: ["base", "best"], default: "base" } } };
  for (const part of ["p.growth=7", "p.growth=60", "p.growth=abc", "p.growth=", "p.scenario=worst", "p.nope=1", "p.growth=1e400"]) {
    assert.deepEqual(parseHash(`#${part}`, model).params, {}, part);
  }
  assert.deepEqual(parseHash("#p.growth=5&p.scenario=best", model).params, { growth: 5, scenario: "best" });
});

test("the date anchor is the latest date across all dated tables", () => {
  const bounds = [{ min: "2025-01-05", max: "2025-03-25" }, { min: "2024-11-01", max: "2025-06-10" }];
  // 12 calendar months ending in the month of the latest date (June 2025): July 2024 .. 2025-06-10.
  assert.deepEqual(defaultRange({ default: "last_12_months" }, bounds), { from: "2024-07-01", to: "2025-06-10" });
  assert.deepEqual(defaultRange({}, bounds), { from: "2024-07-01", to: "2025-06-10" });
  assert.deepEqual(defaultRange({ default: "all" }, bounds), { from: "2024-11-01", to: "2025-06-10" });
  assert.deepEqual(defaultRange({ default: { from: "2025-02-01", to: "2025-02-28" } }, bounds), { from: "2025-02-01", to: "2025-02-28" });
  assert.deepEqual(defaultRange({ default: "all" }, []), { from: null, to: null });
});

// Hash and sequencing: hand-written from spec 0001 r4 §Filters (URL hash, latest state wins).
const model = {
  dims,
  date,
  options: { region: ["EU", "US", "R&D x"], channel: ["Online", "Retail"] },
  range: { from: "2024-04-01", to: "2025-03-25" },
};
const state = (d = {}, from = model.range.from, to = model.range.to) => ({ dims: d, from, to });

// Spec 0013 §4: a key set is in the link up to 200 values; one more and the page keeps it but the hash leaves it out.
test("hash: a set of 200 values is serialized, 201 are not, and other filters stay", () => {
  const ids = n => Array.from({ length: n }, (_, i) => i);
  const wide = { dims: { id: {}, region: {} }, options: { id: ids(201), region: ["EU"] }, range: model.range };
  const hashOf = n => serializeHash({ dims: { id: ids(n), region: ["EU"] }, from: model.range.from, to: model.range.to }, wide);
  assert.equal(hashOf(200).split("&").length, 201); // region + 200 ids
  assert.equal(hashOf(201), "#region=EU");
});

test("hash: no active filter is the empty hash; dims follow config order; date only when not the default", () => {
  assert.equal(serializeHash(state(), model), "");
  assert.equal(serializeHash(state({ region: ["EU"] }), model), "#region=EU");
  assert.equal(serializeHash(state({ channel: ["Online"], region: ["EU"] }), model), "#region=EU&channel=Online");
  assert.equal(serializeHash(state({ region: ["EU"] }, "2025-01-01", "2025-02-28"), model), "#region=EU&date=2025-01-01..2025-02-28");
  assert.equal(serializeHash(state({}, "2025-01-01", "2025-02-28"), model), "#date=2025-01-01..2025-02-28");
  assert.equal(serializeHash(state({ region: ["R&D x"] }), model), "#region=R%26D%20x");
});

test("hash: a valid hash parses back to the state, URL-decoded", () => {
  assert.deepEqual(parseHash("#region=EU&channel=Online&date=2025-01-01..2025-02-28", model), state({ region: ["EU"], channel: ["Online"] }, "2025-01-01", "2025-02-28"));
  assert.deepEqual(parseHash("#region=R%26D%20x", model), state({ region: ["R&D x"] }));
  assert.deepEqual(parseHash("", model), state());
  assert.deepEqual(parseHash("#", model), state());
});

// Spec 0007 §6 and acceptance 5: one part per selected value, in option order; each part is checked on its own.
test("hash: a set is one part per value, in option order; repeated keys parse back, unknown values drop, duplicates collapse", () => {
  assert.equal(serializeHash(state({ region: ["EU", "US"] }), model), "#region=EU&region=US");
  assert.equal(serializeHash(state({ channel: ["Online"], region: ["EU", "R&D x"] }, "2025-01-01", "2025-02-28"), model), "#region=EU&region=R%26D%20x&channel=Online&date=2025-01-01..2025-02-28");
  assert.equal(serializeHash(state({ region: [] }), model), "");
  assert.deepEqual(parseHash("#region=EU&region=US&region=XX&channel=Online", model), state({ region: ["EU", "US"], channel: ["Online"] }));
  assert.deepEqual(parseHash("#region=US&channel=Retail&region=EU&region=US", model), state({ region: ["EU", "US"], channel: ["Retail"] }));
  assert.deepEqual(parseHash("#region=EU", model), state({ region: ["EU"] })); // a link from before sets
  assert.deepEqual(parseHash("#region=XX&region=%E0%A4%A&region=US", model), state({ region: ["US"] }));
});

test("hash: every invalid part is ignored and the valid parts still apply", () => {
  assert.deepEqual(parseHash("#country=FR&region=EU", model), state({ region: ["EU"] })); // undeclared dimension
  assert.deepEqual(parseHash("#region=Mars&channel=Retail", model), state({ channel: ["Retail"] })); // unknown value
  assert.deepEqual(parseHash("#region=EU&date=2025-03-01..2025-01-01", model), state({ region: ["EU"] })); // from > to
  assert.deepEqual(parseHash("#date=2025-02-30..2025-03-01", model), state()); // not a calendar date
  assert.deepEqual(parseHash("#date=2025-1-1..2025-03-01", model), state()); // not ISO
  assert.deepEqual(parseHash("#date=2025-03-01..2025-03-01", model), state({}, "2025-03-01", "2025-03-01")); // from = to is allowed
  assert.deepEqual(parseHash("#region=%E0%A4%A&channel=Online&&=x&junk", model), state({ channel: ["Online"] })); // malformed encoding, empty parts
  assert.deepEqual(parseHash("#constructor=EU&__proto__=EU&date=EU", model), state()); // names that exist on every object are not dimensions
  // A declared dimension with such a name is one like any other: its link applies, and no selection is the empty set.
  const teams = { ...model, dims: { ...dims, constructor: { col: "constructor" } }, options: { ...model.options, constructor: ["Ferrari", "McLaren"] } };
  assert.deepEqual(parseHash("#constructor=Ferrari", teams), state({ constructor: ["Ferrari"] }));
  assert.deepEqual(parseHash("#constructor=McLaren&constructor=Ferrari&constructor=EU", teams), state({ constructor: ["Ferrari", "McLaren"] }));
  assert.equal(serializeHash(state({ constructor: ["Ferrari"] }), teams), "#constructor=Ferrari");
  assert.equal(serializeHash(state(), teams), "");
  assert.equal(serializeHash(state({ region: ["EU"] }), teams), "#region=EU");
  assert.deepEqual(expand("WHERE {{filters:f1}}", { dims: {}, from: null, to: null }, teams.dims, null, { f1: ["constructor"] }), { sql: "WHERE TRUE", params: [] });
});

// Spec 0008 §5: `<range>=<min>..<max>`, an absent endpoint empty; ranges follow the dimensions, in config order.
const withRanges = { ...model, ranges: { revenue: { col: "revenue" }, "net margin": { col: "margin" } } };
const rstate = (r, d = {}, from, to) => ({ ...state(d, from, to), ranges: r });

test("hash: a range is `name=min..max`, an open endpoint is empty, and each form parses back", () => {
  assert.equal(serializeHash(rstate({ revenue: { min: 10, max: 20 } }), withRanges), "#revenue=10..20");
  assert.equal(serializeHash(rstate({ revenue: { min: 10, max: null } }), withRanges), "#revenue=10..");
  assert.equal(serializeHash(rstate({ revenue: { min: null, max: 20 } }), withRanges), "#revenue=..20");
  assert.equal(serializeHash(rstate({ revenue: { min: -5, max: 1.5 } }), withRanges), "#revenue=-5..1.5");
  assert.equal(serializeHash(rstate({ revenue: { min: 0, max: 0 } }), withRanges), "#revenue=0..0");
  assert.equal(serializeHash(rstate({}), withRanges), "");
  assert.equal(serializeHash(rstate({ revenue: { min: null, max: null } }), withRanges), "");
  assert.equal(serializeHash(rstate({ "net margin": { min: 0.25, max: null }, revenue: { min: null, max: 20 } }, { region: ["EU"] }, "2025-01-01", "2025-02-28"), withRanges), "#region=EU&revenue=..20&net%20margin=0.25..&date=2025-01-01..2025-02-28");
  assert.deepEqual(parseHash("#revenue=10..20", withRanges), rstate({ revenue: { min: 10, max: 20 } }));
  assert.deepEqual(parseHash("#revenue=10..", withRanges), rstate({ revenue: { min: 10, max: null } }));
  assert.deepEqual(parseHash("#revenue=..20", withRanges), rstate({ revenue: { min: null, max: 20 } }));
  assert.deepEqual(parseHash("#revenue=-5..1.5", withRanges), rstate({ revenue: { min: -5, max: 1.5 } }));
  assert.deepEqual(parseHash("#revenue=0..0", withRanges), rstate({ revenue: { min: 0, max: 0 } })); // min = max is allowed
  assert.deepEqual(parseHash("#region=EU&revenue=..20&net%20margin=0.25..&date=2025-01-01..2025-02-28", withRanges), rstate({ revenue: { min: null, max: 20 }, "net margin": { min: 0.25, max: null } }, { region: ["EU"] }, "2025-01-01", "2025-02-28"));
  assert.deepEqual(parseHash("", withRanges), rstate({}));
  // A number as the state writes it, however large or small.
  for (const n of [1e-7, -2.5e-9, 123456789.125]) assert.deepEqual(parseHash(serializeHash(rstate({ revenue: { min: n, max: null } }), withRanges), withRanges), rstate({ revenue: { min: n, max: null } }), String(n));
});

// Spec 0008 §5 and acceptance 8: a declared name, at least one endpoint, each supplied endpoint a finite number, min <= max.
test("hash: an invalid range part is dropped and the valid parts still apply", () => {
  assert.deepEqual(parseHash("#revenue=20..10&revenue=x..5&date=2025-02-01..2025-02-28", withRanges), rstate({}, {}, "2025-02-01", "2025-02-28")); // acceptance 8
  const bad = ["..", "", "10", "10..20..30", "10...20", "x..5", "5..x", "1e999..", "..-1e999", "NaN..", "Infinity..", "..-Infinity", "0x10..", " 10..", "10 ..", "1,5..2", "10..null", "null..10", "undefined..", "1e..", "--1..", "+1..", ".5..", "5...", "١٠.."];
  for (const value of bad) assert.deepEqual(parseHash(`#region=EU&revenue=${encodeURIComponent(value)}`, withRanges), rstate({}, { region: ["EU"] }), `revenue=${value}`);
  assert.deepEqual(parseHash("#price=1..2&constructor=1..2&__proto__=1..2&revenue=1..2", withRanges), rstate({ revenue: { min: 1, max: 2 } })); // undeclared names
  assert.deepEqual(parseHash("#revenue=1..2&revenue=9..3", withRanges), rstate({ revenue: { min: 1, max: 2 } })); // the invalid one is ignored, not the valid one
  assert.deepEqual(parseHash("#revenue=%E0%A4%A..2&net%20margin=..3", withRanges), rstate({ "net margin": { min: null, max: 3 } })); // malformed encoding
  assert.deepEqual(parseHash("#revenue=1..2&region=EU", model), state({ region: ["EU"] })); // a page without ranges
});

// Spec 0008 revision 3 and acceptance 11: 9007199254740992 and 9007199254740993 are one double but two endpoints.
test("hash: an integer beyond a double keeps its digits, compares by its exact value, and a safe one is a number", () => {
  const [low, high] = ["9007199254740992", "9007199254740993"];
  assert.equal(serializeHash(rstate({ revenue: { min: high, max: high } }), withRanges), "#revenue=9007199254740993..9007199254740993");
  assert.deepEqual(parseHash("#revenue=9007199254740993..9007199254740993", withRanges), rstate({ revenue: { min: high, max: high } }));
  assert.deepEqual(parseHash("#revenue=9007199254740992..9007199254740993", withRanges), rstate({ revenue: { min: low, max: high } }));
  assert.deepEqual(parseHash("#revenue=9007199254740993..9007199254740992", withRanges), rstate({})); // min above max, though equal as doubles
  assert.deepEqual(parseHash("#revenue=-9007199254740993..", withRanges), rstate({ revenue: { min: "-9007199254740993", max: null } }));
  assert.deepEqual(parseHash("#revenue=1.5..9007199254740993", withRanges), rstate({ revenue: { min: 1.5, max: high } }));
  assert.deepEqual(parseHash("#revenue=9007199254740993..1e%2B21", withRanges), rstate({ revenue: { min: high, max: "1000000000000000000000" } }));
  assert.deepEqual(parseHash("#revenue=1e%2B21..9007199254740993", withRanges), rstate({})); // a number above an exact integer
  // The largest safe integer and anything below it stay numbers, in one written form.
  assert.deepEqual(parseHash("#revenue=9007199254740991..", withRanges), rstate({ revenue: { min: 9007199254740991, max: null } }));
  assert.deepEqual(parseHash("#revenue=007..0009007199254740993", withRanges), rstate({ revenue: { min: 7, max: high } }));
  // Finite endpoints outside HUGEINT remain active; the column's domain must not remove them.
  assert.deepEqual(parseHash("#revenue=..170141183460469231731687303715884105727", withRanges), rstate({ revenue: { min: null, max: "170141183460469231731687303715884105727" } }));
  assert.deepEqual(parseHash("#revenue=-170141183460469231731687303715884105728..", withRanges), rstate({ revenue: { min: "-170141183460469231731687303715884105728", max: null } }));
  for (const spelling of ["9007199254740993.0", "9.007199254740993e15"]) assert.deepEqual(parseHash(`#revenue=${spelling}..`, withRanges), rstate({ revenue: { min: high, max: null } }));
  for (const value of ["170141183460469231731687303715884105728", "-170141183460469231731687303715884105729"]) {
    assert.deepEqual(parseHash(`#region=EU&revenue=..${value}`, withRanges), rstate({ revenue: { min: null, max: value } }, { region: ["EU"] }));
    assert.deepEqual(parseHash(`#region=EU&revenue=${value}..`, withRanges), rstate({ revenue: { min: value, max: null } }, { region: ["EU"] }));
  }
  assert.deepEqual(parseHash(`#region=EU&revenue=..${"9".repeat(400)}`, withRanges), rstate({}, { region: ["EU"] }));
});

// Spec 0005 §5: with `layout: tabs` the model carries the number of tabs; the open tab is `tab=<n>` (1-based) when it is not the first.
const tabbed = { ...model, tabs: 2 };

test("hash: the open tab follows the filters as `tab=<n>`, only when it is not the first", () => {
  assert.equal(serializeHash({ ...state({ region: ["EU"] }), tab: 2 }, tabbed), "#region=EU&tab=2");
  assert.equal(serializeHash({ ...state({ region: ["EU"] }, "2025-01-01", "2025-02-28"), tab: 2 }, tabbed), "#region=EU&date=2025-01-01..2025-02-28&tab=2");
  assert.equal(serializeHash({ ...state(), tab: 2 }, tabbed), "#tab=2");
  assert.equal(serializeHash({ ...state({ region: ["EU"] }), tab: 1 }, tabbed), "#region=EU");
  assert.equal(serializeHash({ ...state(), tab: 1 }, tabbed), "");
  assert.deepEqual(parseHash("#region=EU&tab=2", tabbed), { ...state({ region: ["EU"] }), tab: 2 }); // round trip
  assert.deepEqual(parseHash("#tab=2", tabbed), { ...state(), tab: 2 });
});

test("hash: an invalid or out-of-range tab is ignored and the valid parts still apply", () => {
  for (const tab of ["0", "9", "3", "x", "-1", "1.5", "2x", "2e0", "", " 2", "9".repeat(400)]) {
    assert.deepEqual(parseHash(`#region=EU&tab=${encodeURIComponent(tab)}`, tabbed), state({ region: ["EU"] }), `tab=${tab.slice(0, 5)}`);
  }
  assert.deepEqual(parseHash("#tab=2&tab=9", tabbed), { ...state(), tab: 2 }); // the invalid one is ignored, not the valid one
  assert.deepEqual(parseHash("#region=EU&tab=2", model), state({ region: ["EU"] })); // no tabs on the page: nothing to open
});

// Spec 0013 §6: zoom is view metadata, separate from filters and the open tab.
test("hash: a zoom window round-trips separately from filters", () => {
  const page = { ...tabbed, zooms: { days: "date" } };
  const base = { ...state({ region: ["EU"] }), tab: 2 };
  const zoom = { days: { start: "2025-02-01", end: "2025-02-28" } };
  const hash = serializeHash({ ...base, zoom }, page);
  const parts = new URLSearchParams(hash.slice(1));
  assert.equal(parts.get("zoom"), "days:2025-02-01..2025-02-28");
  assert.deepEqual(parseHash(hash, page), { ...base, zoom });
  assert.deepEqual(run("WHERE {{filters:sales}}", { ...base, from: null, to: null, zoom }), { sql: 'WHERE "region" = $1', params: ["EU"] });
  for (const bad of ["days:2025-02-30..2025-03-01", "days:2025-03-01..2025-02-01", "unknown:2025-02-01..2025-02-28"]) {
    assert.deepEqual(parseHash(`#region=EU&tab=2&zoom=${bad}`, page), base);
  }
});

test("hash: legacy zoom dimension values remain filters alongside a viewport", () => {
  const page = { ...tabbed, dims: { ...dims, zoom: { col: "region" } }, options: { ...tabbed.options, zoom: ["North", "days:2025-02-01..2025-02-28"] }, zooms: { days: "date" } };
  for (const [wire, value] of [["North", "North"], ["days%3A2025-02-01..2025-02-28", "days:2025-02-01..2025-02-28"]]) {
    const expected = { ...state({ region: ["EU"], zoom: [value] }), tab: 2, zoom: { days: { start: "2025-02-01", end: "2025-02-28" } } };
    const parsed = parseHash(`#region=EU&zoom=${wire}&tab=2&zoom=days:2025-02-01..2025-02-28`, page);
    assert.deepEqual(parsed, expected);
    assert.deepEqual(parseHash(serializeHash(parsed, page), page), expected);
  }
});

test("hash: a legacy zoom range remains a filter", () => {
  const page = { ...tabbed, ranges: { zoom: { col: "revenue" } }, zooms: { days: "date" } };
  const expected = { ...rstate({ zoom: { min: 1, max: 4 } }, { region: ["EU"] }), tab: 2 };
  assert.deepEqual(parseHash("#region=EU&zoom=1..4&tab=2", page), expected);
  assert.deepEqual(parseHash(serializeHash(expected, page), page), expected);
});

test("hash: mixed-kind group windows independently round-trip", () => {
  // Builder-facing seam: an array denotes the two kinds available under one group key.
  const page = { ...tabbed, zooms: { shared: ["date", "number"] } };
  const link = "#region=EU&tab=2&zoom=shared:2025-02-01..2025-02-28&zoom=shared:1..4";
  const parsed = parseHash(link, page);
  const parts = new URLSearchParams(serializeHash(parsed, page).slice(1));
  assert.equal(parts.get("region"), "EU");
  assert.equal(parts.get("tab"), "2");
  assert.deepEqual(parts.getAll("zoom").sort(), ["shared:1..4", "shared:2025-02-01..2025-02-28"]);
  assert.deepEqual(parseHash(serializeHash(parsed, page), page), parsed);
});

test("sequence: a result for an older number is never painted, and the newest state is the one painted", async () => {
  const gates = [];
  const painted = [];
  const runner = latestWins(async current => {
    const n = gates.length;
    await new Promise(resolve => gates.push(resolve));
    if (current()) painted.push(n);
  });
  runner.change(); // run 0 starts
  const done = runner.change(); // arrives while run 0 is in flight
  runner.change(); // so does this one
  gates[0](); // run 0 finishes after two newer changes: stale, dropped
  await new Promise(r => setImmediate(r));
  assert.equal(gates.length, 2, "the two intermediate changes coalesce into one next run");
  gates[1]();
  await done;
  assert.deepEqual(painted, [1]);
});

test("sequence: a change after the run finished starts a fresh run", async () => {
  let runs = 0;
  const runner = latestWins(async () => void runs++);
  await runner.change();
  await runner.change();
  assert.equal(runs, 2);
});

test("sequence: a failing run does not stop later changes", async () => {
  let runs = 0;
  const runner = latestWins(async () => {
    if (++runs === 1) throw new Error("boom");
  });
  await runner.change().catch(() => {});
  await runner.change();
  assert.equal(runs, 2);
});

// Spec 0018 §4 and acceptance 6: a statement for reading, each bound value written in as a SQL literal.
test("readable writes each bound value in as a literal, a quote doubled", () => {
  assert.equal(readable('SELECT SUM(revenue) AS value FROM sales WHERE "region" = $1', ["EU"]), `SELECT SUM(revenue) AS value FROM sales WHERE "region" = 'EU'`);
  assert.equal(readable("SELECT $1, $2, $3, $4", ["O'Brien", 12.5, true, null]), "SELECT 'O''Brien', 12.5, TRUE, NULL");
  // $10 is the tenth value, not $1 followed by 0; a $ inside a quoted string or identifier is the author's text.
  const ten = Array.from({ length: 10 }, (_, i) => i + 1);
  assert.equal(readable("SELECT $10 + $1", ten), "SELECT 10 + 1");
  assert.equal(readable(`SELECT '$1' AS "$2", $1`, ["x"]), `SELECT '$1' AS "$2", 'x'`);
  // A value that is itself a $n is written once, not replaced again.
  assert.equal(readable("SELECT $1, $2", ["$2", "b"]), "SELECT '$2', 'b'");
  assert.equal(readable("SELECT $1", [12345678901234567890n]), "SELECT 12345678901234567890");
  // The statement round-trips through expand: the region filter as an expanded predicate with its value written in.
  const x = expand("SELECT 1 FROM sales WHERE {{filters:sales}}", { dims: { region: ["EU", "U'S"] } }, { region: { col: "region" } }, null, { sales: ["region"] });
  assert.equal(readable(x.sql, x.params), `SELECT 1 FROM sales WHERE "region" IN ('EU', 'U''S')`);
});

// #437: the one line of an engine error that a page shows or announces. A live or remote source is read through a signed
// URL, and readers are asked to forward the message: no address and nothing that looks like a credential is in it, the
// rest of the sentence is. Expected texts are written by hand; the messages follow DuckDB's shapes.
test("an engine error's line for the page: its first line without any address or credential", () => {
  const shapes = [
    // What a reader needs stays as it is.
    ["Conversion Error: Could not convert string 'x' to INT32", "Conversion Error: Could not convert string 'x' to INT32"],
    ["Binder Error: No function matches '+(TIMESTAMP WITH TIME ZONE, INTERVAL)'\nLINE 1: SELECT secret FROM t", "Binder Error: No function matches '+(TIMESTAMP WITH TIME ZONE, INTERVAL)'"],
    ["Invalid Input Error: boom", "Invalid Input Error: boom"],
    ["Parser Error: syntax error at or near \"::\"", "Parser Error: syntax error at or near \"::\""],
    // Quoted, each way an engine quotes; a space or the quote's own character inside the address.
    ["HTTP Error: HTTP GET error on 'https://acct.blob.core.windows.net/lake/sales.parquet?sv=2024&sig=REVIEWONLY' (HTTP 503)", "HTTP Error: HTTP GET error on '…' (HTTP 503)"],
    ["IO Error: No files found that match the pattern \"gs://bucket/a/*.parquet\"", "IO Error: No files found that match the pattern \"…\""],
    ["IO Error: Cannot open file `r2://bucket/key.parquet`: denied", "IO Error: Cannot open file `…`: denied"],
    ["HTTP Error: HEAD on 'https://host.example/my file.parquet?sig=REVIEWONLY' failed", "HTTP Error: HEAD on '…' failed"],
    ["HTTP Error: HEAD on 'https://host.example/o'brien.parquet?sig=REVIEWONLY' failed", "HTTP Error: HEAD on '…' failed"],
    ["IO Error: could not open file: 'abfss://c@acct.dfs.core.windows.net/t', HTTP GET error on 'https://acct.dfs.core.windows.net/c/t' (HTTP 403 Forbidden).", "IO Error: could not open file: '…', HTTP GET error on '…' (HTTP 403 Forbidden)."],
    // Without quotes, every scheme, in any case, with the punctuation of the sentence around it kept.
    ["IO Error: Cannot open s3://bucket/key.parquet: Access Denied", "IO Error: Cannot open …: Access Denied"],
    ["IO Error: az://container/path/file.parquet is not readable.", "IO Error: … is not readable."],
    ["IO Error: hf://datasets/owner/name/file.parquet not found (see HTTPS://user:pw@host.example/docs)", "IO Error: … not found (see …)"],
    ["HTTP Error: http://127.0.0.1:8080/sales.parquet?X-Amz-Signature=REVIEWONLY&X-Amz-Credential=AKIA returned 503", "HTTP Error: … returned 503"],
    // Percent-encoded, as one address is quoted inside another.
    ["HTTP Error: redirect to https%3A%2F%2Fhost.example%2Fa.parquet%3Fsig%3DREVIEWONLY failed", "HTTP Error: redirect to … failed"],
    ["HTTP Error: redirect to 'https%3a%2f%2fhost.example%2fa.parquet%3fsig%3dREVIEWONLY' failed", "HTTP Error: redirect to '…' failed"],
    // Cut by the line's end, inside its quotes and without any.
    ["HTTP Error: Unable to connect to 'https://host.example/a.parquet?sig=REVIEW\nONLY'", "HTTP Error: Unable to connect to '…"],
    ["HTTP Error: Unable to connect to https://host.example/a.parquet?sig=REVIEW\nONLY", "HTTP Error: Unable to connect to …"],
    // A credential parameter on its own, plain and percent-encoded; the parameter's name says what was there.
    ["Invalid Input Error: option sig=REVIEWONLY&X-Amz-Signature=REVIEWONLY&sv=2024 rejected", "Invalid Input Error: option sig=…&X-Amz-Signature=…&sv=2024 rejected"],
    ["Invalid Input Error: access_token%3DREVIEWONLY rejected, AWSAccessKeyId=REVIEWONLY, password='REVIEWONLY', design=report", "Invalid Input Error: access_token%3D… rejected, AWSAccessKeyId=…, password=…, design=report"],
    ["HTTP Error: 401 for header Authorization: Bearer REVIEWONLY.x-y_z", "HTTP Error: 401 for header Authorization: Bearer …"],
  ];
  for (const [message, expected] of shapes) {
    assert.equal(engineLine(new Error(message)), expected);
    assert.equal(engineLine(message), expected, "a thrown text reads the same");
  }
});
