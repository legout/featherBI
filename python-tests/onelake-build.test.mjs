// Builder evidence for issue #378 (spec 0020 A2, A4) beyond the independent tests: the dashboard source form, Delta tables read
// through their log, a token file read again for every session, the real temporary secret and the sanitized refusal. Synthetic
// GUIDs and tokens only. Source sessions reach local fixtures through a test-only DuckDB proxy: no Azure CLI, no cloud.
// `delta` and `azure` are the real pinned extensions (the network once for INSTALL).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = "11111111-2222-4333-8444-555555555555";
const item = `abfss://${workspace}@onelake.dfs.fabric.microsoft.com/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/`;
const other = `abfss://${workspace}@onelake.dfs.fabric.microsoft.com/cccccccc-dddd-4eee-8fff-000000000000/`;
const files = { sample: `${item}Files/Quarterly Reports/sample.parquet`, dbo: `${item}Tables/dbo/sales`, plain: `${item}Tables/sales` };
const old = "dummy-onelake-old";
const next = "dummy-onelake-new";
const hand = path.join(root, "fixtures/hand/sales.parquet"); // 12 rows, revenue 2,260.50; EU 6 rows, 850.00

// Only a source session (its catalog is source.duckdb) is rewritten: the temporary secret is intercepted with its bound token, the
// item routes go to local files and everything remote beyond them is refused. The validation database is left alone.
const guard = String.raw`
import json, os, re, sys
from unittest.mock import patch
import duckdb
from featherbi.cli import main

real_connect = duckdb.connect
routes = json.loads(os.environ['FB_ROUTES'])
audit, tokens, rotate, refuse = (os.environ.get(k) for k in ('FB_AUDIT', 'FB_TOKENS', 'FB_ROTATE', 'FB_REFUSE'))
tokens = tokens.split(',')
class Connection:
    def __init__(self, con, source): self.con, self.source = con, source
    def __getattr__(self, name): return getattr(self.con, name)
    def __enter__(self): self.con.__enter__(); return self
    def __exit__(self, *args): return self.con.__exit__(*args)
    def execute(self, sql, *args, **kwargs):
        if self.source and re.match(r'^\s*CREATE\s+(?:OR\s+REPLACE\s+)?TEMP(?:ORARY)?\s+SECRET\b', sql, re.I):
            bound = [a for a in (args[0] if args else []) if a in tokens]
            assert len(bound) == 1 and bound[0] not in sql, 'exactly one token, bound to the temporary secret'
            with open(audit, 'a') as f: f.write('secret ' + bound[0] + '\n')
            if rotate:  # an external rotation of the token file between two sessions of one process
                with open(rotate, 'w') as f: f.write(tokens[1] + '\n')
            return self
        sql = re.sub(r'\b(?:INSTALL|LOAD)\s+azure\s*;', '', sql, flags=re.I)
        if not sql.strip(): return self
        return self.con.execute(self.rewrite(sql), *args, **kwargs)
    def sql(self, sql, *args, **kwargs): return self.con.sql(self.rewrite(sql), *args, **kwargs)
    def rewrite(self, sql):
        if not self.source: return sql
        if refuse: raise duckdb.IOException(refuse)
        for route, local in routes.items():
            if route in sql:
                assert re.search(r'delta_scan\s*\(' if '/Tables/' in route else r'read_parquet\s*\(', sql, re.I), 'Tables/ is a Delta table, Files/ a Parquet file'
                with open(audit, 'a') as f: f.write('route ' + route + '\n')
                sql = sql.replace(route, local.replace("'", "''"))
        assert not re.search(r'(?:abfss?|https?|s3|az)://', sql, re.I), 'unexpected remote URL'
        return sql
with patch('duckdb.connect', side_effect=lambda *a, **k: Connection(real_connect(*a, **k), str(a[0]).endswith('source.duckdb'))), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;

const python = (cwd, script, env, ...args) => spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script, ...args], { cwd, encoding: "utf8", env });
const ok = r => assert.equal(r.status, 0, `${r.error || ""}\n${r.stdout}\n${r.stderr}`);
const events = audit => fs.readFileSync(audit, "utf8").trim().split("\n");

// A home with a token-file connection `lake` on `item`; `t` removes it.
function project(t, connections) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-onelake-build-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project"), config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  const tokenFile = path.join(home, "token"), audit = path.join(home, "audit");
  fs.writeFileSync(tokenFile, `${old}\n`);
  const lake = { type: "onelake", workspace_id: workspace, item_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", credentials: { provider: "access_token", token_file: tokenFile } };
  fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify({ connections: connections ? connections(tokenFile) : { lake } }));
  return { home, cwd, tokenFile, audit, env: { ...process.env, HOME: home, FB_TOKENS: [old, next].join(","), FB_AUDIT: audit } };
}

// Two Delta tables of the hand fixture: `dbo` gets a commit that adds the EU rows and removes the first file, so the table is
// 6 rows (850.00) although its folder still holds both Parquet files (18 rows); `plain` stays the first version (12 rows, 2,260.50).
function deltaTables(cwd) {
  ok(python(cwd, `import duckdb, glob, json, os, time
