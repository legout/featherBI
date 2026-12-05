// `featherbi serve` and `build --notify` (issue #192): the preview rebuilds on a change, keeps the last good page after a
// failed build and reloads on request. Run in CI by `npm run test:python`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = (...args) => ["run", "--locked", "--project", root, "featherbi", ...args];
const sleep = ms => new Promise(done => setTimeout(done, ms)); // a blocking wait would hold back the server's output
const get = port => fetch(`http://127.0.0.1:${port}/`).then(r => r.text());
const number = port => fetch(`http://127.0.0.1:${port}/__featherbi/build`).then(r => r.json()).then(j => j.n);

async function waitFor(check, what, ms = 20000, said = () => "") {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    let hit = false;
    try { hit = await check(); } catch { /* not yet */ }
    if (hit) return;
  }
  if (said()) assert.fail(`${what} did not happen within ${ms} ms. The server said:\n${said()}`);
  assert.fail(`${what} did not happen within ${ms} ms`);
}

test("serve rebuilds on a change, keeps the last good page after a failed build, and build --notify reloads", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-serve-"));
  const config = path.join(dir, "dashboard.yaml");
  const title = t => fs.writeFileSync(config, `title: ${t}\nsources:\n  sales: {read: "(VALUES (1), (2)) v(amount)"}\ntiles:\n  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM sales"}\n`);
  const port = 8790 + Math.floor(Math.random() * 30);
  const server = spawn("uv", cli("serve", config, "--port", port, "--debounce", "0.1"), { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  server.stdout.on("data", d => (said += d));
  server.stderr.on("data", d => (said += d));
  try {
    title("One");
    await waitFor(async () => (await get(port)).includes("<title>One</title>"), "the first build");
    assert.match(said, /build 1 took \d+\.\d\d s/);

    title("Two");
    await waitFor(async () => (await get(port)).includes("<title>Two</title>"), "the rebuild");
    assert.equal(await number(port), 2);

    // A config that does not parse: the build fails, the page stays at "Two", and the server keeps watching.
    // The file is rewritten whole, as an editor does; a save that lands inside the debounce of the previous build
    // would be read half-way by a build that has already started.
    await sleep(400);
    fs.writeFileSync(config, `${fs.readFileSync(config, "utf8")}tiles: [\n`);
    await waitFor(() => /the last build failed/.test(said), "the failed build", 20000, () => said);
    assert.match(said, /featherbi: .*dashboard\.yaml/, "the error names the config");
    assert.ok((await get(port)).includes("<title>Two</title>"), "the last good page is still served");
    assert.equal(await number(port), 2);

    // Fixed and built from outside: --notify serves that file. The server may have seen the change itself and be
    // building when --notify arrives, so the build number afterwards is 3 or 4; what must hold is the page and that
    // --notify was taken.
    title("Three");
    const built = spawnSync("uv", cli("build", config, "--notify", "--port", port), { cwd: root, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    assert.match(built.stdout, /the preview reloaded/);
    await waitFor(async () => (await get(port)).includes("<title>Three</title>"), "the reload");
    await sleep(500);
    assert.ok([3, 4].includes(await number(port)), `build number ${await number(port)}`);

    // The served page carries the reload script; the exported file does not.
    assert.match(await get(port), /__featherbi\/build/);
    assert.ok(!fs.readFileSync(path.join(dir, "dist", "three.html"), "utf8").includes("__featherbi"));
    assert.ok(!said.includes("Traceback"), said);
  } finally {
    server.kill("SIGINT");
    await new Promise(done => server.once("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("build --notify without a preview only builds", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-notify-"));
  try {
    const config = path.join(dir, "dashboard.yaml");
    fs.writeFileSync(config, 'title: Alone\nsources:\n  s: {read: "(SELECT 1 AS v)"}\ntiles:\n  - {type: kpi, title: V, sql: "SELECT SUM(v) AS value FROM s"}\n');
    const port = 8830 + Math.floor(Math.random() * 30);
    const r = spawnSync("uv", cli("build", config, "--notify", "--port", port), { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /no preview is running for this config; built only/);
    assert.ok(fs.existsSync(path.join(dir, "dist", "alone.html")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
