"""E0 fixture table through the installed builder's shipped policy (featherbi.custom.edges). Expected values hand-labelled from spec 0009."""
import sys, platform
from featherbi.custom import edges
OK = [  # (label, source, expected specifiers in order)
 ("side effect, both quotes", "import './a.mjs'; import \"./b.js\";", ["./a.mjs", "./b.js"]),
 ("default", "import a from './a.mjs';", ["./a.mjs"]),
 ("named multiline + comments", "import {\n  a as b, // c\n  c /* d */\n} from\n  '../x/a.mjs';", ["../x/a.mjs"]),
 ("namespace", "import * as ns from './a.mjs';", ["./a.mjs"]),
 ("reexports", "export {a} from './a.mjs'; export * from './b.mjs'; export * as n from './c.mjs';", ["./a.mjs", "./b.mjs", "./c.mjs"]),
 ("inert text", "// import './c.mjs'\n/* import './d.mjs' */\nconst s = \"import './e.mjs'\"; const t = `import('./f.mjs') ${1}`; const r = /import '.\\/g.mjs'/;\nimport './a.mjs';", ["./a.mjs"]),
 ("arrow body", "import './a.mjs'; export const f = x => x * 2;", ["./a.mjs"]),
 ("regex after if head", "import './a.mjs'; if (x) /ok/.test('ok');", ["./a.mjs"]),
 ("division", "import './a.mjs'; const d = a / b / c; const e = (1) / 2;", ["./a.mjs"]),
 ("IIFE minified bundle", "import'./a.mjs';(()=>{var a=1,b=a/2;return/x/g.test(String(b))})();", ["./a.mjs"]),
 ("nested template no import", "import './a.mjs'; const t = `a${`b${c}`}`;", ["./a.mjs"]),
 ("o.import and new.target", "import './a.mjs'; o.import('./x.mjs'); function F(){ return new.target; }", ["./a.mjs"]),
 ("class + async", "import './a.mjs'; class A { async *g() { yield await 1; } static #p = 2; }", ["./a.mjs"]),
 ("emoji byte offsets", "const s='\U0001F63A\U0001F34B'; import x from './q.mjs';", ["./q.mjs"]),
 ("no imports", "export const manifest = {customTile: 1};", []),
 ("valid from identifier", "const from=1;export default from;", []),
]
BAD = [
 ("dynamic", "import('./a.mjs');"), ("dynamic in division", "a / import('./a.mjs');"), ("template interpolation", "`${import('./a.mjs')}`;"),
 ("import.meta", "import.meta.url;"), ("import /**/ .meta", "import /*x*/ .meta;"), ("after U+2028 comment", "// x\u2028import('./a.mjs');"),
 ("nested static", "if (x) { import './a.mjs'; }"), ("bare", "import 'd3';"), ("remote", "import 'https://e.test/a.mjs';"),
 ("scheme-relative", "import '//e.test/a.mjs';"), ("absolute", "import '/a.mjs';"), ("data", "import 'data:text/javascript,1';"), ("blob", "import 'blob:x';"),
 ("json", "import './a.json';"), ("css", "import './a.css';"), ("wasm", "import './a.wasm';"), ("no extension", "import './a';"),
 ("attribute", "import './a.mjs' with {};"), ("reexport attribute", "export {a} from './a.mjs' with {type:'json'};"),
 ("combined default+named", "import x, {y} from './a.mjs';"), ("combined default+ns", "import x, * as y from './a.mjs';"),
 ("escape", "import './\\x61.mjs';"), ("line continuation", "import './a\\\n.mjs';"),
 ("source phase", "import source x from './a.mjs';"), ("deferred", "import defer * as x from './a.mjs';"),
 ("dynamic source phase", "import.source('./a.mjs');"), ("jsx", "const e = <div/>;"),
 ("parse error after valid import", "import './a.mjs'; export {a as"), ("missing brace", "import './a.mjs'; function f() {"),
 ("template specifier", "import `./a.mjs`;"),
]
RECORD = [("duplicate binding (clean tree, invalid ESM)", "import a from './x.mjs';const a=1;"), ("escaped import.meta (clean tree, invalid ESM)", "const x=\\u0069mport.meta.url;")]
fail = 0
for label, src, want in OK:
    try: got = [s for s, _, _ in edges(src.encode())]
    except ValueError as e: got = f"REJECTED {e}"
    ok = got == want; fail += not ok; print(("PASS" if ok else "FAIL"), "accept", label, got)
src = "const s='\U0001F63A\U0001F34B'; import x from './q.mjs';".encode(); (_, a, b), = edges(src)
ok = src[a:b] == b"'./q.mjs'"; fail += not ok; print("PASS" if ok else "FAIL", "byte range", [a, b], src[a:b])
for label, src in BAD:
    try: got = edges(src.encode()); ok = False; msg = f"ACCEPTED {got}"
    except ValueError as e: ok = True; msg = str(e)
    fail += not ok; print(("PASS" if ok else "FAIL"), "reject", label, "::", msg)
for label, src in RECORD:
    try: print("RECORD accepted", label, edges(src.encode()))
    except ValueError as e: print("RECORD rejected", label, e)
print(f"{platform.machine()} {sys.version.split()[0]}: {len(OK)+1} accept/range, {len(BAD)} reject, failures {fail}")
sys.exit(1 if fail else 0)