c = duckdb.connect(); c.execute("INSTALL delta; LOAD delta")
c.execute("COPY (SELECT * FROM read_parquet('${hand}')) TO 'dbo' (FORMAT delta)")
c.execute("COPY (SELECT * FROM read_parquet('${hand}')) TO 'plain' (FORMAT delta)")
first = os.path.basename(glob.glob("dbo/*.parquet")[0])
c.execute("COPY (SELECT * FROM read_parquet('${hand}') WHERE region = 'EU') TO 'dbo/eu.parquet' (FORMAT parquet)")
now = int(time.time() * 1000)
with open("dbo/_delta_log/00000000000000000001.json", "w") as f:
    f.write(json.dumps({"commitInfo": {"timestamp": now, "operation": "WRITE"}}) + "\\n")
    f.write(json.dumps({"add": {"path": "eu.parquet", "partitionValues": {}, "size": os.path.getsize("dbo/eu.parquet"), "modificationTime": now, "dataChange": True}}) + "\\n")
    f.write(json.dumps({"remove": {"path": first, "deletionTimestamp": now, "dataChange": True}}) + "\\n")`));
  assert.equal(fs.readdirSync(path.join(cwd, "dbo")).filter(f => f.endsWith(".parquet")).length, 2);
  return { [files.dbo]: path.join(cwd, "dbo"), [files.plain]: path.join(cwd, "plain") };
}

// A snapshot table the page embeds, as "<count> <sum of revenue>".
function snapshot(cwd, html, name) {
  const data = JSON.parse(fs.readFileSync(path.join(cwd, html), "utf8").match(/<script type="application\/json" id="dashboard">([\s\S]*?)<\/script>/)[1]);
  const url = data.snapshots[name];
  fs.writeFileSync(path.join(cwd, "snapshot.parquet"), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  const r = python(cwd, `import duckdb; print(*duckdb.sql("SELECT count(*), sum(revenue) FROM 'snapshot.parquet'").fetchall()[0])`);
  ok(r);
  return r.stdout.trim();
}

test("an item file and Delta tables build and profile from a OneLake connection, each at its current version", t => {
  const { cwd, env, audit } = project(t);
  const routes = { ...deltaTables(cwd), [files.sample]: hand };
  const run = (...args) => python(cwd, guard, { ...env, FB_ROUTES: JSON.stringify(routes) }, ...args);
  const dashboard = { title: "Lake", connections: ["lake"], sources: {
    sample: { connection: "lake", file: "Files/Quarterly Reports/sample.parquet" },
    dbo_sales: { connection: "lake", table: "dbo.sales" },
    plain_sales: { connection: "lake", table: "sales" } },
    tiles: ["sample", "dbo_sales", "plain_sales"].map(s => ({ type: "kpi", sql: `SELECT sum(revenue) AS value FROM ${s}` })) };
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), JSON.stringify(dashboard));
  const built = run("build", "dashboard.yaml", "--out", "lake.html");
  ok(built);
  assert.equal(snapshot(cwd, "lake.html", "sample"), "12 2260.50");
  assert.equal(snapshot(cwd, "lake.html", "dbo_sales"), "6 850.00");
  assert.equal(snapshot(cwd, "lake.html", "plain_sales"), "12 2260.50");
  const profiled = run("profile", "--connection", "lake", "Files/Quarterly Reports/sample.parquet", "Tables/dbo/sales", "Tables/sales");
  ok(profiled);
  assert.deepEqual(JSON.parse(profiled.stdout).map(p => [p.source, p.count]), [["Files/Quarterly Reports/sample.parquet", 12], ["Tables/dbo/sales", 6], ["Tables/sales", 12]]);
  // One bound temporary secret per source session (three builds, three profiles), and every route reached by both: a build reads
  // once, a profile runs its schema, count and statistics statements over it.
  assert.deepEqual(events(audit).filter(e => e.startsWith("secret")), Array(6).fill(`secret ${old}`));
  for (const route of Object.values(files)) assert.ok(events(audit).filter(e => e === `route ${route}`).length >= 2, route);
  for (const text of [fs.readFileSync(path.join(cwd, "lake.html"), "utf8"), built.stdout + built.stderr + profiled.stdout + profiled.stderr]) {
    assert.doesNotMatch(text, /dummy-onelake|onelake\.dfs|abfss|11111111-2222/);
  }
});

test("the token file is read again for every new source session", t => {
  const { cwd, env, tokenFile, audit } = project(t);
  const routes = { [`${item}Files/a.parquet`]: hand, [`${item}Files/b.parquet`]: hand };
  // Two sources are two sessions of one process; the proxy rotates the token file after the first secret is created.
  const r = python(cwd, guard, { ...env, FB_ROUTES: JSON.stringify(routes), FB_ROTATE: tokenFile }, "profile", "--connection", "lake", "Files/a.parquet", "Files/b.parquet");
  ok(r);
  assert.deepEqual(JSON.parse(r.stdout).map(p => p.count), [12, 12]);
  assert.deepEqual(events(audit).filter(e => e.startsWith("secret")), [`secret ${old}`, `secret ${next}`]);
  assert.doesNotMatch(r.stdout + r.stderr, /dummy-onelake/);
});

// The real statement on the real extension: no request is made (the CLI credential is only asked when a request needs it).
test("OneLake secrets are temporary, cover the item only and hold one identity", t => {
  const { cwd, env } = project(t, tokenFile => ({
    cli: { type: "onelake", workspace_id: workspace, item_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", credentials: { provider: "azure_cli" } },
    token: { type: "onelake", workspace_id: workspace, item_id: "cccccccc-dddd-4eee-8fff-000000000000", credentials: { provider: "access_token", token_file: tokenFile } },
  }));
  // Item paths for the secret lookup: two inside the first item, one in the second, and two no featherBI secret covers
  // (an item whose GUID shares its prefix, and an item of the same workspace).
  const inside = [`${item}Files/Quarterly Reports/sample.parquet`, `${item}Tables/dbo/sales/_delta_log/00000000000000000000.json`, `${other}Tables/sales`, `${item.slice(0, -1)}f/Files/a.parquet`, `abfss://${workspace}@onelake.dfs.fabric.microsoft.com/zzzzzzzz-0000-4000-8000-000000000000/Files/a.parquet`];
  const r = python(cwd, `import json
from featherbi.connections import selected
from featherbi.sources import opened, quote, rows
import duckdb
from pathlib import Path
inside = ${JSON.stringify(inside)}
with duckdb.connect() as ambient:
    assert Path(ambient.execute("SELECT current_setting('secret_directory')").fetchone()[0]).expanduser().resolve().is_relative_to(Path.home().resolve())
    ambient.execute("INSTALL azure; LOAD azure")
    ambient.execute("CREATE PERSISTENT SECRET other_account (TYPE azure, PROVIDER access_token, ACCOUNT_NAME 'onelake', ACCESS_TOKEN 'synthetic', SCOPE ?)", [inside[0].rsplit("/", 1)[0] + "/"])
    assert ambient.execute("SELECT name FROM which_secret(?, 'azure')", [inside[0]]).fetchone() == ("other_account",)
with opened("", ".", selected(["cli", "token"])) as con:
    secrets = [s for s in rows(con, "SELECT name, provider, scope, persistent, storage, secret_string FROM duckdb_secrets()") if s["name"].startswith("fb_onelake_")]
    picks = [[r["name"] for r in rows(con, "SELECT name FROM which_secret(" + quote(p) + ", 'azure')")] for p in inside]
    mode = con.execute("SELECT current_setting('access_mode')").fetchall()[0][0]
print(json.dumps({"secrets": secrets, "picks": picks, "mode": mode}))`, env);
  ok(r);
  const seen = JSON.parse(r.stdout);
  assert.deepEqual(seen.secrets.map(s => [s["name"], s["provider"], s["scope"], s["persistent"], s["storage"]]), [
    ["fb_onelake_0", "credential_chain", [item], false, "memory"],
    ["fb_onelake_1", "access_token", [other], false, "memory"],
  ]);
  // The CLI chain has one member; the token is redacted and never printed.
  assert.match(seen.secrets[0]["secret_string"], /(?:^|;)chain=cli(?:;|$)/);
  assert.match(seen.secrets[1]["secret_string"], /access_token=redacted/);
  assert.doesNotMatch(JSON.stringify(seen), /dummy-onelake/);
  assert.deepEqual(seen.picks, [["fb_onelake_0"], ["fb_onelake_0"], ["fb_onelake_1"], [], []]);
  assert.equal(seen.mode, "read_only");
});

