// Spec 0020 A3/A4: real DuckDB secret lookup only; no storage requests or real credentials.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const blob = account => `az://${account}.blob.core.windows.net/shared/`;
const adls = account => `abfss://shared@${account}.dfs.core.windows.net/`;
const scopes = account => [blob(account), adls(account)];

function project(t, catalog) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-azure-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, ".config/featherbi");
  fs.mkdirSync(config, { recursive: true });
  const tokenFile = path.join(home, "synthetic-token");
  fs.writeFileSync(tokenFile, "synthetic-azure-token\n");
  fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify(catalog(tokenFile)));
  return { home, env: { ...process.env, HOME: home } };
}

function python(p, script) {
  return spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", script], { cwd: p.home, env: p.env, encoding: "utf8" });
}

test("account-qualified Blob and ADLS scopes select only their temporary identity", t => {
  const p = project(t, tokenFile => ({
    credentials: { token: { provider: "access_token", token_file: tokenFile } },
    connections: {
      cli: { type: "azure", account_name: "acctone", scope: scopes("acctone"), credentials: { provider: "azure_cli" } },
      token: { type: "azure", account_name: "accttwo", scope: scopes("accttwo"), credentials: "token" },
    },
  }));
  const paths = [...scopes("acctone"), ...scopes("accttwo")].map(s => s + "file.parquet");
  paths.push(blob("acctthree") + "file.parquet", adls("acctthree") + "file.parquet", blob("acctone").replace("/shared/", "/shared-other/") + "file.parquet");
  const r = python(p, `import json
from featherbi.connections import selected
from featherbi.sources import opened, rows
paths = ${JSON.stringify(paths)}
with opened('', '.', selected(['cli', 'token'])) as con:
    secrets = rows(con, 'SELECT name, provider, scope, persistent, storage, secret_string FROM duckdb_secrets()')
    picks = [con.execute("SELECT name FROM which_secret(?, 'azure')", [p]).fetchall() for p in paths]
    mode = con.execute("SELECT current_setting('access_mode')").fetchone()[0]
print(json.dumps({'secrets': secrets, 'picks': picks, 'mode': mode}))`);
  assert.equal(r.status, 0, `source session failed: ${r.stderr}`);
  const seen = JSON.parse(r.stdout);
  assert.equal(seen.secrets.length, 2);
  const cli = seen.secrets.find(s => s.provider === "credential_chain");
  const token = seen.secrets.find(s => s.provider === "access_token");
  assert.ok(cli && token);
  assert.deepEqual(cli.scope, scopes("acctone"));
  assert.deepEqual(token.scope, scopes("accttwo"));
  for (const secret of [cli, token]) assert.deepEqual([secret.persistent, secret.storage], [false, "memory"]);
  assert.match(cli.secret_string, /(?:^|;)chain=cli(?:;|$)/);
  assert.match(token.secret_string, /access_token=redacted/);
  assert.doesNotMatch(JSON.stringify(seen), /synthetic-azure-token/);
  assert.deepEqual(seen.picks, [[[cli.name]], [[cli.name]], [[token.name]], [[token.name]], [], [], []]);
  assert.equal(seen.mode, "read_only");
});

test("a single Azure scope is accepted and invalid account or scope is rejected before authentication", t => {
  const p = project(t, () => ({ connections: {
    good: { type: "azure", account_name: "acctone", scope: blob("acctone"), credentials: { provider: "azure_cli" } },
  } }));
  const good = python(p, `from featherbi.connections import selected
assert selected(['good'])['good']['scope'] == [${JSON.stringify(blob("acctone"))}]`);
  assert.equal(good.status, 0, `single scope rejected: ${good.stderr}`);
  const cases = [
    { account_name: "acctone", scope: blob("accttwo") },
    { account_name: "acctone", scope: adls("accttwo") },
    { account_name: "acctone", scope: "az://shared/" },
    { account_name: "bad/account", scope: blob("acctone") },
  ];
  for (const bad of cases) {
    fs.writeFileSync(path.join(p.home, ".config/featherbi/connections.yaml"), JSON.stringify({ connections: {
      bad: { type: "azure", ...bad, credentials: { provider: "access_token", token_file: path.join(p.home, "missing-token") } },
    } }));
    const r = python(p, `from featherbi.connections import selected
from featherbi.sources import opened
try:
    with opened('', '.', selected(['bad'])): pass
except ValueError as e:
    assert 'account' in str(e).lower() or 'scope' in str(e).lower(), str(e)
else:
    raise AssertionError('invalid Azure account or scope accepted')`);
    assert.equal(r.status, 0, `invalid account/scope not rejected before auth: ${r.stderr}`);
  }
});
