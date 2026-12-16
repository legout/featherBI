// Builder evidence for issue #379 (spec 0020 A3, A4) beyond the independent tests, through the real CLI: account-qualified Blob and ADLS Gen2
// paths of two storage accounts with the same container resolve to their own temporary identity (`profile`, `build`); a path that no selected
// connection covers resolves to no secret and is refused; a refused request gives renewal guidance; and no token, URL or account reaches the
// page or the build output. Synthetic accounts and tokens only. Source sessions reach local fixtures through a test-only DuckDB proxy: the
// real pinned `azure` and `delta` extensions (the network once for INSTALL), no storage request and no Azure CLI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const one = "az://acctone.blob.core.windows.net/shared/"; // Blob, read with the Azure CLI sign-in
const two = "abfss://shared@accttwo.dfs.core.windows.net/"; // ADLS Gen2, read with an external token file
const twoBlob = "az://accttwo.blob.core.windows.net/shared/"; // the same container name on the other account
const hand = path.join(root, "fixtures/hand/sales.parquet"); // 12 rows, revenue 2,260.50; its EU rows: 6, 850.00
const token = "dummy-azure-storage-token";
const leaky = /dummy-azure-storage-token|acctone|accttwo|core\.windows\.net|az:\/\/|abfss/;

// Only a source session (its catalog is source.duckdb) is proxied. Its temporary secret is created on the real extension with its bound
// values after being recorded; every routed URL is first resolved by DuckDB's own `which_secret` (the audit shows which secret covers it)
// and then replaced by a local fixture; any other remote URL is refused before DuckDB can request it. The validation database is left alone.
const guard = String.raw`
import json, os, re, sys
from unittest.mock import patch
import duckdb
from featherbi.cli import main

real_connect = duckdb.connect
routes = json.loads(os.environ['FB_ROUTES'])
audit, token, refuse = (os.environ.get(k) for k in ('FB_AUDIT', 'FB_TOKEN', 'FB_REFUSE'))

def record(line):
    with open(audit, 'a') as f: f.write(line + '\n')

class Connection:
    def __init__(self, con, source): self.con, self.source = con, source
    def __getattr__(self, name): return getattr(self.con, name)
    def __enter__(self): self.con.__enter__(); return self
    def __exit__(self, *args): return self.con.__exit__(*args)
    def execute(self, sql, *args, **kwargs):
        if not self.source: return self.con.execute(sql, *args, **kwargs)
        if re.match(r'^\s*CREATE\s+(?:OR\s+REPLACE\s+)?TEMP(?:ORARY)?\s+SECRET\b', sql, re.I):
            values = args[0]
            assert token not in sql, 'the token must be bound, never written into the statement'
            record('secret ' + ('token' if token in values else 'cli') + ' ' + values[0])
            return self.con.execute(sql, *args, **kwargs)
        return self.con.execute(self.rewrite(sql), *args, **kwargs)
    def sql(self, sql, *args, **kwargs): return self.con.sql(self.rewrite(sql), *args, **kwargs)
    def pick(self, url):
        names = [r[0] for r in self.con.execute("SELECT name FROM which_secret(?, 'azure')", [url]).fetchall()]
        record(('pick ' + url + ' ' + ' '.join(names)).rstrip())
    def rewrite(self, sql):
        if not self.source: return sql
        for url, local in routes.items():
            if url in sql:
                self.pick(url)
                if refuse: raise duckdb.IOException(refuse)
                sql = sql.replace(url, local.replace("'", "''"))
        left = re.search(r'(?:abfss?|azure|https?|s3|az)://[^\s\'"]*', sql, re.I)
        if left:
            self.pick(left[0])
            raise duckdb.IOException('unexpected remote URL')
        return sql
with patch('duckdb.connect', side_effect=lambda *a, **k: Connection(real_connect(*a, **k), bool(a) and str(a[0]).endswith('source.duckdb'))), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;

// Nothing may reach a source session or an identity: an invalid catalog stops before either.
const blocked = `
import sys
from unittest.mock import patch
from featherbi.cli import main
with patch('duckdb.connect', side_effect=RuntimeError('unexpected source session')), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;

