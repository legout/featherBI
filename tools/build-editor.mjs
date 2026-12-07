// Makes src/featherbi/assets/editor.bundle.js: CodeMirror 6 with SQL as one ES module (spec 0012 §2). The bundle is committed.
// After changing the versions in package.json run `npm install` and `npm run build:editor`. One bundle, because the CDN's
// per-package files pull two copies of @codemirror/state, which the editor refuses.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const path = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
await build({
  stdin: {
    contents: `
export { EditorState, Compartment } from "@codemirror/state";
export { EditorView, keymap, placeholder } from "@codemirror/view";
export { autocompletion, completionKeymap, closeBrackets } from "@codemirror/autocomplete";
export { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
export { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from "@codemirror/language";
export { sql, StandardSQL } from "@codemirror/lang-sql";
`,
    resolveDir: path("."),
  },
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  legalComments: "none",
  outfile: path("src/featherbi/assets/editor.bundle.js"),
});
