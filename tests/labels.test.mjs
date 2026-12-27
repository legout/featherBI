// Spec 0018 §5, plan 0018 T5: every page text comes from the label table. A known English text left as a literal in the
// renderer or the default shell would stay English on a German page.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = file => fs.readFileSync(new URL(`../src/featherbi/assets/${file}`, import.meta.url), "utf8");
const tables = JSON.parse(read("labels.json"));
const slots = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test("en and de have the same keys, and each German text keeps its English slots", () => {
  assert.deepEqual(Object.keys(tables.de).sort(), Object.keys(tables.en).sort());
  for (const [key, en] of Object.entries(tables.en)) assert.deepEqual(slots(tables.de[key]), slots(en), key);
  assert.deepEqual(slots(tables.en.zoomDays), ["n"]); // a count is `{n}` (spec 0018 §5), as an author's override writes it
});

test("table filter promotion has localized text in both languages", () => {
  const key = Object.keys(tables.en).find(key => tables.en[key] === "Apply to dashboard");
  assert.ok(key, "the table filter promotion action must have a label");
  assert.equal(tables.de[key], "Als Dashboard-Filter übernehmen");
});

test("no English page text stays a literal in the renderer or the default shell", () => {
  // Code, not comments: a comment may quote a text.
  const code = file => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const found = [];
  for (const file of ["renderer.js", "tables.mjs", "shell.js"]) {
    const source = code(file);
    for (const text of Object.values(tables.en)) {
      // The fixed part of a text: the longest run without a slot, at least two words, so a lone word such as "Table" or
      // "Value" (also a column or a key) does not count.
      const fixed = text.split(/\{\w+\}/).map(part => part.trim()).sort((a, b) => b.length - a.length)[0];
      if (!/\w+\W+\w+/.test(fixed)) continue;
      if (source.includes(`"${fixed}"`) || source.includes(`\`${fixed}`) || source.includes(`${fixed}\``)) found.push(`${file}: ${fixed}`);
    }
  }
  assert.deepEqual(found, []);
});
