import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "./vendor/yaml/index.js";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const refs = path.join(root, "skill/featherbi/references");
const SECTIONS = ["Detection signals", "Interview questions", "Figures", "Tile ideas", "Traps"];
const INDUSTRY = ["sensor-time-series", "end-of-line-test", "spc-quality", "oee-downtime", "energy-smart-meter"];
const domainIndex = fs.readFileSync(path.join(refs, "domains.md"), "utf8");
const domains = [...domainIndex.matchAll(/\]\(domains\/([^)]+)\.md\)/g)].map(m => m[1]).sort();
const dir = d => path.join(root, "examples", d);
const duckdb = (cwd, input) => execFileSync("duckdb", ["-no-agent"], { cwd, input, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8" });
const csv = (cwd, sql) => execFileSync("duckdb", ["-no-agent", "-csv", "-noheader", "-c", sql], { cwd, encoding: "utf8" }).trim().split("\n");
const recipes = d => [...fs.readFileSync(path.join(refs, "domains", `${d}.md`), "utf8").matchAll(/```sql\n([\s\S]*?)```/g)]
  .flatMap(m => m[1].split(/;\n/)).map(r => r.trim()).filter(Boolean);
const tile = (d, title) => parse(fs.readFileSync(path.join(dir(d), "dashboard.yaml"), "utf8")).tiles
  .find(t => t.title === title).sql.replace(/\{\{filters:\w+\}\}/g, "TRUE");
const one = (d, view, sql) => csv(dir(d), `${view} ${sql}`);

test("the industry domains have a deterministic example and playbook with an index row", () => {
  for (const d of INDUSTRY) assert.ok(domains.includes(d), d);
  const index = domainIndex;
  for (const d of domains) {
    for (const f of ["make.sql", "dashboard.yaml", "README.md"]) assert.ok(fs.existsSync(path.join(dir(d), f)), `${d}/${f}`);
    const playbook = fs.readFileSync(path.join(refs, "domains", `${d}.md`), "utf8");
    assert.deepEqual([...playbook.matchAll(/^## (.+)$/gm)].map(m => m[1]), SECTIONS, d);
    assert.ok(index.includes(`](domains/${d}.md)`), d);
  }
});

test("sensor: two dates with the same hour stay two rows", () => {
  const recipe = recipes("sensor-time-series").find(r => r.includes("%H:00"));
  const sql = `CREATE VIEW readings AS SELECT * FROM (VALUES (TIMESTAMP '2025-03-01 10:05', 'S1', 10.0), (TIMESTAMP '2025-03-02 10:05', 'S1', 20.0)) t(ts, sensor, temp_c); ${recipe}`;
  assert.deepEqual(csv(root, sql), ["2025-03-01 10:00,10.0,S1", "2025-03-02 10:00,20.0,S1"]);
});

test("OEE: mixed ideal rates require grouping by rate", () => {
  const [avail, perf, qual, oee, byRate] = recipes("oee-downtime");
  const shifts = `CREATE VIEW shifts AS SELECT * FROM (VALUES ('M1', 480, 240, 2, 480, 0), ('M2', 480, 480, 1, 480, 0)) t(machine, planned_min, run_min, ideal_per_min, produced, scrap);`;
  const [a, p, q, o] = [avail, perf, qual, oee].map(r => Number(csv(dir("oee-downtime"), `${shifts} ${r}`)[0]));
  assert.deepEqual([a, p, q], [75, 100, 100]);
  assert.ok(Math.abs(o - 66.667) < 0.01);
  assert.notEqual(o.toFixed(0), ((a * p * q) / 10000).toFixed(0));
  assert.deepEqual(csv(dir("oee-downtime"), `${shifts} ${byRate}`), ["1,100.0", "2,50.0"]);
});

test("sales: one order with two lines counts once and average order value divides by orders", () => {
  const orders = "CREATE VIEW orders AS SELECT * FROM (VALUES (1, 20, 0), (1, 30, 0)) t(order_id, revenue, returned);";
  const [count, aov] = recipes("sales-ecommerce");
  for (const sql of [count, tile("sales-ecommerce", "Orders")]) assert.deepEqual(csv(dir("sales-ecommerce"), `${orders} ${sql}`), ["1"], sql);
  for (const sql of [aov, tile("sales-ecommerce", "Average order value")]) assert.equal(Number(csv(dir("sales-ecommerce"), `${orders} ${sql}`)[0]), 50, sql);
});

test("SaaS: ARPA counts one customer once", () => {
  const subs = "CREATE VIEW subscriptions AS SELECT * FROM (VALUES ('C1', 10, 'active'), ('C1', 30, 'active')) t(customer, mrr, status);";
  const arpa = recipes("saas-subscriptions").find(r => r.includes("arpa"));
  assert.equal(Number(csv(dir("saas-subscriptions"), `${subs} ${arpa}`)[0]), 40);
});

test("web: deep conversions are sessions that also viewed 3+ pages", () => {
  const sessions = "CREATE VIEW sessions AS SELECT * FROM (VALUES (1, 'Search', 1, 1), (2, 'Search', 5, 0)) t(session_id, source, pages, converted);";
  const steps = sql => csv(dir("web-product-analytics"), `${sessions} ${sql}`).map(r => Number(r.split(",").pop()));
  assert.deepEqual(steps(recipes("web-product-analytics").find(r => r.includes("Viewed 3+ pages"))), [2, 1, 0]);
  assert.deepEqual(steps(tile("web-product-analytics", "Session funnel")), [2, 1, 0]);
});

test("accounting: an unbudgeted line has NULL variance percentage", () => {
  const ledger = "CREATE VIEW ledger AS SELECT * FROM (VALUES (0, 100)) t(plan, actual);";
  const pct = recipes("accounting-plan-actual").find(r => r.includes("variance_pct"));
  for (const sql of [pct, tile("accounting-plan-actual", "Variance %")]) assert.deepEqual(csv(dir("accounting-plan-actual"), `${ledger} ${sql}`), ["NULL"], sql);
});

test("air quality: station-hours count stations, not distinct hours", () => {
  const readings = "CREATE VIEW readings AS SELECT * FROM (VALUES ('A', TIMESTAMP '2025-03-03 08:00', 40), ('B', TIMESTAMP '2025-03-03 08:00', 50)) t(station, read_at, pm25);";
  const recipe = recipes("air-quality").find(r => r.includes("station_hours_above"));
  for (const sql of [recipe, tile("air-quality", "Station-hours above 35")]) assert.deepEqual(csv(dir("air-quality"), `${readings} ${sql}`), ["2"], sql);
});

test("weather: several wet station readings on one date are one wet day", () => {
  const observations = "CREATE VIEW observations AS SELECT * FROM (VALUES ('A', TIMESTAMP '2025-03-01 01:00', 1.0), ('A', TIMESTAMP '2025-03-01 02:00', 2.0), ('A', TIMESTAMP '2025-03-02 01:00', 0.0)) t(station, day, precip_mm);";
  const recipe = recipes("weather").find(r => r.includes("wet_days"));
  assert.deepEqual(csv(dir("weather"), `${observations} ${recipe}`), ["A,1"]);
});

test("support: Pending is open", () => {
  const tickets = "CREATE VIEW tickets AS SELECT * FROM (VALUES ('Pending'), ('Resolved')) t(status);";
  const recipe = recipes("support-tickets").find(r => r.includes("open_tickets"));
  for (const sql of [recipe, tile("support-tickets", "Open tickets")]) assert.deepEqual(one("support-tickets", tickets, sql), ["1"], sql);
});

test("issues: Closed is done and terminal", () => {
  const issues = "CREATE VIEW issues AS SELECT * FROM (VALUES ('Closed')) t(status);";
  const rs = recipes("issue-tracking");
  const [notDone, done] = ["not_done", "AS done "].map(k => rs.find(r => r.includes(k)));
  for (const sql of [notDone, tile("issue-tracking", "Not done")]) assert.deepEqual(one("issue-tracking", issues, sql), ["0"], sql);
  for (const sql of [done, tile("issue-tracking", "Done")]) assert.deepEqual(one("issue-tracking", issues, sql), ["1"], sql);
});

test("logistics: an in-transit shipment is absent from outcome denominators", () => {
  const shipments = "CREATE VIEW shipments AS SELECT * FROM (VALUES ('Alpha', 1), ('Alpha', NULL::INTEGER)) t(carrier, on_time);";
  const rs = recipes("logistics");
  const pct = rs.find(r => r.includes("AS on_time_pct") && !r.includes("carrier"));
  const late = rs.find(r => r.includes("late_shipments"));
  const byCarrier = rs.find(r => r.includes("carrier,"));
  assert.equal(Number(one("logistics", shipments, pct)[0]), 100);
  assert.equal(Number(one("logistics", shipments, tile("logistics", "On-time %"))[0]), 100);
  assert.deepEqual(one("logistics", shipments, late), ["0"]);
  assert.deepEqual(one("logistics", shipments, tile("logistics", "Late shipments")), ["0"]);
  assert.equal(Number(one("logistics", shipments, byCarrier)[0].split(",")[1]), 100);
  assert.equal(Number(one("logistics", shipments, tile("logistics", "On-time % by carrier").replace(/AS x/, "AS carrier"))[0].split(",")[1]), 100);
});

test("undefined rates are NULL rather than NaN", () => {
  const logs = "CREATE VIEW logs AS SELECT * FROM (VALUES ('x', 'ERROR', 1)) t(service, level, latency_ms) WHERE FALSE;";
  const rate = recipes("it-operations-logs").find(r => r.includes("error_rate_pct"));
  for (const sql of [rate, tile("it-operations-logs", "Error rate %")]) assert.deepEqual(one("it-operations-logs", logs, sql), ["NULL"], sql);
  const trips = "CREATE VIEW trips AS SELECT * FROM (VALUES (0, 0, 5)) t(distance_km, harsh_brakes, idle_min);";
  const brakes = recipes("vehicle-telematics").find(r => r.includes("brakes_per_100_km"));
  assert.deepEqual(one("vehicle-telematics", trips, brakes), ["NULL"]);
});

test("tournament mirrored games keep goals and outcomes symmetric", () => {
  duckdb(dir("sports-tournament-results"), fs.readFileSync(path.join(dir("sports-tournament-results"), "make.sql"), "utf8"));
  const sql = "SELECT SUM(goals_for) = SUM(goals_against), COUNT(*) FILTER (WHERE result = 'Win') = COUNT(*) FILTER (WHERE result = 'Loss') FROM read_parquet('results.parquet')";
  assert.deepEqual(csv(dir("sports-tournament-results"), sql), ["true,true"]);
});

test("the seven domain config variants build next to their examples", () => {
  for (const [d, config] of [["weather", "dashboard-timetable.yaml"], ["sales-ecommerce", "dashboard-minimal.yaml"], ["stock-ohlcv", "dashboard-market-desk.yaml"], ["accounting-plan-actual", "dashboard-report.yaml"], ["sales-ecommerce", "dashboard-visible-grid.yaml"], ["support-tickets", "dashboard-explorer.yaml"], ["weather", "dashboard-timetable-minimal.yaml"]]) {
    const cwd = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "example-variant-"));
    try {
      fs.cpSync(dir(d), cwd, { recursive: true });
      duckdb(cwd, fs.readFileSync(path.join(cwd, "make.sql"), "utf8"));
      const out = path.join(cwd, "variant.html");
      execFileSync(cliCommand, cliArgs(["build", config, "--out", out]), { cwd, stdio: "pipe" });
      assert.ok(fs.existsSync(out));
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
});
