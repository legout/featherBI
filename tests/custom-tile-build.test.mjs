import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const defaultConfig = `title: Custom journey
name: custom-journey
sources:
  t: { read: "(VALUES (9007199254740992::BIGINT, 7), (9007199254740993::BIGINT, 11)) v(counter, reading)" }
ranges:
  counter: {col: counter}
tiles:
  - type: custom
    title: Exact counters
    entry: ./tile.mjs
    queries:
      selected: "SELECT counter, reading FROM t WHERE {{filters:t}} ORDER BY counter"
      allCounters: "SELECT counter FROM t ORDER BY counter"
`;
const queryConfig = (sql, extra = "") => `title: Value contract
name: value-contract
sources:
  t: {read: "(VALUES (1)) v(n)"}
${extra}tiles:
  - type: custom
    id: value-contract-tile
    title: Value tile
    entry: ./tile.mjs
    queries:
      values: ${JSON.stringify(sql)}
`;
const displayResults = `
export const manifest = {customTile: 1};
export function mount(host) {
  const output = host.appendChild(document.createElement('pre'));
  return {update({results}) { output.textContent = JSON.stringify(results.values); }};
}`;
const diagnostic = result => String(result.stderr ?? "") + String(result.stdout ?? "");

test("custom entries are contained regular files checked before snapshot and upload", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "custom-entry-"));
  try {
    const project = path.join(dir, "project");
    fs.mkdirSync(project);
    const secret = path.join(dir, "temporary-secret-sentinel");
    fs.writeFileSync(secret, "temporary secret bytes");
    fs.writeFileSync(path.join(project, "tile.mjs"), displayResults);
    fs.mkdirSync(path.join(project, "directory.mjs"));
    fs.symlinkSync(secret, path.join(project, "linked.mjs"));
    for (const [entry, invalidSource] of [
      ["../temporary-secret-sentinel", false],
      [secret, false],
      ["./linked.mjs", false],
      ["./directory.mjs", true],
    ]) {
      const config = path.join(project, "dashboard.yaml");
      const output = path.join(project, "dashboard.html");
      let yaml = queryConfig("SELECT 1 AS value").replace("entry: ./tile.mjs", `entry: ${JSON.stringify(entry)}`);
      if (invalidSource) yaml = yaml.replace("(VALUES (1))", "(SELECT * FROM missing_source)");
      fs.writeFileSync(config, yaml);
      fs.writeFileSync(output, "existing output");
      const args = ["build", config, "--out", output];
      if (invalidSource) args.push("--remote", "s3://unused-bucket/unused-prefix");
      else args.push("--offline");
      const result = spawnSync(cliCommand, cliArgs(args), { cwd: root, encoding: "utf8" });
      const message = diagnostic(result);
      assert.notEqual(result.status, 0, message);
      assert.match(message, /value-contract-tile/);
      assert.match(message, /entry/);
      assert.ok(message.includes(fs.realpathSync(path.resolve(project, entry))));
      assert.match(message, /outside|regular file|relative/);
      assert.equal(fs.readFileSync(output, "utf8"), "existing output");
    }
    const config = path.join(project, "dashboard.yaml");
    const output = path.join(project, "dashboard.html");
    fs.writeFileSync(config, "title: Malformed\nname: malformed\nsources:\n  t: {read: \"(VALUES (1)) v(n)\"}\ntiles: null\n");
    fs.writeFileSync(output, "existing output");
    const malformed = spawnSync(cliCommand, cliArgs(["build", config, "--out", output]), { cwd: root, encoding: "utf8" });
    const message = diagnostic(malformed);
    assert.equal(malformed.status, 1);
    assert.match(message, /config\.tiles: must be array/);
    assert.doesNotMatch(message, /TypeError/);
    assert.equal(fs.readFileSync(output, "utf8"), "existing output");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("unsupported imports and unresolved dependencies fail before snapshot", { timeout: 600_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "custom-deps-"));
  try {
    const project = path.join(dir, "project");
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(dir, "outside.mjs"), "export const x = 1;");
    fs.symlinkSync(path.join(dir, "outside.mjs"), path.join(project, "link.mjs"));
    const split = path.join(dir, "out-split");
    const seedConfig = path.join(project, "dashboard.yaml");
    fs.writeFileSync(path.join(project, "tile.mjs"), displayResults);
    fs.writeFileSync(seedConfig, defaultConfig);
    execFileSync(cliCommand, cliArgs(["build", seedConfig, "--out", split, "--split"]), { cwd: root, stdio: "pipe" });
    const splitIndex = fs.readFileSync(path.join(split, "index.html"));
    const splitParquet = fs.readFileSync(path.join(split, "t.parquet"));
    const cases = [
      ["meta", "console.log(import.meta.url);", "import.meta"],
      ["bare", "import 'd3';", "d3"],
      ["remote", "import 'https://example.test/x.mjs';", "https://example.test/x.mjs"],
      ["escape", "import '../outside.mjs';", "../outside.mjs"],
      ["symlink", "import './link.mjs';", "./link.mjs"],
      ["missing", "import './missing.mjs';", "./missing.mjs"],
      ["parse error", "import './word.mjs'; const broken = ;", null],
      ["cycle", "import './cycle.mjs';", "./cycle.mjs"],
      ["css import", "", "@import"],
      ["css remote", "", "https://example.test/image.png"],
      ["css missing", "", "./missing.png"],
      ["missing asset", "", "logo"],
    ];
    fs.writeFileSync(path.join(project, "word.mjs"), "export default 1; export const y = 2;");
    fs.writeFileSync(path.join(project, "cycle.mjs"), "import './tile.mjs';");
    fs.writeFileSync(path.join(project, "tile.css"), "@import './other.css';");
    for (const [label, module, specifier] of cases) {
      fs.writeFileSync(path.join(project, "tile.mjs"), `${module}\nexport const manifest = {customTile: 1}; export function mount() { return {update(){}}; }`);
      let config = defaultConfig.replace("(VALUES (9007199254740992::BIGINT, 7), (9007199254740993::BIGINT, 11))", "(SELECT * FROM missing_source)");
      if (label.startsWith("css ")) {
        const css = {
          "css import": "@import './other.css';",
          "css remote": "p { background: url(https://example.test/image.png); }",
          "css missing": "p { background: url('./missing.png'); }",
        }[label];
        fs.writeFileSync(path.join(project, "tile.css"), css);
        config = config.replace("entry: ./tile.mjs", "entry: ./tile.mjs\n    styles: [./tile.css]");
      }
      if (label === "missing asset") config = config.replace("entry: ./tile.mjs", "entry: ./tile.mjs\n    assets: {logo: ./missing.svg}");
      const configPath = path.join(project, "dashboard.yaml");
      fs.writeFileSync(configPath, config);
      for (const mode of label === "missing" ? ["default", "offline", "split", "remote"] : ["default"]) {
        const out = path.join(dir, `out-${mode}`);
        const outputFile = mode === "split" ? path.join(out, "index.html") : out;
        if (mode !== "split") fs.writeFileSync(outputFile, "existing output");
        const modeArgs = { default: [], offline: ["--offline"], split: ["--split"], remote: ["--remote", "s3://unused-bucket/prefix"] }[mode];
        const result = spawnSync(cliCommand, cliArgs(["build", configPath, "--out", out, ...modeArgs]), { cwd: root, encoding: "utf8" });
        const message = diagnostic(result);
        assert.notEqual(result.status, 0, `${label}/${mode}: ${message}`);
        assert.match(message, /Exact counters/);
        assert.ok(message.includes(label.startsWith("css ") ? "tile.css" : label === "missing asset" ? "logo" : "tile.mjs"));
        if (specifier && label !== "cycle") assert.ok(message.includes(specifier));
        assert.doesNotMatch(message, /missing_source/);
        if (label === "escape" || label === "symlink") assert.ok(message.includes(fs.realpathSync(path.join(dir, "outside.mjs"))));
        if (label === "cycle") {
          assert.match(message.replace(/cycle\.mjs/g, ""), /\b(?:cycle|cyclic|circular)\b/i);
          const separator = String.raw`\s*(?:->|=>|→|,|;|:|\bimports?\b|\bdepends on\b)\s*(?:[^\s,()\[\]<>]+/)?`;
          const edge = String.raw`\s*(?:->|=>|→|\bimports?\b|\bdepends on\b)\s*(?:[^\s,()\[\]<>]+/)?`;
          const closing = name => `(?:${edge}${name}|${separator}${name}(?!\\s*(?::\\d|\\(\\s*line\\s+\\d)))`;
          assert.match(message, new RegExp(`(?:tile\\.mjs${separator}cycle\\.mjs${closing("tile\\.mjs")}|cycle\\.mjs${separator}tile\\.mjs${closing("cycle\\.mjs")})`, "i"));
        }
        if (mode === "split") {
          assert.deepEqual(fs.readFileSync(outputFile), splitIndex);
          assert.deepEqual(fs.readFileSync(path.join(out, "t.parquet")), splitParquet);
        } else assert.equal(fs.readFileSync(outputFile, "utf8"), "existing output");
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing and escaping custom dependencies never upload or replace remote output", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "custom-preflight-"));
  const requests = [];
  const server = createServer((req, res) => { requests.push(`${req.method} ${req.url}`); res.writeHead(404).end(); });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const project = path.join(dir, "project");
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(dir, "outside.mjs"), "export const x = 1;");
    fs.symlinkSync(path.join(dir, "outside.mjs"), path.join(project, "link.mjs"));
    const config = path.join(project, "dashboard.yaml");
    const output = path.join(project, "dashboard.html");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const env = { ...process.env, AWS_ACCESS_KEY_ID: "test-access", AWS_SECRET_ACCESS_KEY: "test-secret", AWS_SESSION_TOKEN: "", AWS_ENDPOINT_URL: origin };
    for (const [name, content] of [["outside.css", "p { color: red; }"], ["outside.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>']]) {
      fs.writeFileSync(path.join(dir, name), content);
      fs.symlinkSync(path.join(dir, name), path.join(project, name));
    }
    const cases = [
      { input: "./missing.mjs", module: "import './missing.mjs';", declaration: "tile.mjs" },
      { input: "./link.mjs", module: "import './link.mjs';", declaration: "tile.mjs", contained: true },
      { input: "./outside.css", extra: "styles: [./outside.css]", declaration: "styles", contained: true },
      { input: "./outside.svg", extra: "styles: [./tile.css]", css: "p { background: url(./outside.svg); }", declaration: "tile.css", contained: true },
      { input: "./outside.svg", extra: "assets: {logo: ./outside.svg}", declaration: "logo", contained: true },
      { input: `${origin}/remote.mjs`, module: `import '${origin}/remote.mjs';`, declaration: "tile.mjs" },
      { input: `${origin}/remote.css`, extra: `styles: [${origin}/remote.css]`, declaration: "styles" },
      { input: `${origin}/image.svg`, extra: "styles: [./tile.css]", css: `p { background: url(${origin}/image.svg); }`, declaration: "tile.css" },
    ];
    for (const { input, module = "", extra, css, declaration, contained } of cases) {
      fs.writeFileSync(config, extra ? defaultConfig.replace("entry: ./tile.mjs", `entry: ./tile.mjs\n    ${extra}`) : defaultConfig);
      fs.writeFileSync(path.join(project, "tile.mjs"), `${module} export const manifest = {customTile: 1}; export function mount() { return {update(){}}; }`);
      if (css) fs.writeFileSync(path.join(project, "tile.css"), css);
      fs.writeFileSync(output, "existing output");
      let failure;
      try { await promisify(execFile)(cliCommand, cliArgs(["build", config, "--out", output, "--remote", "s3://bucket/prefix"]), { cwd: root, env }); }
      catch (error) { failure = error; }
      assert.ok(failure);
      const message = String(failure.stderr) + String(failure.stdout);
      assert.match(message, /Exact counters/);
      if (declaration === "styles") assert.match(message, /styles|dashboard\.yaml/i);
      else assert.ok(message.includes(declaration));
      assert.ok(message.includes(contained && declaration !== "tile.mjs" && declaration !== "tile.css" ? path.basename(input) : input));
      if (contained) {
        assert.match(message, /outside (?:the )?(?:config|project|root|directory|tree)|contain|escap/i);
        assert.ok(message.includes(fs.realpathSync(path.resolve(project, input))));
      }
      assert.deepEqual(requests, []);
      assert.equal(fs.readFileSync(output, "utf8"), "existing output");
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("incompatible output modes remain rejected with a custom tile", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "custom-modes-"));
  try {
    fs.writeFileSync(path.join(dir, "tile.mjs"), displayResults);
    const config = path.join(dir, "dashboard.yaml");
    fs.writeFileSync(config, defaultConfig);
    for (const flags of [["--offline", "--split"], ["--remote", "s3://bucket/prefix", "--offline"], ["--remote", "s3://bucket/prefix", "--split"]]) {
      const output = path.join(dir, "dashboard.html");
      fs.writeFileSync(output, "existing output");
      const result = spawnSync(cliCommand, cliArgs(["build", config, "--out", output, ...flags]), { cwd: root, encoding: "utf8" });
      const message = diagnostic(result);
      assert.notEqual(result.status, 0, message);
      assert.ok(message.includes(flags[0]));
      assert.equal(fs.readFileSync(output, "utf8"), "existing output");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("duplicate and UNION columns fail before overwriting output", () => {
  for (const [sql, column] of [
    ["SELECT 1 AS a, 2 AS a", "a"],
    ["SELECT 1 AS repeated_metric, 2 AS repeated_metric", "repeated_metric"],
    ["SELECT union_value(a := 1) AS choice", "choice"],
    ["SELECT {'nested': union_value(a := 1)} AS record", "record"],
    ["SELECT {'size': union_value(a := 1)} AS record", "record"],
    ["SELECT [union_value(a := 1)]::UNION(a INTEGER)[1] AS choice", "choice"],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "custom-invalid-"));
    try {
      fs.writeFileSync(path.join(dir, "tile.mjs"), displayResults);
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), queryConfig(sql));
      const output = path.join(dir, "dashboard.html");
      fs.writeFileSync(output, "existing output");
      let failure;
      try { execFileSync(cliCommand, cliArgs(["build", path.join(dir, "dashboard.yaml"), "--out", output, "--offline"]), { cwd: root, stdio: "pipe" }); }
      catch (error) { failure = error; }
      assert.ok(failure);
      const message = String(failure.stderr) + String(failure.stdout);
      assert.match(message, /value-contract-tile/);
      assert.match(message, /values/);
      assert.match(message, new RegExp(`\\b${column}\\b`));
      assert.match(message, sql.includes("union_value") ? /union/i : /duplicate/i);
      assert.equal(fs.readFileSync(output, "utf8"), "existing output");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
