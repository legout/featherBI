// Synthetic GUIDs and credentials only; source sessions and authentication are blocked.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = "11111111-2222-4333-8444-555555555555";
const item = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const guard = `
import sys
from unittest.mock import patch
from featherbi.cli import main
with patch('duckdb.connect', side_effect=RuntimeError('unexpected source session')), patch('subprocess.run', side_effect=RuntimeError('unexpected authentication')):
    sys.exit(main(sys.argv[1:]))
`;

test("OneLake scopes and early validation", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fb-onelake-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project");
  const config = path.join(home, ".config/featherbi");
  fs.mkdirSync(cwd);
  fs.mkdirSync(config, { recursive: true });
  const env = { ...process.env, HOME: home, AWS_EC2_METADATA_DISABLED: "true" };
  const run = (...args) => promisify(execFile)("uv", ["run", "--locked", "--project", root, "python", "-c", guard, ...args], { cwd, env });
  const lake = { type: "onelake", workspace_id: workspace, item_id: item, credentials: "identity" };
  const write = credential => fs.writeFileSync(path.join(config, "connections.yaml"), JSON.stringify({ credentials: { identity: credential }, connections: { lake } }));

  await t.test("resolves the item scope with named Azure CLI credentials", async () => {
    write({ provider: "azure_cli" });
    const result = await run("connections", "scopes");
    assert.ok(result.stdout.includes(`abfss://${workspace}@onelake.dfs.fabric.microsoft.com/${item}/`));
  });

  await t.test("rejects incompatible S3 credentials before a source session", async () => {
    write({ provider: "env" });
    await assert.rejects(run("profile", "--connection", "lake", "Files/sales.parquet"), error => {
      assert.match(error.stderr, /credential|provider/i);
      assert.doesNotMatch(error.stderr, /unexpected source session|unexpected authentication/);
      return true;
    });
  });

  await t.test("rejects an item-relative traversal before authentication", async () => {
    write({ provider: "azure_cli" });
    await assert.rejects(run("profile", "--connection", "lake", "Files/../outside.parquet"), error => {
      assert.match(error.stderr, /path|travers|escape/i);
      assert.doesNotMatch(error.stderr, /unexpected source session|unexpected authentication/);
      return true;
    });
  });
});