const python = (cwd, script, env, ...args) => spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script, ...args], { cwd, encoding: "utf8", env });
const ok = r => assert.equal(r.status, 0, `${r.error || ""}\n${r.stdout}\n${r.stderr}`);
const events = audit => fs.readFileSync(audit, "utf8").trim().split("\n");

// A home with two Azure connections whose storage accounts share the container `shared`: `cli` on acctone (Blob and ADLS prefixes, the Azure
// CLI sign-in) and `token` on accttwo (ADLS and Blob prefixes, a named external token file).
function project(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-azure-build-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project"), config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  const tokenFile = path.join(home, "token"), audit = path.join(home, "audit");
  fs.writeFileSync(tokenFile, `${token}\n`);
  const write = c => fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify(c));
  write({ credentials: { token: { provider: "access_token", token_file: tokenFile } }, connections: {
    cli: { type: "azure", account_name: "acctone", scope: [one, "abfss://shared@acctone.dfs.core.windows.net/"], credentials: { provider: "azure_cli" } },
    token: { type: "azure", account_name: "accttwo", scope: [two, twoBlob], credentials: "token" },
  } });
  return { home, cwd, write, audit, env: { ...process.env, HOME: home, FB_TOKEN: token, FB_AUDIT: audit } };
}

// accttwo's files: the EU rows of the hand fixture as a Parquet file and as a Delta table.
function eu(cwd, env) {
  const r = python(cwd, `import duckdb
c = duckdb.connect(); c.execute("INSTALL delta; LOAD delta")
c.execute("COPY (SELECT * FROM read_parquet('${hand}') WHERE region = 'EU') TO 'eu.parquet' (FORMAT parquet)")
c.execute("COPY (SELECT * FROM read_parquet('${hand}') WHERE region = 'EU') TO 'delta' (FORMAT delta)")`, env);
  ok(r);
  return { parquet: path.join(cwd, "eu.parquet"), delta: path.join(cwd, "delta") };
}

// A snapshot table the page embeds, as "<count> <sum of revenue>".
function snapshot(cwd, html, name) {
  const data = JSON.parse(fs.readFileSync(path.join(cwd, html), "utf8").match(/<script type="application\/json" id="dashboard">([\s\S]*?)<\/script>/)[1]);
  const url = data.snapshots[name];
  fs.writeFileSync(path.join(cwd, "snapshot.parquet"), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  const r = python(cwd, `import duckdb; print(*duckdb.sql("SELECT count(*), sum(revenue) FROM 'snapshot.parquet'").fetchall()[0])`, process.env);
  ok(r);
  return r.stdout.trim();
}

test("profile and build route account-qualified Blob and ADLS paths of two accounts with the same container to their own identity", t => {
  const { cwd, env, audit } = project(t);
  const files = eu(cwd, env);
  const routes = { [one + "sample.parquet"]: hand, [twoBlob + "sample.parquet"]: files.parquet, [two + "warehouse/sales"]: files.delta };
  const run = (...args) => python(cwd, guard, { ...env, FB_ROUTES: JSON.stringify(routes) }, ...args);
  const delta = `delta_scan('${two}warehouse/sales')`;
  const profiled = run("profile", "--connection", "cli", "--connection", "token", one + "sample.parquet", twoBlob + "sample.parquet", delta);
  ok(profiled);
  assert.deepEqual(JSON.parse(profiled.stdout).map(p => [p.source, p.count]), [[one + "sample.parquet", 12], [twoBlob + "sample.parquet", 6], [delta, 6]]);
  // Three sessions, each with both temporary secrets on the real extension; the token is bound, never written into a statement.
  assert.deepEqual(events(audit).filter(e => e.startsWith("secret ")), Array(3).fill(["secret cli acctone", "secret token accttwo"]).flat());
  // DuckDB's own resolution in each session: acctone's path takes the CLI secret, accttwo's the token secret, never the other.
  const picks = events(audit).filter(e => e.startsWith("pick "));
  for (const [url, name] of [[one + "sample.parquet", "fb_azure_0"], [twoBlob + "sample.parquet", "fb_azure_1"], [two + "warehouse/sales", "fb_azure_1"]]) {
    assert.ok(picks.includes(`pick ${url} ${name}`), `${url}: not read through ${name}`);
    assert.ok(!picks.some(e => e.startsWith(`pick ${url} `) && e !== `pick ${url} ${name}`), `${url}: read through another identity`);
  }
  const dashboard = { title: "Lake", connections: ["cli", "token"], sources: {
    blob_one: { read: `read_parquet('${one}sample.parquet')` },
    blob_two: { read: `read_parquet('${twoBlob}sample.parquet')` },
    adls_delta: { read: delta } },
    tiles: ["blob_one", "blob_two", "adls_delta"].map(s => ({ type: "kpi", sql: `SELECT sum(revenue) AS value FROM ${s}` })) };
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), JSON.stringify(dashboard));
  const built = run("build", "dashboard.yaml", "--out", "lake.html");
  ok(built);
  assert.equal(snapshot(cwd, "lake.html", "blob_one"), "12 2260.50");
  assert.equal(snapshot(cwd, "lake.html", "blob_two"), "6 850.00");
  assert.equal(snapshot(cwd, "lake.html", "adls_delta"), "6 850.00");
  for (const text of [fs.readFileSync(path.join(cwd, "lake.html"), "utf8"), built.stdout + built.stderr]) assert.doesNotMatch(text, leaky);
  assert.doesNotMatch(profiled.stdout + profiled.stderr, /dummy-azure-storage-token/);
});

