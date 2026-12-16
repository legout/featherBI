// Builder evidence for issue #380 (spec 0020 A3, A4) beyond the independent tests, through the real CLI: one dashboard reads a GCS (`gs://`
// and `gcs://` aliases) and an S3 source, each through its own temporary identity, and matches known totals; a refused request gives
// renewal guidance; and no token, key, URL or bucket reaches the page or the output. Synthetic buckets and credentials only. Source
// sessions reach local fixtures through a test-only DuckDB proxy (no storage request, no gcloud).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const gcs = "gs://gcsbucket/prefix/", alias = "gcs://gcsbucket/prefix/", s3 = "s3://s3bucket/prefix/";
const hand = path.join(root, "fixtures/hand/sales.parquet"); // 12 rows, revenue 2,260.50; its EU rows: 6, 850.00
const token = "dummy-gcs-oauth-token";
const leaky = /dummy-gcs-oauth-token|dummy-s3-secret|dummy-s3-key|gcsbucket|s3bucket|gs:\/\/|gcs:\/\//;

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
            record('secret ' + re.search(r'TYPE\s+(\w+)', sql, re.I)[1].lower() + (' token' if token in values else ' key'))
            return self.con.execute(sql, *args, **kwargs)
        return self.con.execute(self.rewrite(sql), *args, **kwargs)
    def sql(self, sql, *args, **kwargs): return self.con.sql(self.rewrite(sql), *args, **kwargs)
    def pick(self, url):
        kind = 'gcs' if url.startswith(('gs://', 'gcs://')) else 's3'
        names = [r[0] for r in self.con.execute("SELECT name FROM which_secret(?, ?)", [url, kind]).fetchall()]
        record(('pick ' + url + ' ' + ' '.join(names)).rstrip())
    def rewrite(self, sql):
        if not self.source: return sql
        for url, local in routes.items():
            if url in sql:
                self.pick(url)
                if refuse: raise duckdb.IOException(refuse)
                sql = sql.replace(url, local.replace("'", "''"))
        left = re.search(r'(?:gs|gcs|https?|s3)://[^\s\'"]*', sql, re.I)
        if left:
            self.pick(left[0])
            raise duckdb.IOException('unexpected remote URL')
        return sql
with patch('duckdb.connect', side_effect=lambda *a, **k: Connection(real_connect(*a, **k), bool(a) and str(a[0]).endswith('source.duckdb'))), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;


const python = (cwd, env, ...args) => spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", guard, ...args], { cwd, encoding: "utf8", env });
const ok = r => assert.equal(r.status, 0, `${r.error || ""}\n${r.stdout}\n${r.stderr}`);
const events = audit => fs.readFileSync(audit, "utf8").trim().split("\n");

function project(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-gcs-build-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project"), config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(home, "token"), `${token}\n`);
  fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify({ connections: {
    lake: { type: "gcs", scope: gcs, credentials: { provider: "access_token", token_file: path.join(home, "token") } },
    bucket: { type: "s3", scope: s3, credentials: { provider: "env" } },
  } }));
  const audit = path.join(home, "audit");
  return { cwd, audit, env: { ...process.env, HOME: home, FB_TOKEN: token, FB_AUDIT: audit, AWS_ACCESS_KEY_ID: "dummy-s3-key", AWS_SECRET_ACCESS_KEY: "dummy-s3-secret", AWS_EC2_METADATA_DISABLED: "true" } };
}

