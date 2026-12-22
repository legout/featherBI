import assert from "node:assert/strict";
import { cliArgs, cliCommand } from "./cli.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const build = (cwd, ...args) => spawnSync(cliCommand, cliArgs(["build", ...args]), { cwd, encoding: "utf8" });

const base = () => ({
  title: "V",
  name: "v",
  sources: { sales: { read: "read_parquet('sales.parquet')" }, targets: { read: "read_parquet('targets.parquet')" } },
  dims: { region: { col: "region", cols: { targets: "region_code" } }, channel: { col: "channel" } },
  date: { col: "order_date", default: "all" },
  tiles: [{ id: "rev", type: "kpi", title: "Revenue", sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }],
});
const tile = t => c => (c.tiles = [{ id: "t1", title: "T", ...t }]);
// Spec 0005 §5: `sections` in place of `tiles`. `kpiTile` is a tile that is valid on its own.
const kpiTile = (id, more) => ({ id, type: "kpi", title: id, sql: "SELECT 1 AS value", ...more });
const sections = (...list) => c => {
  delete c.tiles;
  c.sections = list;
};

// [name, config change, CLI args, expected message]
const cases = [
  ...[
    { page_size: 0 }, { page_size: 500 }, { page_size: 1.5 },
    { fields: { channel: {} } }, { fields: { revenue: { bar: true, heatmap: true } } },
    { fields: { region: { bar: true } } }, { fields: { region: { heatmap: true } } },
    { footer: { region: "sum" } }, { footer: { region: "avg" } },
    { click: "channel" },
  ].map(options => [
    "invalid source table " + JSON.stringify(options),
    tile({ type: "table", source: "sales", columns: ["region", "revenue"], ...options }),
    [], new RegExp('tile "t1".*' + Object.keys(options)[0], "is"),
  ]),
  ["unknown SQL field", tile({ type: "table", sql: "SELECT region FROM sales", fields: { revenue: {} } }), [], /tile "t1".*fields.*revenue/is],
  ["SQL text footer", tile({ type: "table", sql: "SELECT region AS area FROM sales", footer: { area: "avg" } }), [], /tile "t1".*footer.*area/is],
  ["unknown query placement", c => (c.query = "floating"), [], /^(?=[\s\S]*query)(?=[\s\S]*dock)(?=[\s\S]*tab)(?=[\s\S]*false)/i],
  ["unknown header title size", c => (c.header = { title: "huge" }), [], /header\.title/],
  ["numeric query placement 0 (YAML 0 and 0.0 both load as 0)", c => (c.query = 0), [], /^(?=[\s\S]*query)(?=[\s\S]*dock)(?=[\s\S]*tab)(?=[\s\S]*false)/i],
  ["unknown tile type", tile({ type: "gantt", sql: "SELECT 1" }), [], /tile "?t1"?.*type.*gantt/is],
  ["unknown preset", tile({ type: "echarts", preset: "spiral", sql: "SELECT 1 AS x, 1 AS y" }), [], /tile "?t1"?.*preset.*spiral/is],
  ["kpi without value column", tile({ type: "kpi", sql: "SELECT 1 AS total" }), [], /tile "?t1"?.*missing.*value/is],
  ["kpi spark without y", tile({ type: "kpi", sql: "SELECT 1 AS value", spark: "SELECT 1 AS x" }), [], /tile "?t1"?.*missing.*y/is],
  ["donut without value", tile({ type: "echarts", preset: "donut", sql: "SELECT region AS name FROM sales" }), [], /tile "?t1"?.*missing.*value/is],
  ["pareto without y", tile({ type: "echarts", preset: "pareto", sql: "SELECT region AS x FROM sales" }), [], /tile "?t1"?.*missing.*"y"/is],
  ["histogram without hi", tile({ type: "echarts", preset: "histogram", sql: "SELECT 100 AS lo, 3 AS count" }), [], /tile "?t1"?.*missing.*"hi"/is],
  ["candlestick without close", tile({ type: "echarts", preset: "candlestick", sql: "SELECT 'd1' AS x, 1 AS open, 3 AS high, 0 AS low" }), [], /tile "?t1"?.*missing.*"close"/is],
  ["timeline without end", tile({ type: "echarts", preset: "timeline", sql: "SELECT 'M1' AS name, TIMESTAMP '2025-01-06 08:00' AS start" }), [], /tile "?t1"?.*missing.*"end"/is],
  ["pivot without v", tile({ type: "pivot", sql: "SELECT region AS r, channel AS c FROM sales" }), [], /tile "?t1"?.*missing.*v/is],
  ["click on undeclared dim", tile({ type: "echarts", preset: "bar", click: "country", sql: "SELECT region AS x, 1 AS y FROM sales" }), [], /tile "?t1"?.*click.*country.*not declared/is],
  ["table column not in source", tile({ type: "table", source: "sales", columns: ["region", "profit"] }), [], /tile "?t1"?.*profit.*not.*sales/is],
  ["table source unknown", tile({ type: "table", source: "nope", columns: ["x"] }), [], /tile "?t1"?.*source.*nope/is],
  // Spec 0005 §1: a table has exactly one of `source` and `sql`; `columns` belongs to `source`.
  ["table with both source and sql", tile({ type: "table", source: "sales", columns: ["region"], sql: "SELECT region FROM sales" }), [], /tile "?t1"?.*`source`.*`sql`.*not both/is],
  ["table with neither source nor sql", tile({ type: "table" }), [], /tile "?t1"?.*needs.*`source` or `sql`/is],
  ["table with columns and sql", tile({ type: "table", sql: "SELECT region FROM sales", columns: ["region"] }), [], /tile "?t1"?.*`columns`.*not allowed.*`sql`/is],
  // `constructor` is on every object: only the config's own `dims` keys are declared.
  ["sql table click on undeclared dim", tile({ type: "table", click: "constructor", sql: "SELECT region FROM sales" }), [], /tile "?t1"?.*click.*constructor.*not declared/is],
  ["sql table outside the snapshot", tile({ type: "table", sql: "SELECT * FROM other_table" }), [], /tile "?t1"?.*other_table/is],
  ["SQL that fails", tile({ type: "kpi", sql: "SELECT SUM(nope) AS value FROM sales" }), [], /tile "?t1"?.*nope/is],
  ["table outside the snapshot", tile({ type: "kpi", sql: "SELECT count(*) AS value FROM other_table" }), [], /tile "?t1"?.*other_table/is],
  ["file access", tile({ type: "kpi", sql: "SELECT count(*) AS value FROM read_csv('sales.parquet')" }), [], /tile "?t1"?.*(disabled|permission|external)/is],
  ["extension use", tile({ type: "kpi", sql: "SELECT count(*) AS value FROM read_xlsx('x.xlsx')" }), [], /tile "?t1"?/is],
  [
    "aliased join with an unqualified placeholder",
    tile({ type: "kpi", sql: "SELECT SUM(s.revenue) AS value FROM sales s JOIN targets t ON s.region = t.region WHERE {{filters:sales}}" }),
    [],
    /tile "?t1"?.*ambiguous/is,
  ],
  ["placeholder for an unknown table", tile({ type: "kpi", sql: "SELECT 1 AS value WHERE {{filters:ghost}}" }), [], /tile "?t1"?.*ghost/is],
  // Spec 0005 §2: `locale` and the `format` object.
  ["a locale Intl does not support", c => (c.locale = "xx-XX"), [], /locale.*xx-XX/is],
  ["a malformed locale tag", c => (c.locale = "de_DE"), [], /locale.*de_DE/is],
  ["a duplicate locale variant", c => (c.locale = "de-1901-1901"), [], /locale.*de-1901-1901/is],
  ["a locale with a Kelvin sign", c => (c.locale = "da-DK"), [], /locale.*da-DK/is],
  ["an unknown format style", tile({ type: "kpi", sql: "SELECT 1 AS value", format: { style: "money" } }), [], /tile "?t1"?.*format.*style/is],
  ["an unknown format style on a tile without an id", c => (c.tiles = [c.tiles[0], { type: "kpi", sql: "SELECT 1 AS value", format: { style: "money" } }]), [], /tile "?tile 2"?.*format.*style/is],
  ["an unknown format name", tile({ type: "kpi", sql: "SELECT 1 AS value", format: "money" }), [], /tile "?t1"?.*format.*money/is],
  ["format decimals above 6", tile({ type: "kpi", sql: "SELECT 1 AS value", format: { decimals: 7 } }), [], /tile "?t1"?.*decimals/is],
  ["format decimals below 0", tile({ type: "pivot", sql: "SELECT 1 AS r, 1 AS c, 1 AS v", format: { decimals: -1 } }), [], /tile "?t1"?.*decimals/is],
  ["a currency code that is not three letters", tile({ type: "kpi", sql: "SELECT 1 AS value", format: { style: "currency", currency: "EURO" } }), [], /tile "?t1"?.*format.*currency/is],
  ["a dimension named date", c => (c.dims.date = { col: "order_date" }), [], /dims.*date|date.*dimension/is],
  // Spec 0005 §5: every build rejection, and tile errors that name the section and the tile.
  ["both tiles and sections", c => (c.sections = [{ title: "A", tiles: [kpiTile("a")] }]), [], /`tiles`.*`sections`/is],
  ["neither tiles nor sections", c => delete c.tiles, [], /`tiles`.*`sections`/is],
  ["layout without sections", c => (c.layout = "tabs"), [], /`layout`.*`sections`/is],
  ["an unknown layout", c => { sections({ title: "A", tiles: [kpiTile("a")] })(c); c.layout = "grid"; }, [], /layout.*stack.*tabs/is],
  ["a section without a title", sections({ title: "A", tiles: [kpiTile("a")] }, { tiles: [kpiTile("b")] }), [], /section 2.*`title`/is],
  ["a section with an empty title", sections({ title: "", tiles: [kpiTile("a")] }), [], /section 1.*title/is],
  ["a section without tiles", sections({ title: "A", tiles: [kpiTile("a")] }, { title: "B" }), [], /section "B".*`tiles`/is],
  ["a section with no tile", sections({ title: "A", tiles: [kpiTile("a")] }, { title: "B", tiles: [] }), [], /section "B".*tiles.*at least 1/is],
  ["a duplicate section title", sections({ title: "A", tiles: [kpiTile("a")] }, { title: "A", tiles: [kpiTile("b")] }), [], /section "A".*title.*more than one/is],
  ["a tile id used in two sections", sections({ title: "A", tiles: [kpiTile("rev")] }, { title: "B", tiles: [kpiTile("rev")] }), [], /section "B", tile "rev".*id.*more than one/is],
  ["a dimension named tab", c => (c.dims.tab = { col: "channel" }), [], /dims.*`tab`.*reserved/is],
  ["a tile error in a section", sections({ title: "A", tiles: [kpiTile("a")] }, { title: "Detail", tiles: [kpiTile("t1", { type: "echarts", preset: "spiral" })] }), [], /section "Detail", tile "t1".*preset.*spiral/is],
  ["a SQL error in a section tile without an id", sections({ title: "A", tiles: [kpiTile("a")] }, { title: "Detail", tiles: [kpiTile("b"), { type: "kpi", sql: "SELECT SUM(nope) AS value FROM sales" }] }), [], /section "Detail", tile "tile 2".*nope/is], // numbered within its section
  ["a schema error in a section tile", sections({ title: "Detail", tiles: [kpiTile("t1", { format: { style: "money" } })] }), [], /section "Detail", tile "t1".*format.*style/is],
  // Spec 0006 acceptance 6: an unknown `design` or tile `size`.
  ["an unknown design", c => (c.design = "magazine"), [], /design.*classic-bi.*market-desk.*timetable-board.*visible-grid.*report.*explorer/is],
  ["an unknown tile size", tile({ type: "kpi", sql: "SELECT 1 AS value", size: "huge" }), [], /tile "?t1"?.*size.*small.*medium.*large.*wide/is],
  // Spec 0018 §1: parameters. Every rejection names the key, and a placeholder the tile.
  ["a parameter without a type", c => (c.params = { growth: { default: 5 } }), [], /params\.growth.*type/is],
  ["a parameter of an unknown type", c => (c.params = { growth: { type: "text", default: "x" } }), [], /params\.growth\.type.*number.*choice/is],
  ["a number parameter without a default", c => (c.params = { growth: { type: "number" } }), [], /params\.growth.*default/is],
  ["a number parameter whose default is text", c => (c.params = { growth: { type: "number", default: "5" } }), [], /params\.growth\.default.*number/is],
  ["a number parameter with min above max", c => (c.params = { growth: { type: "number", default: 5, min: 10, max: 0 } }), [], /params\.growth.*min.*max/is],
  ["a number parameter whose default is outside min and max", c => (c.params = { growth: { type: "number", default: 50, min: 0, max: 20 } }), [], /params\.growth\.default.*between/is],
  ["a number parameter with a step of 0", c => (c.params = { growth: { type: "number", default: 5, step: 0 } }), [], /params\.growth\.step.*greater than 0/is],
  ["a number parameter whose default is off the step grid", c => (c.params = { growth: { type: "number", default: 7, min: 0, step: 5 } }), [], /params\.growth\.default.*step/is],
  ["a number parameter whose large default is off the step grid", c => (c.params = { growth: { type: "number", default: 1000000000.5, step: 1 } }), [], /params\.growth\.default.*step/is],
  // Spec 0018 §5 and acceptance 7: `labels` names known keys and keeps each text's slots.
  ["a label with an unknown key", c => (c.labels = { nope: "x" }), [], /labels.*`nope`/is],
  ["a label that drops a required slot", c => (c.labels = { filtersCount: "Filter" }), [], /labels\.filtersCount.*\{n\}/is],
  ["a label that is no text", c => (c.labels = { reset: 3 }), [], /labels\.reset/is],
  ["a label with a slot its key does not have", c => (c.labels = { reset: "Reset {n}" }), [], /labels\.reset.*\{n\}/is],
  // Spec 0018 §3 and acceptance 5: a text tile's values each fit `{{value:…}}`, one row with one `value` column.
  ["a text value the markdown uses but values lacks", tile({ type: "text", markdown: "Total {{value:missing}}.", values: { rev: { sql: "SELECT 1 AS value" } } }), [], /tile "?t1"?.*missing/is],
  ["a text value nobody uses", tile({ type: "text", markdown: "Total {{value:rev}}.", values: { rev: { sql: "SELECT 1 AS value" }, spare: { sql: "SELECT 2 AS value" } } }), [], /tile "?t1"?.*spare.*not used/is],
  ["a text value with two columns", tile({ type: "text", markdown: "Total {{value:rev}}.", values: { rev: { sql: "SELECT 1 AS value, 2 AS other" } } }), [], /tile "?t1"?.*rev.*one column/is],
  ["a text value without a value column", tile({ type: "text", markdown: "Total {{value:rev}}.", values: { rev: { sql: "SELECT 1 AS total" } } }), [], /tile "?t1"?.*rev.*value/is],
  ["a text value whose name is no identifier", tile({ type: "text", markdown: "Total {{value:rev}}.", values: { "the rev": { sql: "SELECT 1 AS value" } } }), [], /tile "?t1"?.*the rev/is],
  ["a text value with an unknown format", tile({ type: "text", markdown: "Total {{value:rev}}.", values: { rev: { sql: "SELECT 1 AS value", format: "money" } } }), [], /tile "?t1"?.*rev.*format/is],
  ["a {{value:…}} in a text tile without values", tile({ type: "text", markdown: "Total {{value:rev}}." }), [], /tile "?t1"?.*rev/is],
  // Spec 0018 §2 and acceptance 4: a control tile's list names declared inputs, each once.
  ["a control tile naming nothing declared", tile({ type: "control", controls: ["nope"] }), [], /tile "?t1"?.*controls.*nope/is],
  ["a control tile naming one input twice", tile({ type: "control", controls: ["region", "region"] }), [], /tile "?t1"?.*controls.*region.*twice/is],
  ["a control tile with an empty list", tile({ type: "control", controls: [] }), [], /tile "?t1"?.*controls/is],
  ["a control tile without a list", tile({ type: "control" }), [], /tile "?t1"?.*controls/is],
  ["a control tile naming date without a date", c => (delete c.date, tile({ type: "control", controls: ["date"] })(c)), [], /tile "?t1"?.*controls.*date/is],
  ["a choice parameter without options", c => (c.params = { scenario: { type: "choice", options: [], default: "base" } }), [], /params\.scenario\.options/is],
  ["a choice parameter with repeated options", c => (c.params = { scenario: { type: "choice", options: ["base", "base"], default: "base" } }), [], /params\.scenario\.options.*more than once/is],
  ["a choice parameter with options of two types", c => (c.params = { scenario: { type: "choice", options: ["base", 2], default: "base" } }), [], /params\.scenario\.options.*one type/is],
  ["a choice parameter whose default is not an option", c => (c.params = { scenario: { type: "choice", options: ["base", "best"], default: "worst" } }), [], /params\.scenario\.default.*options/is],
  ["a parameter with an unknown key", c => (c.params = { growth: { type: "number", default: 5, unit: "%" } }), [], /params\.growth.*unknown key.*unit/is],
  ["a parameter named like a dimension", c => (c.params = { region: { type: "number", default: 5 } }), [], /params.*`region`.*dimension/is],
  ["a parameter named like a range filter", c => { c.ranges = { amount: { col: "revenue" } }; c.params = { amount: { type: "number", default: 5 } }; }, [], /params.*`amount`.*range/is],
  ["a parameter named date", c => (c.params = { date: { type: "number", default: 5 } }), [], /params.*`date`.*reserved/is],
  ["a parameter named zoom", c => (c.params = { zoom: { type: "number", default: 5 } }), [], /params.*`zoom`.*reserved/is],
  ["a parameter name that is no identifier", c => (c.params = { "growth rate": { type: "number", default: 5 } }), [], /params.*growth rate/is],
  ["an unknown parameter in tile SQL", tile({ type: "kpi", sql: "SELECT {{param:nope}} AS value" }), [], /tile "?t1"?.*\{\{param:nope\}\}/is],
  ["a parameter in tile SQL without params", tile({ type: "kpi", sql: "SELECT {{param:growth}} AS value" }), [], /tile "?t1"?.*param:growth/is],
  ["an unknown parameter in a KPI's compare", tile({ type: "kpi", sql: "SELECT 1 AS value", compare: "SELECT {{param:nope}} AS value" }), [], /tile "?t1"?.*param:nope/is],
  // Spec 0008 §1 and acceptance 7: every range rejection names the key.
  ["a range named like a dimension", c => (c.ranges = { region: { col: "revenue" } }), [], /ranges.*`region`.*dimension/is],
  ["a range named date", c => (c.ranges = { date: { col: "revenue" } }), [], /ranges.*`date`.*reserved/is],
  ["a range named tab", c => (c.ranges = { tab: { col: "revenue" } }), [], /ranges.*`tab`.*reserved/is],
  ["a range column missing from every source", c => (c.ranges = { amount: { col: "profit" } }), [], /ranges.*amount.*profit.*not in any source/is],
  ["a range per-table column that is missing", c => (c.ranges = { amount: { cols: { sales: "profit" } } }), [], /ranges.*amount.*profit.*not in any source/is],
  ["a non-numeric range column", c => (c.ranges = { amount: { col: "channel" } }), [], /ranges.*amount.*channel.*not numeric/is],
  ["a date range column", c => (c.ranges = { amount: { col: "order_date" } }), [], /ranges.*amount.*order_date.*not numeric/is],
  ["a range that is numeric in one table only", c => (c.ranges = { amount: { col: "revenue", cols: { targets: "region_code" } } }), [], /ranges.*amount.*region_code.*not numeric/is],
  // A list of numbers is not a number, also when it has no value to trip over.
  ["a range over a list column", c => { c.sources.lists = { read: "(SELECT [1, 2] AS samples)" }; c.ranges = { band: { col: "samples" } }; }, [], /ranges.*band.*samples.*INTEGER\[\].*not numeric/is],
  ["a range over an all-null list column", c => { c.sources.lists = { read: "(SELECT NULL::INTEGER[] AS samples)" }; c.ranges = { band: { col: "samples" } }; }, [], /ranges.*band.*samples.*INTEGER\[\].*not numeric/is],
  ["a range without a column", c => (c.ranges = { amount: {} }), [], /ranges\.amount/is],
  ["a range with an unknown key", c => (c.ranges = { amount: { col: "revenue", min: 0 } }), [], /ranges\.amount.*unknown key.*min/is],
  // Spec 0008 §3: the zoom switch is boolean; omitted means on, false hides zoom.
  ["zoom must be a boolean", tile({ type: "echarts", preset: "line", zoom: "false", sql: "SELECT order_date AS x, SUM(revenue) AS y FROM sales GROUP BY 1" }), [], /config.*zoom.*boolean/is],
  // Spec 0008 §2 and acceptance 7: every brush rejection names the tile.
  ["brush on another preset", tile({ type: "echarts", preset: "bar", brush: "date", sql: "SELECT order_date AS x, SUM(revenue) AS y FROM sales GROUP BY 1" }), [], /tile "?t1"?.*brush.*line, area.*scatter/is],
  ["brush on a tile that is no chart", tile({ type: "kpi", brush: "date", sql: "SELECT 1 AS value" }), [], /tile "?t1"?.*brush.*line, area.*scatter/is],
  ["brush on an undeclared target", tile({ type: "echarts", preset: "line", brush: "country", sql: "SELECT region AS x, 1 AS y FROM sales" }), [], /tile "?t1"?.*brush.*country.*not/is],
  // `constructor` is on every object: only the config's own `dims` and `ranges` keys are declared.
  ["brush on a name every object has", tile({ type: "echarts", preset: "line", brush: "constructor", sql: "SELECT region AS x, 1 AS y FROM sales" }), [], /tile "?t1"?.*brush.*constructor.*not/is],
  ["brush: date without a date in the config", c => (delete c.date, tile({ type: "echarts", preset: "line", brush: "date", sql: "SELECT order_date AS x, SUM(revenue) AS y FROM sales GROUP BY 1" })(c)), [], /tile "?t1"?.*brush.*date.*`date`/is],
  ["brush: date with an x that is no date", tile({ type: "echarts", preset: "line", brush: "date", sql: "SELECT strftime(order_date, '%Y-%m') AS x, SUM(revenue) AS y FROM sales GROUP BY 1" }), [], /tile "?t1"?.*brush.*date.*x.*VARCHAR/is],
  ["brush: date with an x that is a list of dates", tile({ type: "echarts", preset: "line", brush: "date", sql: "SELECT [order_date] AS x, SUM(revenue) AS y FROM sales GROUP BY 1" }), [], /tile "?t1"?.*brush.*date.*x.*DATE\[\]/is],
  ["brush on a range with an x that is no number", c => { c.ranges = { amount: { col: "revenue" } }; tile({ type: "echarts", preset: "line", brush: "amount", sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1" })(c); }, [], /tile "?t1"?.*brush.*amount.*x.*VARCHAR.*numeric/is],
  // Spec 0013 §4: a table offers no Lasso, so it names no key (and `excluded` must not drop the filter from its SQL).
  ["lasso on a table", c => { c.dims.id = { col: "region" }; tile({ type: "table", lasso: "id", sql: "SELECT region FROM sales WHERE {{filters:sales}}" })(c); }, [], /tile "?t1"?.*lasso.*scatter/is],
  ["lasso on a vega tile", c => { c.dims.id = { col: "region" }; tile({ type: "vega", lasso: "id", spec: { mark: "bar", encoding: { x: { field: "id" }, y: { field: "n" } } }, sql: "SELECT region AS id, COUNT(*) AS n FROM sales WHERE {{filters:sales}} GROUP BY 1" })(c); }, [], /tile "?t1"?.*lasso.*ECharts scatter/is],
  ["a two-target brush outside scatter", c => { c.ranges = { amount: { col: "revenue" } }; tile({ type: "echarts", preset: "line", brush: ["date", "amount"], sql: "SELECT order_date AS x, SUM(revenue) AS y FROM sales GROUP BY 1" })(c); }, [], /tile "?t1"?.*brush.*two.*scatter/is],
  ["brush together with click", tile({ type: "echarts", preset: "line", brush: "region", click: "region", sql: "SELECT region AS x, SUM(revenue) AS y FROM sales GROUP BY 1" }), [], /tile "?t1"?.*`brush`.*`click`/is],
  ["a scatter brush whose y target is no range", tile({ type: "echarts", preset: "scatter", brush: ["date", "region"], sql: "SELECT order_date AS x, revenue AS y FROM sales" }), [], /tile "?t1"?.*brush.*region.*y.*range/is],
  ["a scatter brush whose y is no number", c => { c.ranges = { amount: { col: "revenue" } }; tile({ type: "echarts", preset: "scatter", brush: ["date", "amount"], sql: "SELECT order_date AS x, region AS y FROM sales" })(c); }, [], /tile "?t1"?.*brush.*amount.*y.*VARCHAR.*numeric/is],
  ["--offline with --split", () => {}, ["--offline", "--split"], /--offline.*--split|--split.*--offline/is],
  // Spec 0015 §1 and acceptance 8: every openable-source rejection names the source and the key.
  // The schema checks the last two (like `ranges`), so their sample is the copied sales.parquet and the build reads it first.
  ["open without {{file}} in read", c => (c.sources.ofen = { open: { sample: "sales.parquet" }, read: "read_parquet('sales.parquet')" }), [], /source "ofen".*`read`.*\{\{file\}\}/is],
  ["open with attach", c => (c.sources.ofen = { open: { sample: "sales.parquet" }, attach: "sales.duckdb", table: "t" }), [], /source "ofen".*`open`.*`read`.*`attach`/is],
  ["a remote open sample", c => (c.sources.ofen = { open: { sample: "s3://bucket/sales.parquet" }, read: "read_parquet({{file}})" }), [], /source "ofen".*`open\.sample`.*local/is],
  ["a mixed open sample", c => (c.sources.ofen = { open: { sample: ["a.csv", "b.xlsx"] }, read: "read_csv({{file}})" }), [], /source "ofen".*`open\.sample`.*mix.*\.csv.*\.xlsx/is],
  ["an unknown key in open", c => (c.sources.ofen = { open: { sample: "sales.parquet", colour: "red" }, read: "read_parquet({{file}})" }), [], /config\.sources\.ofen\.open.*unknown key.*colour/is],
  ["an open start other than sample or empty", c => (c.sources.ofen = { open: { sample: "sales.parquet", start: "none" }, read: "read_parquet({{file}})" }), [], /config\.sources\.ofen\.open.*start.*sample.*empty/is],
  ["an open sample that matches no files", c => (c.sources.ofen = { open: { sample: "nope.csv" }, read: "read_csv({{file}})" }), [], /source "ofen".*`open\.sample`.*matched no files/is],
  ["an open sample with one missing file", c => (c.sources.ofen = { open: { sample: ["sales.parquet", "missing.parquet"] }, read: "read_parquet({{file}})" }), [], /source "ofen".*`open\.sample`.*matched no files.*missing\.parquet/is],
  ["an open sample of an unsupported type", c => (c.sources.ofen = { open: { sample: "a.xls" }, read: "read_xls({{file}})" }), [], /source "ofen".*`open\.sample`.*accepts.*\.xls/is],
  ...["data", "dataset", "datasetIndex", "encode", "links", "nodes", "source"].map(k => [
    `option key binds data: ${k}`,
    tile({ type: "echarts", preset: "bar", sql: "SELECT region AS x, 1 AS y FROM sales", option: { [k]: [] } }),
    [],
    new RegExp(`tile "?t1"?.*option.*"${k}".*data`, "is"),
  ]),
];

// Spec 0018 §1 and acceptance 1: a config with parameters builds, and the page binds each at its default (hand README:
// revenue 2,260.50; × 1.1 = 2,486.55, × 1.5 for the "best" scenario is not the default).
test("a config with parameters builds and its page uses the defaults", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-params-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'EU' AS region, 'EU' AS region_code, 100 AS target) TO 'targets.parquet'"], { cwd: tmp });
    const config = base();
    config.params = { growth: { type: "number", default: 10, min: 0, max: 50, step: 5 }, scenario: { type: "choice", options: ["base", "best"], default: "base" } };
    config.tiles.push({ id: "grown", type: "kpi", title: "Grown", sql: "SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) * CASE {{param:scenario}} WHEN 'best' THEN 1.5 ELSE 1 END AS value FROM sales WHERE {{filters:sales}}" });
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const r = build(tmp, "dashboard.yaml", "--out", "page.html");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const html = fs.readFileSync(path.join(tmp, "page.html"), "utf8");
    assert.match(html, /"params":\{"growth":\{"type":"number","default":10,"min":0,"max":50,"step":5\}/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

for (const [name, change, args, expected] of cases) {
  test(`build rejects: ${name}`, () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
    try {
      fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
      execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'EU' AS region, 'EU' AS region_code, 100 AS target) TO 'targets.parquet'"], { cwd: tmp });
      const config = base();
      change(config);
      fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
      const r = build(tmp, "dashboard.yaml", ...args);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stderr, expected);
      assert.equal(fs.existsSync(path.join(tmp, "dist")), false, "no dist output");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

test("a free scatter with one `series` object builds with a lasso", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'EU' AS region, 'EU' AS region_code, 100 AS target) TO 'targets.parquet'"], { cwd: tmp });
    const config = base();
    config.tiles = [{ id: "t1", type: "echarts", title: "T", lasso: "region", bind: { x: "x", y: "y" }, option: { series: { type: "scatter" } }, sql: "SELECT revenue AS x, revenue AS y, region FROM sales WHERE {{filters:sales}}" }];
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const r = build(tmp, "dashboard.yaml");
    assert.equal(r.status, 0, r.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a valid config with filters, an alias and a join builds", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'EU' AS region, 'EU' AS region_code, 100 AS target) TO 'targets.parquet'"], { cwd: tmp });
    const config = base();
    config.locale = "de-DE";
    config.design = "visible-grid";
    // Spec 0008 §1: a range over a DECIMAL and an integer column, one tile excluding it.
    config.ranges = { amount: { col: "revenue", cols: { targets: "target" } } };
    config.tiles[0].exclude = ["amount"];
    config.tiles[0].size = "wide";
    config.tiles[0].format = { style: "currency", currency: "EUR", decimals: 6, unit: "net" };
    config.tiles.push(
      { id: "share", type: "kpi", title: "Share", format: "percent", sql: "SELECT 0.25 AS value" },
      {
        id: "bar",
        type: "echarts",
        preset: "bar",
        title: "Bar",
        click: "region",
        sql: "SELECT s.region AS x, SUM(s.revenue) AS y, 'revenue' AS series FROM sales s WHERE {{filters:sales AS s}} GROUP BY 1 UNION ALL SELECT region_code, target, 'target' FROM targets WHERE {{filters:targets}}",
      },
      { id: "trend", type: "echarts", preset: "line", title: "Trend", select: { x: "date" }, sql: "SELECT order_date AS x, revenue AS y FROM sales WHERE {{filters:sales}}" },
      { id: "tbl", type: "table", title: "Rows", source: "sales", columns: ["order_date", "region", "revenue"],
        page_size: 5, search: false, filters: true, summaries: "stats", selection: "multi", click: "region",
        fields: { revenue: { label: "Rev", format: "currency", align: "right", bar: true }, region: { link: true, wrap: false, freeze: "left", hidden: true } },
        footer: { revenue: "sum", region: "count" } },
      { id: "ids", type: "table", page_size: 50, sql: "SELECT id FROM range(1500) t(id)", fields: { id: { heatmap: true } }, footer: { id: "avg" } },
      { id: "heat", type: "pivot", heatmap: true, sql: "SELECT region AS r, channel AS c, revenue AS v FROM sales" },
      { id: "sqltbl", type: "table", title: "By region", click: "region", sql: "SELECT region, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
      // Spec 0008 §2: every brush target kind on its presets.
      { id: "days", type: "echarts", preset: "line", title: "Days", brush: "date", sql: "SELECT order_date AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
      { id: "regions", type: "echarts", preset: "area", title: "Regions", brush: "region", sql: "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
      { id: "amounts", type: "echarts", preset: "line", title: "Amounts", brush: "amount", sql: "SELECT revenue AS x, COUNT(*) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1" },
      { id: "cloud", type: "echarts", preset: "scatter", title: "Cloud", brush: ["date", "amount"], sql: "SELECT order_date AS x, revenue AS y FROM sales WHERE {{filters:sales}}" },
    );
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const r = build(tmp, "dashboard.yaml");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(tmp, "dist", "v.html")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a range over DECIMAL and BIGINT tables builds with overall bounds", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
  try {
    const config = {
      title: "Mixed", name: "mixed",
      sources: {
        actuals: { read: "(SELECT 1.25::DECIMAL(38,20) AS amount)" },
        limits: { read: "(SELECT 9223372036854775807::BIGINT AS amount)" },
      },
      ranges: { amount: { col: "amount" } },
      tiles: [
        { type: "kpi", title: "Actuals", sql: "SELECT COUNT(*) AS value FROM actuals WHERE {{filters:actuals}}" },
        { type: "kpi", title: "Limits", sql: "SELECT COUNT(*) AS value FROM limits WHERE {{filters:limits}}" },
      ],
    };
    fs.writeFileSync(path.join(tmp, "mixed.yaml"), JSON.stringify(config));
    const r = build(tmp, "mixed.yaml");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(tmp, "dist", "mixed.html")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a styling-only option still builds", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    execFileSync("duckdb", ["-no-agent", "-c", "COPY (SELECT 'EU' AS region, 'EU' AS region_code, 100 AS target) TO 'targets.parquet'"], { cwd: tmp });
    const config = base();
    config.locale = "en-US-u-nu-latn";
    config.tiles.push({ id: "styled", type: "echarts", preset: "bar", title: "Styled", sql: "SELECT region AS x, 1 AS y FROM sales", option: { series: [{ name: "Revenue", itemStyle: { color: "#c0392b" } }] } });
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const r = build(tmp, "dashboard.yaml");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(tmp, "dist", "v.html")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