test("a path that no selected connection covers resolves to no secret and is refused without falling back to another account", t => {
  const { cwd, env, audit } = project(t);
  const run = (...args) => python(cwd, guard, { ...env, FB_ROUTES: JSON.stringify({ [one + "sample.parquet"]: hand }) }, ...args);
  // Another account with the same container, another container of a selected account, and an ADLS path of another account: DuckDB's
  // own resolution names no secret, so neither selected identity is used.
  for (const url of ["az://acctthree.blob.core.windows.net/shared/sample.parquet", one.replace("/shared/", "/shared-other/") + "sample.parquet", "abfss://shared@acctthree.dfs.core.windows.net/sample.parquet"]) {
    const r = run("profile", "--connection", "cli", "--connection", "token", one + "sample.parquet", url);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /private source query failed/);
    assert.doesNotMatch(r.stdout + r.stderr, /dummy-azure-storage-token|unexpected remote URL/);
    assert.deepEqual(events(audit).filter(e => e.startsWith(`pick ${url}`)), [`pick ${url}`]);
  }
});

test("a refused Azure request gives renewal guidance and repeats neither the response nor the token", t => {
  const { cwd, env, audit } = project(t);
  const route = two + "sample.parquet";
  // DuckDB's HTTP failures follow this template of the pinned extension; the provider's own text is not verified here.
  const refusal = (status, reason, code) => `IO Error: AzureStorageFileSystem could not open file: '${route}', HTTP GET error on '${route}' (HTTP ${status} ${reason}). Original error message: '{"error":{"code":"${code}","message":"Private response marker ${token}"}}'`;
  const run = refuse => python(cwd, guard, { ...env, FB_ROUTES: JSON.stringify({ [route]: hand }), FB_REFUSE: refuse }, "profile", "--connection", "cli", "--connection", "token", route);
  const expired = run(refusal(401, "Unauthorized", "InvalidAuthenticationInfo"));
  assert.equal(expired.status, 1, expired.stdout);
  assert.deepEqual(events(audit), ["secret cli acctone", "secret token accttwo", `pick ${route} fb_azure_1`]);
  for (const expected of [/Azure connection token/, /token file/, /az login/, /not refreshed/, /read-only role/]) assert.match(expired.stderr, expected);
  // A missing file is not a credential problem: it keeps the ordinary private-source message.
  const missing = run(refusal(404, "Not Found", "BlobNotFound"));
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stderr, /private source query failed/);
  for (const r of [expired, missing]) {
    assert.doesNotMatch(r.stdout + r.stderr, leaky);
    assert.doesNotMatch(r.stdout + r.stderr, /Private response marker/);
  }
});

test("an account mismatch is rejected when the catalog is read, before any source session", t => {
  const { cwd, env, write } = project(t);
  write({ connections: { bad: { type: "azure", account_name: "acctone", scope: twoBlob, credentials: { provider: "azure_cli" } } } });
  const r = python(cwd, blocked, env, "profile", "--connection", "bad", `read_parquet('${one}sample.parquet')`);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /account/i);
  assert.doesNotMatch(r.stderr, /unexpected source session|unexpected authentication/);
});
