// Spec 0020 A3/A4: synthetic credentials and DuckDB secret lookup, never storage requests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function project(t, catalog) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-gcs-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, ".config/featherbi");
  const bin = path.join(home, "bin");
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(bin);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, UV_CACHE_DIR: process.env.UV_CACHE_DIR || path.join(os.homedir(), ".cache/uv"), AWS_EC2_METADATA_DISABLED: "true", FB_KEY: "synthetic-key", FB_SECRET: "synthetic-secret" };
  const write = data => fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify(data));
  write(catalog);
  return { home, bin, env, write };
}

function python(p, script) {
  return spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script], { cwd: p.home, env: p.env, encoding: "utf8" });
}

const inspect = names => `import json
from featherbi.connections import selected
from featherbi.sources import opened
with opened('', '.', selected(${JSON.stringify(names)})) as con:
    secrets = con.execute("SELECT name, persistent, storage FROM duckdb_secrets() WHERE type = 'gcs'").fetchall()
    paths = ['gs://bucket/prefix/file', 'gcs://bucket/prefix/file', 'gs://bucket/prefix-other/file', 'gcs://other/prefix/file']
    picks = [con.execute("SELECT name FROM which_secret(?, 'gcs')", [p]).fetchall() for p in paths]
    mode = con.execute("SELECT current_setting('access_mode')").fetchone()[0]
print(json.dumps({'secrets': secrets, 'picks': picks, 'mode': mode}))`;

function checkSession(r) {
  assert.equal(r.status, 0, `source session failed: ${r.stderr}`);
  const seen = JSON.parse(r.stdout);
  assert.equal(seen.secrets.length, 1);
  const [name, persistent, storage] = seen.secrets[0];
  assert.deepEqual([persistent, storage], [false, "memory"]);
  assert.deepEqual(seen.picks, [[[name]], [[name]], [], []]);
  assert.equal(seen.mode, "read_only");
}

test("OAuth token file, inline or named, routes both GCS aliases in a temporary read-only session", t => {
  const token = { provider: "access_token", token_file: "~/token" };
  const p = project(t, { credentials: { identity: token }, connections: {
    named: { type: "gcs", scope: "gs://bucket/prefix/", credentials: "identity" },
    inline: { type: "gcs", scope: ["gcs://bucket/prefix/"], credentials: token },
  } });
  fs.writeFileSync(path.join(p.home, "token"), "synthetic-oauth-token\n");
  checkSession(python(p, inspect(["named"])));
  checkSession(python(p, inspect(["inline"])));
});

test("gcloud CLI uses only the explicit fake command and creates a scoped secret", t => {
  const p = project(t, { connections: { cloud: { type: "gcs", scope: "gs://bucket/prefix/", credentials: { provider: "gcloud_cli" } } } });
  fs.writeFileSync(path.join(p.bin, "gcloud"), `#!/bin/sh\nprintf '%s\\n' "$*" > "$HOME/gcloud-args"\nprintf 'synthetic-cli-token\\n'\n`, { mode: 0o755 });
  checkSession(python(p, inspect(["cloud"])));
  assert.equal(fs.readFileSync(path.join(p.home, "gcloud-args"), "utf8").trim(), "auth print-access-token");
});

test("HMAC env and external dotenv with explicitly named variables route both aliases", t => {
  const p = project(t, { credentials: { hmac: { provider: "env", access_key: "FB_KEY", secret_key: "FB_SECRET" } }, connections: {
    env: { type: "gcs", scope: "gs://bucket/prefix/", credentials: "hmac" },
    dotenv: { type: "gcs", scope: ["gcs://bucket/prefix/"], credentials: { provider: "dotenv", file: "~/.config/featherbi/gcs.env", access_key: "DOT_KEY", secret_key: "DOT_SECRET" } },
  } });
  fs.writeFileSync(path.join(p.home, ".config/featherbi/gcs.env"), "DOT_KEY=synthetic-dot-key\nDOT_SECRET=synthetic-dot-secret\n");
  checkSession(python(p, inspect(["env"])));
  checkSession(python(p, inspect(["dotenv"])));
});

test("conflicting selected alias scopes are rejected before opening a source or authenticating", t => {
  const p = project(t, { connections: {
    a: { type: "gcs", scope: "gs://bucket/prefix/", credentials: { provider: "gcloud_cli" } },
    b: { type: "gcs", scope: "gcs://bucket/prefix/", credentials: { provider: "gcloud_cli" } },
  } });
  const r = python(p, `from unittest.mock import patch
from featherbi.connections import selected
from featherbi.sources import opened
with patch('duckdb.connect', side_effect=AssertionError('unexpected source session')), patch('subprocess.run', side_effect=AssertionError('unexpected authentication')):
    try:
        with opened('', '.', selected(['a', 'b'])): pass
    except ValueError as e:
        assert 'scope' in str(e).lower(), str(e)
    else:
        raise AssertionError('conflicting aliases accepted')`);
  assert.equal(r.status, 0, r.stderr);
});

test("missing or failed explicit providers never fall back to ambient credentials", t => {
  const p = project(t, {});
  fs.writeFileSync(path.join(p.bin, "gcloud"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  p.env.GOOGLE_APPLICATION_CREDENTIALS = path.join(p.home, "ambient.json");
  p.env.AWS_ACCESS_KEY_ID = "ambient-key";
  p.env.AWS_SECRET_ACCESS_KEY = "ambient-secret";
  fs.writeFileSync(p.env.GOOGLE_APPLICATION_CREDENTIALS, "{}");
  for (const credentials of [
    { provider: "access_token", token_file: path.join(p.home, "missing") },
    { provider: "gcloud_cli" },
    { provider: "env", access_key: "MISSING_KEY", secret_key: "MISSING_SECRET" },
    { provider: "dotenv", file: path.join(p.home, "missing.env"), access_key: "MISSING_KEY", secret_key: "MISSING_SECRET" },
  ]) {
    p.write({ connections: { cloud: { type: "gcs", scope: "gs://bucket/prefix/", credentials } } });
    const r = python(p, `from featherbi.connections import selected
from featherbi.sources import opened
entries = selected(['cloud'])
try:
    with opened('', '.', entries): pass
except (ValueError, OSError): pass
else:
    raise AssertionError('failed provider fell back to another identity')`);
    assert.equal(r.status, 0, `provider ${credentials.provider}: ${r.stderr}`);
  }
});