// A snapshot table the page embeds, as "<count> <sum of revenue>".
function snapshot(cwd, html, name) {
  const data = JSON.parse(fs.readFileSync(path.join(cwd, html), "utf8").match(/<script type="application\/json" id="dashboard">([\s\S]*?)<\/script>/)[1]);
  const url = data.snapshots[name];
  fs.writeFileSync(path.join(cwd, "snapshot.parquet"), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  const r = spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", `import duckdb; print(*duckdb.sql("SELECT count(*), sum(revenue) FROM 'snapshot.parquet'").fetchall()[0])`], { cwd, encoding: "utf8" });
  ok(r);
  return r.stdout.trim();
}

test("a dashboard reads GCS (both aliases) and S3 sources through their own identity and matches known totals", t => {
  const { cwd, env, audit } = project(t);
  const eu = path.join(cwd, "eu.parquet");
  ok(spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", `import duckdb; duckdb.sql("COPY (SELECT * FROM read_parquet('${hand}') WHERE region = 'EU') TO '${eu}' (FORMAT parquet)")`], { encoding: "utf8" }));
  const routes = { [gcs + "sales.parquet"]: hand, [alias + "eu.parquet"]: eu, [s3 + "sales.parquet"]: hand };
  const dashboard = { title: "Mixed", connections: ["lake", "bucket"], sources: {
    gs_all: { read: `read_parquet('${gcs}sales.parquet')` },
    gcs_eu: { read: `read_parquet('${alias}eu.parquet')` },
    s3_all: { read: `read_parquet('${s3}sales.parquet')` } },
    tiles: ["gs_all", "gcs_eu", "s3_all"].map(s => ({ type: "kpi", sql: `SELECT sum(revenue) AS value FROM ${s}` })) };
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), JSON.stringify(dashboard));
  const built = python(cwd, { ...env, FB_ROUTES: JSON.stringify(routes) }, "build", "dashboard.yaml", "--out", "mixed.html");
  ok(built);
  assert.equal(snapshot(cwd, "mixed.html", "gs_all"), "12 2260.50");
  assert.equal(snapshot(cwd, "mixed.html", "gcs_eu"), "6 850.00");
  assert.equal(snapshot(cwd, "mixed.html", "s3_all"), "12 2260.50");
  // DuckDB's own resolution: each path takes its own secret, never the other identity's.
  const picks = events(audit).filter(e => e.startsWith("pick "));
  for (const [url, name] of [[gcs + "sales.parquet", "fb_gcs_0"], [alias + "eu.parquet", "fb_gcs_0"], [s3 + "sales.parquet", "fb_s3_1"]]) {
    assert.ok(picks.includes(`pick ${url} ${name}`), `${url}: not read through ${name}`);
    assert.ok(!picks.some(e => e.startsWith(`pick ${url} `) && e !== `pick ${url} ${name}`), `${url}: read through another identity`);
  }
  for (const text of [fs.readFileSync(path.join(cwd, "mixed.html"), "utf8"), built.stdout + built.stderr]) assert.doesNotMatch(text, leaky);
});

test("an uncovered GCS path matches no selected secret; the proxy simulates a refusal", t => {
  const { cwd, env, audit } = project(t);
  for (const url of ["gs://gcsbucket/prefix-other/a.parquet", "gcs://otherbucket/prefix/a.parquet"]) {
    const r = python(cwd, { ...env, FB_ROUTES: JSON.stringify({}) }, "profile", "--connection", "lake", `read_parquet('${url}')`);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /private source query failed/);
    assert.doesNotMatch(r.stdout + r.stderr, /dummy-gcs-oauth-token|unexpected remote URL/);
    assert.ok(events(audit).includes(`pick ${url}`), "DuckDB named a secret for an uncovered path");
  }
});

test("a refused GCS request gives renewal guidance and repeats neither the response nor the token", t => {
  const { cwd, env } = project(t);
  const route = gcs + "sales.parquet";
  const refusal = status => `IO Error: Could not open file '${route}': HTTP GET error on '${route}' (HTTP ${status} Forbidden). Response: 'Private response marker ${token}'`;
  const r = python(cwd, { ...env, FB_ROUTES: JSON.stringify({ [route]: hand }), FB_REFUSE: refusal(403) }, "profile", "--connection", "lake", `read_parquet('${route}')`);
  assert.equal(r.status, 1, r.stdout);
  for (const expected of [/GCS connection lake/, /token file/, /gcloud auth login/, /not refreshed/, /Storage Object Viewer/]) assert.match(r.stderr, expected);
  assert.doesNotMatch(r.stdout + r.stderr, leaky);
  assert.doesNotMatch(r.stdout + r.stderr, /Private response marker/);
});
