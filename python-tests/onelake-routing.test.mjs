// Synthetic OneLake route only: the CLI reaches local Parquet through a test-only DuckDB proxy.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = "11111111-2222-4333-8444-555555555555";
const item = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const route = `abfss://${workspace}@onelake.dfs.fabric.microsoft.com/${item}/Files/sample.parquet`;
const token = "dummy-onelake-session-token";

// DuckDB's native connection methods are immutable, so proxy the real connections instead.
// Reject every other remote URL before it reaches DuckDB; no Azure extension or CLI is used.
const guard = String.raw`
import os, re, sys
from unittest.mock import patch
import duckdb
from featherbi.cli import main

real_connect = duckdb.connect
route, fixture, token, audit = (os.environ[k] for k in ('FB_ROUTE', 'FB_FIXTURE', 'FB_TOKEN', 'FB_AUDIT'))
class Connection:
    def __init__(self, con): self.con = con
    def __getattr__(self, name): return getattr(self.con, name)
    def execute(self, sql, *args, **kwargs):
        if re.match(r'^\s*CREATE\s+(?:OR\s+REPLACE\s+)?TEMP(?:ORARY)?\s+SECRET\b', sql, re.I):
            assert token not in sql and args and token in args[0], 'token must be bound to a temporary secret'
            with open(audit, 'a') as f: f.write('secret\n')
            return self
        sql = re.sub(r'\b(?:INSTALL|LOAD)\s+azure\s*;', '', sql, flags=re.I)
        if not sql.strip(): return self
        return self.con.execute(self.rewrite(sql), *args, **kwargs)
    def sql(self, sql, *args, **kwargs):
        return self.con.sql(self.rewrite(sql), *args, **kwargs)
    def rewrite(self, sql):
        if route in sql:
            assert re.search(r'read_parquet\s*\(', sql, re.I), 'OneLake Files must use read_parquet'
            with open(audit, 'a') as f: f.write('route\n')
            sql = sql.replace(route, fixture.replace("'", "''"))
        assert not re.search(r'(?:abfss?|https?|s3|az)://', sql, re.I), 'unexpected remote URL'
        assert not re.search(r'\b(?:INSTALL|LOAD)\s+azure\b', sql, re.I), 'unexpected Azure extension statement'
        return sql
with patch('duckdb.connect', side_effect=lambda *a, **k: Connection(real_connect(*a, **k))), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;

test("OneLake profile routes an item-relative Files path to Parquet with a bound temporary token", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-onelake-route-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project");
  const config = path.join(home, ".config/featherbi");
  const tokenFile = path.join(home, "token");
  const audit = path.join(home, "audit");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(tokenFile, token);
  fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify({ connections: {
    lake: { type: "onelake", workspace_id: workspace, item_id: item, credentials: { provider: "access_token", token_file: tokenFile } },
  } }));
  const env = { ...process.env, HOME: home, FB_ROUTE: route, FB_FIXTURE: path.join(root, "fixtures/hand/sales.parquet"), FB_TOKEN: token, FB_AUDIT: audit };
  const result = spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", guard, "profile", "--connection", "lake", "Files/sample.parquet"], { cwd, env, encoding: "utf8" });
  assert.equal(result.status, 0, `${result.error || ""}\n${result.stdout}\n${result.stderr}`);
  assert.equal(JSON.parse(result.stdout)[0].count, 12);
  const events = fs.readFileSync(audit, "utf8");
  assert.match(events, /secret\n/);
  assert.match(events, /route\n/);
  assert.doesNotMatch(result.stdout + result.stderr, /dummy-onelake-session-token/);
});
