// Spec 0019 §1: validate against real tables, but don't ship live data.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { cliArgs, cliCommand } from "./cli.mjs";
import { lake } from "./lake.mjs";

test("live sources carry contracts, not snapshots or build-time filter values", async t => {
  const { dir, url, close } = await lake();
  t.after(close);
  const out = path.join(dir, "page.html");
  const build = (sources, tile, ...args) => {
    fs.writeFileSync(path.join(dir, "page.yaml"), JSON.stringify({
      title: "Sales", sources, dims: { region: { col: "region" } }, date: { col: "order_date", default: "all" },
      ranges: { amount: { col: "revenue" } }, tiles: [{ title: "Total", type: "kpi", ...tile }],
    }));
    return promisify(execFile)(cliCommand, cliArgs(["build", "page.yaml", "--out", out, ...args]), { cwd: dir });
  };
  const raw = { live: { parquet: `${url}/sales.parquet?part=1`, hive: false } };
  const sources = {
    sales: raw, events: { live: { iceberg: `${url}/ice` } },
    orders: { live: { ducklake: `${url}/web.ducklake`, table: "sales" } },
    fixed: { read: "(SELECT 1 AS id)" },
  };
  await build(sources, { sql: "SELECT (SELECT sum(revenue) FROM sales WHERE {{filters:sales}}) + (SELECT sum(revenue) FROM events) + (SELECT sum(revenue) FROM orders) AS value" });
  const html = fs.readFileSync(out, "utf8");
  const data = JSON.parse(html.match(/id="dashboard">([^<]+)</)[1]);
  assert.deepEqual(Object.keys(data.snapshots), ["fixed"]);
  assert.deepEqual(data.live.sales, { format: "parquet", url: raw.live.parquet, hive: false, contract: [
    { name: "order_date", type: "DATE" }, { name: "region", type: "VARCHAR" },
    { name: "channel", type: "VARCHAR" }, { name: "revenue", type: "DECIMAL(10,2)" },
  ] });
  assert.equal(data.live.events.format, "iceberg");
  assert.equal(data.live.orders.table, "sales");
  assert.deepEqual(data.filters.options.region, []);
  assert.equal(data.filters.limits.amount.max, null);
  assert.ok(!html.includes("2025-03-25"));

  fs.unlinkSync(out);
  const invalid = async (source, reason, tile = { sql: "SELECT sum(revenue) AS value FROM sales" }, ...args) => {
    await assert.rejects(build({ sales: source }, tile, ...args), e => {
      assert.match(e.stderr, /sales|tile "tile 1"/);
      assert.match(e.stderr, reason);
      return true;
    });
    assert.ok(!fs.existsSync(out));
  };
  await invalid({ live: { ...raw.live, iceberg: `${url}/ice` } }, /one.*format|exactly one/i);
  await invalid({ ...raw, read: "'sales.parquet'" }, /read/);
  await invalid({ live: { ducklake: `${url}/web.ducklake` } }, /table/);
  await invalid({ live: { ducklake: `${url}/local.ducklake`, table: "sales" } }, /data_path/);
  for (const parquet of ["ftp://host/data.parquet", "s3://bucket/data.parquet", "http://example.org/data.parquet", "https://user:pass@host/data.parquet", `${url}/*.parquet`]) {
    await invalid({ live: { parquet } }, /live.parquet/);
  }
  await invalid(raw, /--remote/, undefined, "--remote", "s3://bucket/data");
  await build({ sales: raw }, { type: "table", source: "sales", columns: ["region"], click: "region" });
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8").match(/id="dashboard">([^<]+)</)[1]).snapshots, {});
  fs.unlinkSync(out);
  await invalid(raw, /absent/, { sql: "SELECT sum(absent) AS value FROM sales" });
  await invalid({ live: { parquet: `${url}/missing.parquet` } }, /404/);
});
