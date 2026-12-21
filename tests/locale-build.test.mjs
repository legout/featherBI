import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const hand = { sales: { read: "read_parquet('sales.parquet')" } };
const revenue = "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}";

test("the build rejects a note, subtitle or source label over 200 characters", () => {
  const long = "x".repeat(201);
  const tiles = [{ type: "kpi", title: "Revenue", sql: revenue }];
  const valid = fs.mkdtempSync(path.join(os.tmpdir(), "locale-"));
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(valid, "sales.parquet"));
    fs.writeFileSync(path.join(valid, "dashboard.yaml"), JSON.stringify({ title: "Locale", sources: hand, subtitle: "x".repeat(198) + "📈!", tiles }));
    execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: valid, stdio: "pipe" });
    assert.ok(fs.existsSync(path.join(valid, "dist/locale.html")));
  } finally {
    fs.rmSync(valid, { recursive: true, force: true });
  }
  for (const [config, named] of [[{ subtitle: long, tiles }, /subtitle/], [{ source_label: long, tiles }, /source_label/], [{ tiles: [{ ...tiles[0], note: long }] }, /note/]]) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "locale-"));
    try {
      fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(tmp, "sales.parquet"));
      fs.writeFileSync(path.join(tmp, "dashboard.yaml"), JSON.stringify({ title: "Locale", sources: hand, ...config }));
      assert.throws(() => execFileSync(cliCommand, cliArgs(["build", "dashboard.yaml"]), { cwd: tmp, stdio: "pipe" }), named);
      assert.equal(fs.existsSync(path.join(tmp, "dist")), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});
