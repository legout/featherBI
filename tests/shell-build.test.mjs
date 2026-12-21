import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cliArgs, cliCommand } from "./cli.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = path.join(root, "fixtures/hand/acceptance.yaml");

test("build help advertises shell contract v7", () => {
  const result = spawnSync(cliCommand, cliArgs(["build", "--help"]), { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /contract v7/);
  assert.doesNotMatch(result.stdout, /contract v4/);
});

test("rejects a missing, undeclared or wrong-version shell without replacing output", () => {
  for (const [name, contents] of [
    ["missing", null],
    ["no declaration", "// not a manifest\nexport const manifest = { shell: 7 };\nexport function mount() {}\n"],
    ["version 5", "export const manifest = { shell: 5 };\nexport function mount() {}\n"],
    ["version 4", "export const manifest = { shell: 4 };\nexport function mount() {}\n"],
    ["version 3", "export const manifest = { shell: 3 };\nexport function mount() {}\n"],
    ["version 2", "export const manifest = { shell: 2 };\nexport function mount() {}\n"],
    ["version 1", "export const manifest = { shell: 1 };\nexport function mount() {}\n"],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bad-shell-"));
    try {
      const shell = path.join(dir, "shell.js");
      if (contents != null) fs.writeFileSync(shell, contents);
      const output = path.join(dir, "page.html");
      fs.writeFileSync(output, "previous output");
      let result;
      try {
        execFileSync(cliCommand, cliArgs(["build", config, "--shell", shell, "--out", output]), { cwd: root, stdio: "pipe" });
      } catch (error) {
        result = error;
      }
      assert.ok(result, name);
      const message = String(result.stderr) + String(result.stdout);
      if (name === "missing") assert.match(message, /shell.*(?:not found|cannot be read)/i);
      else if (name === "no declaration") assert.match(message, /manifest.*shell/i);
      else assert.match(message, /shell contract v7/i);
      assert.equal(fs.readFileSync(output, "utf8"), "previous output");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
