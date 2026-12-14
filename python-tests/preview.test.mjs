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
    // The page's own code knows the route Keep as tile posts to; only the served page carries the reload script and its config.
    assert.ok(!fs.readFileSync(path.join(dir, "dist", "three.html"), "utf8").includes("__fbPreview=")); 
    assert.ok(!said.includes("Traceback"), said);
  } finally {
    server.kill("SIGINT");
    await new Promise(done => server.once("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Issue #330: serve --shell previews with a custom shell kept outside the project folder; a change to it rebuilds, a
// shell that fails the v6 check keeps the last good page.
test("serve --shell builds with that shell and rebuilds when the shell file changes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-serve-shell-"));
  const project = path.join(dir, "project");
  fs.mkdirSync(project);
  const config = path.join(project, "dashboard.yaml");
  fs.writeFileSync(config, 'title: Shelled\nsources:\n  s: {read: "(SELECT 1 AS v)"}\ntiles:\n  - {type: kpi, title: V, sql: "SELECT SUM(v) AS value FROM s"}\n');
  const shell = path.join(dir, "shell.js"); // outside the watched project folder
  const plain = fs.readFileSync(path.join(root, "tests/fixtures/plain-shell.js"), "utf8");
  // The page embeds the shell as base64; a marker in it shows which shell a build used.
  const marked = marker => `${plain}\n// ${marker}\n`;
  const embeds = (html, marker) => [...html.matchAll(/data:text\/javascript;base64,([A-Za-z0-9+/=]+)/g)].some(m => Buffer.from(m[1], "base64").toString().includes(marker));
  fs.writeFileSync(shell, marked("shell-one"));
  const port = 8760 + Math.floor(Math.random() * 30);
  const server = spawn("uv", cli("serve", config, "--shell", shell, "--port", port, "--debounce", "0.1"), { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  server.stdout.on("data", d => (said += d));
  server.stderr.on("data", d => (said += d));
  try {
    await waitFor(async () => embeds(await get(port), "shell-one"), "the first build with the shell", 20000, () => said);

    await sleep(400);
    fs.writeFileSync(shell, marked("shell-two"));
    await waitFor(async () => embeds(await get(port), "shell-two"), "the rebuild after the shell changed", 20000, () => said);
    const good = await number(port);

    await sleep(400);
    fs.writeFileSync(shell, plain.replace("shell: 6", "shell: 5"));
    await waitFor(() => /the last build failed/.test(said), "the failed build", 20000, () => said);
    assert.match(said, /declares shell contract v5/);
    assert.ok(embeds(await get(port), "shell-two"), "the last good page is still served");
    assert.equal(await number(port), good);
    assert.ok(!said.includes("Traceback"), said);
  } finally {
    // A serve that refused its arguments has already exited; waiting for "exit" again would hang.
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGINT");
      await new Promise(done => server.once("exit", done));
    }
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

// Tabbed saves use a one-based Dashboard position on the same local preview route.
const tabbedConfig = `# dashboard comment
title: Tabbed Keep
name: tabbed-keep
sources:
  sales: {read: "(VALUES (1, 'a'), (2, 'b')) v(amount, kind)"}
layout: tabs
sections:
  - title: Overview
    tiles:
      # overview comment
      - {id: total, type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM sales"}
  - title: Detail
    tiles:
      # detail comment
      - {id: existing, type: table, title: Existing, sql: "SELECT kind, amount FROM sales"}
`;

async function withTabbedPreview(run, configText = tabbedConfig) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-keep-tabs-"));
  const config = path.join(dir, "dashboard.yaml");
  fs.writeFileSync(config, configText);
  const port = 8890 + Math.floor(Math.random() * 30);
  const server = spawn("uv", cli("serve", config, "--port", port, "--debounce", "0.1"), { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  server.stdout.on("data", d => (said += d));
  server.stderr.on("data", d => (said += d));
  const keep = (tile, extra = {}) => fetch(`http://127.0.0.1:${port}/__featherbi/tile`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ config, tile, ...extra }),
  });
  try {
    await waitFor(async () => (await get(port)).includes("<title>Tabbed Keep</title>"), "tabbed preview", 20000, () => said);
    await run({ dir, config, port, keep });
  } finally {
    server.kill("SIGINT");
    await new Promise(done => server.once("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const tabTile = { type: "table", title: "Query 1", sql: "SELECT kind, amount FROM sales" };

test("keep as tile refuses invalid tab destinations and failed builds without changing bytes", async () => {
  await withTabbedPreview(async ({ dir, config, keep }) => {
    const before = fs.readFileSync(config);
    for (const extra of [{}, { tab: 3 }, { tab: "2" }, { tab: true }]) {
      const response = await keep(tabTile, extra);
      assert.ok(!response.ok, `accepted ${JSON.stringify(extra)}`);
      assert.ok((await response.text()).length > 0, "refusal has a diagnostic");
      assert.deepEqual(fs.readFileSync(config), before);
      assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes("candidate")), []);
    }
    const response = await keep({ ...tabTile, sql: "SELECT * FROM nothing" }, { tab: 2 });
    assert.ok(!response.ok);
    const diagnostic = await response.text();
    assert.deepEqual(fs.readFileSync(config), before);
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes("candidate")), []);
    assert.match(diagnostic, /nothing/i, "valid destination reaches candidate build");
  });
});

test("keep as tile refuses stacked sections without changing bytes", async () => {
  await withTabbedPreview(async ({ dir, config, keep }) => {
    const before = fs.readFileSync(config);
    const response = await keep(tabTile, { tab: 2 });
    assert.ok(!response.ok);
    assert.ok((await response.text()).length > 0);
    assert.deepEqual(fs.readFileSync(config), before);
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes("candidate")), []);
  }, tabbedConfig.replace("layout: tabs", "layout: stack"));
});