test("a refused OneLake request gives renewal guidance and repeats neither the response nor the token", t => {
  const { cwd, env } = project(t);
  const route = files.sample;
  // DuckDB's HTTP failures follow this template of the pinned extension; the provider's own text is not verified here.
  const refusal = (status, reason, code) => `IO Error: AzureStorageFileSystem could not open file: '${route}', HTTP GET error on '${route}' (HTTP ${status} ${reason}). Original error message: '{"error":{"code":"${code}","message":"Private response marker"}}'`;
  const run = refuse => python(cwd, guard, { ...env, FB_ROUTES: "{}", FB_REFUSE: refuse }, "profile", "--connection", "lake", "Files/sample.parquet");
  const expired = run(refusal(401, "Unauthorized", "InvalidAuthenticationInfo"));
  assert.equal(expired.status, 1, expired.stdout);
  assert.match(expired.stderr, /OneLake connection lake/);
  assert.match(expired.stderr, /token file/);
  assert.match(expired.stderr, /az login/);
  assert.match(expired.stderr, /not refreshed/);
  // A missing file is not a credential problem: it keeps the ordinary private-source message.
  const missing = run(refusal(404, "Not Found", "BlobNotFound"));
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stderr, /private source query failed/);
  for (const r of [expired, missing]) {
    assert.doesNotMatch(r.stdout + r.stderr, /dummy-onelake|Private response marker|onelake\.dfs|11111111-2222/);
  }
});
