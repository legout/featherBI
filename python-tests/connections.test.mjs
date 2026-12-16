// Synthetic credentials only; check the real S3 signer against two private loopback endpoints.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

test("private scopes route to separate endpoints, remain temporary and never ship", async t => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project");
  const config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  const env = { ...process.env, HOME: home, FB_ID: "alpha", FB_SECRET: "dummy-private", AWS_EC2_METADATA_DISABLED: "true" };
  const run = (...args) => promisify(execFile)("uv", ["run", "--locked", "--project", root, "featherbi", ...args], { cwd, env });
  const bytes = fs.readFileSync(path.join(root, "fixtures/hand/sales.parquet"));
  const seen = new Set();
  async function endpoint(id) {
    const server = http.createServer((req, res) => {
      const match = req.headers.authorization?.includes("Credential=" + id + "/");
      if (!match || (id === "beta" && req.headers["x-amz-security-token"] !== "dummy-token")) return res.writeHead(403).end();
      seen.add(id);
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range);
      const start = Number(range?.[1] || 0), end = Number(range?.[2] || bytes.length - 1);
      if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
      res.writeHead(range ? 206 : 200, { "Content-Length": end - start + 1 }).end(bytes.subarray(start, end + 1));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return "127.0.0.1:" + server.address().port;
  }
  const base = { type: "s3", region: "us-east-1", use_ssl: false, url_style: "path" };
  const a = { ...base, scope: ["s3://lake/", "s3://other/"], endpoint: await endpoint("alpha"), credentials: { provider: "env", access_key: "FB_ID", secret_key: "FB_SECRET" } };
  const b = { ...base, scope: "s3://lake/b/", endpoint: await endpoint("beta"), credentials: { provider: "dotenv", file: "~/.config/featherbi/test.env" } };
  fs.writeFileSync(path.join(config, "test.env"), "AWS_ACCESS_KEY_ID=beta\nAWS_SECRET_ACCESS_KEY='dummy-private'\nAWS_SESSION_TOKEN=dummy-token\n");
  fs.mkdirSync(path.join(home, ".aws"));
  env.AWS_SHARED_CREDENTIALS_FILE = path.join(home, ".aws/credentials");
  fs.writeFileSync(env.AWS_SHARED_CREDENTIALS_FILE, "[reports]\naws_access_key_id=alpha\naws_secret_access_key=dummy-private\n");
  const aws = { ...a, credentials: { provider: "aws_profile", profile: "reports" } };
  fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify({ connections: { a, b, aws } }));
  assert.match((await run("connections", "list")).stdout, /aws/);
  assert.match((await run("connections", "scopes")).stdout, /s3:\/\/other\//);
  await run("connections", "test", "b");
  const read = "(SELECT * FROM read_parquet('s3://lake/a.parquet') UNION ALL SELECT * FROM read_parquet('s3://lake/b/file.parquet'))";
  const args = ["profile", "--connection", "a", "--connection", "b"];
  const result = await run(...args, read);
  assert.equal(JSON.parse(result.stdout)[0].count, 24);
  assert.deepEqual([...seen].sort(), ["alpha", "beta"]);
  const check = await run(...args, "(SELECT name FROM duckdb_secrets() WHERE NOT persistent AND current_setting('access_mode') = 'read_only')");
  assert.equal(JSON.parse(check.stdout)[0].count, 2);
  await assert.rejects(run(...args, "--connection", "aws", read), /scope/);
  await assert.rejects(run(...args, "missing.parquet"), e => !/dummy-private|dummy-token/.test(e.stderr));
  const dashboard = { title: "Sales", connections: ["aws", "b"], sources: { sales: { read } }, tiles: [{ type: "kpi", sql: "SELECT sum(revenue) AS value FROM sales" }] };
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), JSON.stringify(dashboard));
  await run("build", "dashboard.yaml", "--out", "page.html");
  assert.doesNotMatch(fs.readFileSync(path.join(cwd, "page.html"), "utf8"), /dummy-private|dummy-token|s3:\/\/lake\//);
});