test("keep as tile appends only to the selected Dashboard tab", async () => {
  await withTabbedPreview(async ({ config, port, keep }) => {
    const response = await keep(tabTile, { tab: 2 });
    assert.equal(response.status, 200, await response.clone().text());
    const yaml = fs.readFileSync(config, "utf8");
    for (const comment of ["# dashboard comment", "# overview comment", "# detail comment"]) assert.ok(yaml.includes(comment));
    const parsed = spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", "import json,sys; from ruamel.yaml import YAML; print(json.dumps(YAML(typ='safe').load(open(sys.argv[1]))))", config], { encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
    const doc = JSON.parse(parsed.stdout);
    assert.equal(doc.tiles, undefined);
    assert.deepEqual(doc.sections.map(s => s.title), ["Overview", "Detail"]);
    assert.deepEqual(doc.sections.map(s => s.tiles.map(t => t.title)), [["Total"], ["Existing", "Query 1"]]);
    assert.equal(doc.sections[0].tiles[0].id, "total");
    assert.equal(doc.sections[1].tiles[0].id, "existing");
    assert.equal(doc.sections[1].tiles[1].sql, tabTile.sql);
    await waitFor(async () => (await get(port)).includes("Query 1"), "rebuilt page with kept tile");
  });
});

test("keep as tile in a tab whose tile list is shared by anchor changes only that tab", async () => {
  const shared = tabbedConfig.replace("id: total, ", "")
    .replace(/  - title: Overview\n    tiles:\n      # overview comment\n(.*)\n/, "  - title: Overview\n    tiles: &starting_kpis\n      # overview comment\n$1\n")
    .replace(/    tiles:\n      # detail comment\n.*\n/, "    ? tiles # Detail starts with Overview KPIs; keep regional breakdowns here.\n    : *starting_kpis\n");
  await withTabbedPreview(async ({ config, keep }) => {
    const response = await keep(tabTile, { tab: 2 });
    assert.equal(response.status, 200, await response.clone().text());
    const yaml = fs.readFileSync(config, "utf8");
    assert.ok(yaml.includes("# overview comment") && yaml.includes("# dashboard comment"));
    assert.equal((yaml.match(/&starting_kpis/g) || []).length, 1, yaml);
    const detail = yaml.slice(yaml.indexOf("title: Detail"));
    assert.equal((detail.match(/Detail starts with Overview KPIs; keep regional breakdowns here\./g) || []).length, 1, yaml);
    const parsed = spawnSync("uv", ["run", "--locked", "--project", root, "python", "-c", "import json,sys; from ruamel.yaml import YAML; print(json.dumps(YAML(typ='safe').load(open(sys.argv[1]))))", config], { encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
    assert.deepEqual(JSON.parse(parsed.stdout).sections.map(s => s.tiles.map(t => t.title)), [["Total"], ["Total", "Query 1"]]);
  }, shared);
});

// Spec 0012 §2, Keep as tile: the page asks the preview to append a tile to the config file.
test("keep as tile appends a tile, keeps comments and indentation, and a tile that does not build leaves the file as it was", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-keep-"));
  const config = path.join(dir, "dashboard.yaml");
  const original = [
    "# my dashboard",
    "title: Keep",
    "name: keep",
    "sources:",
    '    sales: {read: "(VALUES (1, \'a\'), (2, \'b\')) v(amount, kind)"}  # four-space indent',
    "tiles:",
    "    # the total",
    '    - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM sales"}',
    "",
  ].join("\n");
  fs.writeFileSync(config, original);
  const port = 8860 + Math.floor(Math.random() * 30);
  const server = spawn("uv", cli("serve", config, "--port", port, "--debounce", "0.1"), { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  server.stdout.on("data", d => (said += d));
  server.stderr.on("data", d => (said += d));
  const keep = (tile, extra = {}, body = {}) =>
    fetch(`http://127.0.0.1:${port}/__featherbi/tile`, { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify({ config, tile, ...body }) });
  try {
    await waitFor(async () => (await get(port)).includes("<title>Keep</title>"), "the first build");

    const good = { type: "table", title: "Query 1", sql: "SELECT kind, amount FROM sales" };
    const ok = await keep(good);
    assert.equal(ok.status, 200, await ok.clone().text());
    const kept = fs.readFileSync(config, "utf8");
    assert.ok(kept.includes("# my dashboard") && kept.includes("# the total") && kept.includes("# four-space indent"), kept);
    assert.match(kept, /\n {4}- \{?type: ?table|\n {4}- type: table/, "the new tile has the file's indentation");
    assert.ok(kept.includes("title: Query 1"), kept);
    await waitFor(async () => (await get(port)).includes("Query 1"), "the page with the kept tile");

    // A tile that does not build (a missing table): refused, the file is byte-identical.
    const before = fs.readFileSync(config);
    const bad = await keep({ type: "table", title: "Query 2", sql: "SELECT * FROM nothing" });
    assert.equal(bad.status, 422);
    assert.deepEqual(fs.readFileSync(config), before);
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes("candidate")), [], "no candidate file is left");

    // An older tabbed page still carrying a tab position against this flat file: refused, nothing built or replaced.
    const stale = await keep(good, {}, { tab: 2 });
    assert.ok(!stale.ok, "a tab position for a flat config is refused");
    assert.ok((await stale.text()).length > 0, "refusal has a diagnostic");
    assert.deepEqual(fs.readFileSync(config), before);
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes("candidate")), [], "no candidate file is left");

    // Another config, and a page from another origin, are refused.
    assert.equal((await fetch(`http://127.0.0.1:${port}/__featherbi/tile`, { method: "POST", body: JSON.stringify({ config: path.join(dir, "other.yaml"), tile: good }) })).status, 409);
    assert.equal((await keep(good, { origin: "http://evil.example" })).status, 403);
    assert.deepEqual(fs.readFileSync(config), before);
    assert.ok(!said.includes("Traceback"), said);
  } finally {
    server.kill("SIGINT");
    await new Promise(done => server.once("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
