// Spec 0013 §1 and §3: `click:`, `brush:` and `select:` normalize to one `select` the page reads, and a tile leaves out its own
// targets only when it has no `click`. Built with the real CLI; expected values are worked from the spec.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";
import { excluded } from "../src/featherbi/assets/filters.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const q = "SELECT region AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1";

test("click, brush and select normalize to the same targets; excluded leaves out select but never a click tile's own", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selection-test-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
    const tiles = [
      { id: "click", type: "echarts", preset: "bar", title: "A", click: "region", sql: q },
      { id: "select", type: "echarts", preset: "bar", title: "B", select: "region", sql: q },
      { id: "brushDate", type: "echarts", preset: "line", title: "C", brush: "date", sql: "SELECT order_date AS x, 1 AS y FROM sales WHERE {{filters:sales}}" },
      { id: "selectDate", type: "echarts", preset: "line", title: "D", select: "date", sql: "SELECT order_date AS x, 1 AS y FROM sales WHERE {{filters:sales}}" },
      { id: "brushTwo", type: "echarts", preset: "scatter", title: "E", brush: ["date", "amount"], sql: "SELECT order_date AS x, revenue AS y FROM sales WHERE {{filters:sales}}" },
      { id: "selectTwo", type: "echarts", preset: "scatter", title: "F", select: { x: "date", y: "amount" }, sql: "SELECT order_date AS x, revenue AS y FROM sales WHERE {{filters:sales}}" },
      { id: "clickPair", type: "echarts", preset: "heatmap", title: "G", click: ["region", "channel"], sql: "SELECT region AS x, channel AS y, 1 AS value FROM sales WHERE {{filters:sales}}" },
      { id: "reversed", type: "echarts", preset: "heatmap", title: "I", select: { y: "channel", x: "region" }, sql: "SELECT region AS x, channel AS y, 1 AS value FROM sales WHERE {{filters:sales}}" },
      { id: "stacked", type: "echarts", preset: "stacked-bar", title: "J", select: { x: "channel", color: "region" }, sql: "SELECT channel AS x, SUM(revenue) AS y, region AS series FROM sales WHERE {{filters:sales}} GROUP BY 1, 3" },
      { id: "freeRange", type: "echarts", title: "K", select: { x: "amount" }, bind: { x: "revenue", y: "n" }, option: { series: [{ type: "scatter" }] }, sql: "SELECT revenue, 1 AS n FROM sales WHERE {{filters:sales}}" },
      { id: "horizontal", type: "echarts", preset: "hbar", title: "M", select: { x: "amount", y: "channel" }, sql: "SELECT channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1" },
      { id: "hbarClick", type: "echarts", preset: "hbar", title: "N", click: "channel", sql: "SELECT channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1" },
      { id: "hbarScalar", type: "echarts", preset: "hbar", title: "O", select: "channel", sql: "SELECT channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1" },
      { id: "hbarRange", type: "echarts", preset: "hbar", title: "P", select: "amount", sql: "SELECT channel AS x, SUM(revenue) AS y FROM sales WHERE {{filters:sales}} GROUP BY 1" },
      { id: "free", type: "echarts", title: "H", select: "channel", bind: { x: "channel", y: "v" }, option: { series: [{ type: "bar" }] }, sql: "SELECT channel, 1 AS v FROM sales WHERE {{filters:sales}}" },
    ];
    const config = { title: "S", name: "s", sources: { sales: { read: "read_parquet('sales.parquet')" } }, dims: { region: { col: "region" }, channel: { col: "channel" } }, ranges: { amount: { col: "revenue" } }, date: { col: "order_date", default: "all" }, tiles };
    fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
    const r = spawnSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: tmp, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(path.join(tmp, "dist", "s.html"), "utf8");
    const page = JSON.parse(html.match(/<script[^>]*id="dashboard"[^>]*>([\s\S]*?)<\/script>/)[1]);
    const by = Object.fromEntries(page.tiles.map(t => [t.id, t]));
    assert.deepEqual(by.click.select, { x: "region" });
    assert.deepEqual(by.select.select, { x: "region" });
    assert.deepEqual(by.brushDate.select, { x: "date" });
    assert.deepEqual(by.selectDate.select, { x: "date" });
    assert.deepEqual(by.brushTwo.select, { x: "date", y: "amount" });
    assert.deepEqual(by.selectTwo.select, { x: "date", y: "amount" });
    assert.deepEqual(by.clickPair.select, { x: "region", y: "channel" });
    assert.deepEqual(by.free.select, { x: "channel" });
    assert.deepEqual(by.horizontal.select, { x: "amount", y: "channel" }); // physical x is SQL y (a number), physical y is SQL x (text)
    assert.deepEqual(by.hbarRange.select, { x: "amount" }); // a range shorthand is the physical x axis (SQL y)
    assert.deepEqual(by.hbarClick.select, { y: "channel" });
    assert.deepEqual(by.hbarScalar.select, by.hbarClick.select); // a scalar names the category, as `click: channel` does
    assert.deepEqual(by.reversed.select, { y: "channel", x: "region" });
    assert.deepEqual(excluded(by.stacked), ["channel", "region"]);
    assert.deepEqual(excluded(by.freeRange), ["amount"]);
    assert.deepEqual(excluded(by.select), ["region"]);
    assert.deepEqual(excluded(by.brushTwo), ["date", "amount"]);
    assert.deepEqual(excluded(by.selectTwo), ["date", "amount"]);
    assert.deepEqual(excluded(by.click), []); // a legacy click tile still filters itself
    assert.deepEqual(excluded(by.clickPair), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Spec 0013 §3: a role names a column the result has, of a type its target takes; the list form has two items.
for (const [name, extra, expected] of [
  ["a free bar with no x binding", { title: "L", select: { x: "region" }, bind: { y: "revenue" }, option: { series: [{ type: "bar" }] }, sql: "SELECT revenue FROM sales WHERE {{filters:sales}}" }, /tile "?t1"?.*role "x".*bind/is],
  ["a role the preset has no column for", { preset: "bar", title: "L", select: { name: "region" }, sql: q }, /tile "?t1"?.*role "name".*bar/is],
  ["a one-item list", { preset: "scatter", title: "L", select: ["date"], sql: "SELECT order_date AS x, revenue AS y FROM sales" }, /tile "?t1"?.*`select`.*list of two/is],
  ["a numeric range on a gauge, which has no axis", { preset: "gauge", title: "G", select: "amount", sql: "SELECT SUM(revenue) AS value FROM sales" }, /tile "?t1"?.*gauge preset has no axis to span/is],
  ["a range on a text column", { type: "echarts", title: "L", select: { x: "amount" }, bind: { x: "channel", y: "n" }, option: { series: [{ type: "bar" }] }, sql: "SELECT channel, 1 AS n FROM sales" }, /tile "?t1"?.*amount.*role "x".*not numeric/is],
]) {
  test(`build rejects select: ${name}`, () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selection-test-"));
    try {
      fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
      const config = { title: "S", name: "s", sources: { sales: { read: "read_parquet('sales.parquet')" } }, dims: { region: { col: "region" }, channel: { col: "channel" } }, ranges: { amount: { col: "revenue" } }, date: { col: "order_date", default: "all" }, tiles: [{ id: "t1", type: "echarts", ...extra }] };
      fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify(config));
      const r = spawnSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: tmp, encoding: "utf8" });
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stderr, expected);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}