test("named credentials reuse identities and are rejected with bad references before I/O", async t => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project");
  const config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  const env = { ...process.env, HOME: home, FB_ID: "gamma", FB_SECRET: "dummy-named", AWS_EC2_METADATA_DISABLED: "true" };
  const run = (...args) => promisify(execFile)("uv", ["run", "--locked", "--project", root, "featherbi", ...args], { cwd, env });
  const bytes = fs.readFileSync(path.join(root, "fixtures/hand/sales.parquet"));
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    if (!req.headers.authorization?.includes("Credential=gamma/")) return res.writeHead(403).end();
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range);
    const start = Number(range?.[1] || 0), end = Number(range?.[2] || bytes.length - 1);
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
    res.writeHead(range ? 206 : 200, { "Content-Length": end - start + 1 }).end(bytes.subarray(start, end + 1));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = { type: "s3", region: "us-east-1", endpoint: "127.0.0.1:" + server.address().port, url_style: "path", use_ssl: false };
  const credential = { provider: "env", access_key: "FB_ID", secret_key: "FB_SECRET" };
  const catalog = { credentials: { lake: credential }, connections: {
    named: { ...base, scope: "s3://lake/", credentials: "lake" },
    inline: { ...base, scope: "s3://shared/", credentials: credential },
  } };
  const write = c => fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify(c));
  write(catalog);
  const read = "(SELECT * FROM read_parquet('s3://lake/a.parquet'))";
  assert.match((await run("connections", "list")).stdout, /named/);
  await run("connections", "test", "named");
  // A named reference and the same identity inline read the same rows through the same endpoint.
  const named = JSON.parse((await run("profile", "--connection", "named", read)).stdout)[0];
  const inline = JSON.parse((await run("profile", "--connection", "inline", "(SELECT * FROM read_parquet('s3://shared/a.parquet'))")).stdout)[0];
  assert.equal(named.count, 12);
  assert.equal(inline.count, named.count);
  assert.deepEqual(inline.schema, named.schema);
  const before = requests;
  // Unknown references are rejected before any request reaches the endpoint.
  write({ credentials: { lake: credential }, connections: { broken: { ...base, scope: "s3://lake/", credentials: "dummy-token-value" } } });
  await assert.rejects(run("profile", "--connection", "broken", read), error => {
    assert.match(error.message, /unknown credential/);
    assert.doesNotMatch(error.message, /dummy-token-value/);
    return true;
  });
  // A named and an inline connection sharing one identity still cannot share a selected scope.
  write({ credentials: { lake: credential }, connections: {
    named: { ...base, scope: "s3://lake/", credentials: "lake" },
    inline: { ...base, scope: "s3://lake/", credentials: credential },
  } });
  await assert.rejects(run("profile", "--connection", "named", "--connection", "inline", read), /duplicate S3 scope/);
  // Named entries are identities only: scope or endpoint settings, and unknown providers, are rejected.
  write({ credentials: { lake: { ...credential, scope: "s3://lake/" } }, connections: { named: catalog.connections.named } });
  await assert.rejects(run("profile", "--connection", "named", read), /lake: check credentials provider and fields/);
  write({ credentials: { lake: { provider: "nosuch" } }, connections: { named: catalog.connections.named } });
  await assert.rejects(run("profile", "--connection", "named", read), /lake: check credentials provider and fields/);
  assert.equal(requests, before);
  write(catalog);
  const dashboard = { title: "Sales", connections: ["named"], sources: { sales: { read: "read_parquet('s3://lake/a.parquet')" } }, tiles: [{ type: "kpi", sql: "SELECT count(*) AS value FROM sales" }] };
  fs.writeFileSync(path.join(cwd, "dashboard.yaml"), JSON.stringify(dashboard));
  await run("build", "dashboard.yaml", "--out", "page.html");
  assert.doesNotMatch(fs.readFileSync(path.join(cwd, "page.html"), "utf8"), /dummy-named|FB_SECRET|s3:\/\/lake\//);
});
