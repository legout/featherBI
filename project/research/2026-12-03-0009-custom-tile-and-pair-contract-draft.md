# Proposed contract draft: custom tiles, offline assets, Pair preview and recovery (P0 / #189)

Status: **PROPOSED DRAFT for owner review, revision 2 (2026-12-03). Not approved; not a spec revision.** It authorizes no implementation, dependency, release or change to [spec 0009](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md), [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md) or [plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md); the parent reconciles those only after the owner's explicit approval of a named revision. Issue [#189](https://github.com/legout/featherBI/issues/189); draft PR [#217](https://github.com/legout/featherBI/pull/217). Evidence: [oracle report](https://github.com/legout/featherBI/issues/189#issuecomment-7356624883), [evidence draft](2026-11-30-0009-pair-packaging-gate.md), [earlier probes](2026-12-01-pair-undo-and-assets-probes.md). Revision 1 is commit `a50d54d`; this revision records the owner decisions of 2026-12-03, withdraws what main has overtaken, and separates old evidence from the current engine. Planning-contract v1; installed provenance unknown.

**Nothing in this revision was run.** Every prototype result is quoted from the oracle report; every code fact was read at main `292a250` and is marked as read.

**Labels.** **[Observed]** oracle result. **[Read]** a fact read from source at a named commit, not executed. **[Established]** approved in spec 0009, ADR 0005 or `AGENTS.md` (cited). **[Decided]** an owner decision on #189 (cited) that is not yet reconciled into the spec. **[Design]** a team technical proposal in this draft; the owner reviews it with the draft. **[Open]** a product choice only the owner can make (§11.3). **[Placeholder]** an unmeasured number nobody proposes for approval (§8).

## 1. Owner decisions recorded

These are decided and are not re-asked below. Each row says what this draft does with it.

| ID | Decision | Source | In this draft |
|---|---|---|---|
| A0 | #189 is a read-only spike; the foreman owns research/spec/plan edits and requests approval for material changes. A bounded contract **draft** may be prepared; that is not approval of any API, dependency or release. | [7340805728](https://github.com/legout/featherBI/issues/189#issuecomment-7340805728), [7356653754](https://github.com/legout/featherBI/issues/189#issuecomment-7356653754), [7374490111](https://github.com/legout/featherBI/issues/189#issuecomment-7374490111) | This file is that draft. |
| D1 | Bounded, documented static relative JS imports for v1; unsupported forms fail with a diagnostic. Parser feasibility remains to be proven; no new dependency approved. | [7375803697](https://github.com/legout/featherBI/issues/189#issuecomment-7375803697) | §3 subset; §9 E0; §12 risk. |
| D2 scalar | Integers outside the JS safe range and DECIMAL are exact strings; date/time values are strings. | [7375423258](https://github.com/legout/featherBI/issues/189#issuecomment-7375423258) | §4 scalar table; E1–E4. |
| D2 nested | Plan for both explicit SQL unpacking and native nested values; never silently flatten (UNNEST changes cardinality). Representation, nested precision, null behavior and both adapters remain to be specified and verified. | [7375889578](https://github.com/legout/featherBI/issues/189#issuecomment-7375889578) | §4 nested shapes; E5. |
| D2 binary | BLOB values, including nested BLOBs, as documented base64 text. | [7377944791](https://github.com/legout/featherBI/issues/189#issuecomment-7377944791) | §4 BLOB row; E6. |
| D3 | Custom tile files must resolve within the config directory tree after symlink resolution. | [7375423258](https://github.com/legout/featherBI/issues/189#issuecomment-7375423258) | §3 path rule. |
| D4 | Reject remote JS/CSS imports during the v1 build; authors bundle libraries locally; trusted code may still make runtime network requests. | [7374725303](https://github.com/legout/featherBI/issues/189#issuecomment-7374725303) | §3 rejected forms; §5. |
| D5 | Typed preview-state handoff preserving valid filters, including open dates, and the selected tab. | [7374725303](https://github.com/legout/featherBI/issues/189#issuecomment-7374725303) | §6 handoff. |
| U1 | No silent deletion of recovery copies; stop creating new checkpoints with a clear error if storage cannot safely continue. | [7377944791](https://github.com/legout/featherBI/issues/189#issuecomment-7377944791) | §7 failure semantics; O4. |

Not decided by any of these: the timestamp text format, the nested-value representation and disambiguation, storage error behavior (specified here as a design), result/asset size caps, the remainder of this draft, any implementation or dependency (the owner's own caveats in [7375423258](https://github.com/legout/featherBI/issues/189#issuecomment-7375423258), [7375803697](https://github.com/legout/featherBI/issues/189#issuecomment-7375803697), [7377944791](https://github.com/legout/featherBI/issues/189#issuecomment-7377944791)).

## 2. Evidence and its dating

### 2.1 Observed prototype (oracle, 2026-12-02, source `e59eb58`) — scope unchanged

- **[Observed]** The installed 0.1.0 wheel (sha256 `957a7ef4…f113`), unmodified, built one offline HTML through a Python-side packager's generated **v2** shell carrier. Fixture: `import './lib/labels.mjs'` → re-export from `../words.mjs`, a side-effect import, one CSS `url("../img/red.svg")`, one explicit `logo` asset, one hand-built KPI and the real validated `actions.dim`. Chromium 159, `file://`, offline context, HTTP(S) aborted: button **Select EU**, CSS pixel `[255,0,0,255]`, `api.asset('logo')` pixel `[0,0,255,255]`, KPI 20 → 7 (`#region=EU`), page errors `[]`. Output 69,339,840 bytes, sha256 `7aafdc07…051f`. Two negative cases (`../words.mjs` absent; `logo` bytes absent) failed **in the prototype before the CLI ran**; no output existed after either.
- **[Observed]** Not shown: general parsing, cycles, dynamic import, WASM, workers, fonts, bare packages, Firefox for this candidate, exact BIGINT option identity, any preview or undo behavior. The prototype's regular expressions are not a parser.
- **Which engine that was.** At `e59eb58` the default engine was Haybarn-Wasm 2.0.1-rc3, `--offline` was refused for `engine: duckdb-wasm`, and upstream was dev57 on DuckDB 1.5.4 (PR #221 description). The observed offline result is therefore evidence for the **packaging seam only**, on the then-default engine. It is not evidence about today's default engine, and it used a v2 carrier that the v3 decision retires.

### 2.2 Current engine and modes (main `292a250`; #219 closed by PR #221, merged 2026-12-03) — **[Read]**

- The default engine is upstream `@duckdb/duckdb-wasm` 1.33.1-dev127.0 (DuckDB v2.0.1, `base` bundle); `engine: haybarn` selects Haybarn-Wasm 2.0.1-rc3 (`src/featherbi/config.py`: `ENGINES = ["duckdb-wasm", "haybarn"]  # the first is the default`; `src/featherbi/assets/vendor.lock.json` versions). ADR 0001 decision 2 is amended, spec 0001 is revision 5 (wording), spec 0002 step 7, `CONTEXT.md`, `README.md`, `skill/featherbi/SKILL.md`, `skill/featherbi/references/config.md`, `skill/featherbi/references/troubleshooting.md` and `CHANGELOG.md` say so (commit `292a250`).
- `--offline` works with **either** engine: the page hands each worker its pinned Parquet extension (a `fetch` shim for Haybarn, a synchronous `XMLHttpRequest` for upstream). The refusal `--offline is not available for engine "duckdb-wasm"` is gone from `src/featherbi/cli.py` and from the troubleshooting table.
- Still rejected: `--offline and --split cannot be combined`; `--remote cannot be combined with --offline or --split` (`cli.py`, `build`). Remote uploads **before** `render`; the source folder is the lexical absolute parent of the config (`Path(os.path.abspath(args.config)).parent`).
- Evidence on main covers **built-in tiles** only: CI run 47100453875 (test and detect) green; hand-built offline journeys on both engines in Chromium and Firefox (PR #221 report). **No custom-tile, preview or recovery evidence exists on either current engine.** "Both current adapters" in this draft means dev127 and rc3, not the builds the oracle saw.
- **Spec text now stale, for the foreman to reconcile (not edited here).** Spec 0009 "Dependencies, offline and reproducibility" says "Existing mode-specific constraints, including `--offline` with `engine: duckdb-wasm` and `--split`, remain unless explicitly changed"; main no longer has that constraint. The same paragraph's "Online output may refer to external resources" and "may fetch them at build time" are narrowed by D4.

### 2.3 Code facts this contract depends on — **[Read]** at `292a250`

`git diff e59eb58..292a250 -- src/` touches only the Parquet hand-over, chart animation, theme palette and shell rows, so the oracle's reading of these paths still holds.

- **Build-time value path** (`src/featherbi/sources.py`). `jsonable(v, exact)` returns an int as a Number while `abs(v) <= 2**53` and as digit text beyond. `AS_TEXT` casts `DECIMAL(w,s)`, `U?HUGEINT`, `UBIGINT`, `BIGNUM`, `INTERVAL`, `UUID` and `DATE`/`TIME` types to VARCHAR **before** `jsonable`, so those values are text even when small; plain `BIGINT` is not in `AS_TEXT`. Nested types (`NESTED = {list, struct, map, array, union}`) go through `to_json(...)::VARCHAR`. `rows()` feeds `build_model` (dimension options, range limits) in `validate.py`.
- **Browser value path** (`src/featherbi/assets/renderer.js`). `plain(value, type, exact)` keeps a BigInt only when `exact` and not `Number.isSafeInteger`, otherwise `Number(value)`; DECIMAL becomes `value.valueOf(type.scale)`; TIMESTAMP values travel as the row's number, with `rows.stamps` giving text through `stampTexts` (the engine's VARCHAR-cast form; `+00` for a zoned type). `query(sql, params, exact = false)`: `exact` is true only for brushed tiles (line 159) and SQL tables (`LIMIT 1001`, line 944). `src/featherbi/assets/filters.mjs:164` records that a wide DECIMAL is rounded to a double ("upgrade when one needs exact decimals"). There is no LIST/STRUCT/MAP/BLOB handling and no custom-tile path.
- **Shell v2 public contract** (`skill/featherbi/references/shell.md`): a range value is a number except an integer outside ±(2^53 − 1), which is a digit string; options are the original option values; `dim` rejects the whole call on a non-option; names are read as own properties.

## 3. Declaration grammar (feeds #190/#191)

**[Design]** One tile in `dashboard.yaml`; paths are relative to the config directory:

```yaml
- type: custom
  title: Sales by region
  entry: ./tiles/map.mjs            # required, ES module
  styles: [./tiles/map.css]         # optional, ordered
  assets: {logo: ./img/logo.svg}    # optional, name -> file
  queries:                          # required, one or more (spec 0009)
    byRegion: "SELECT region, sum(amount) AS total FROM sales WHERE {filters} GROUP BY 1"
  exclude: [region]                 # same tile-level semantics as built-in tiles
```

- None of these keys on a `custom` tile exists today: `dashboard.schema.json` has a string `type` and `validate.py::_check_tiles` allows five built-in types. `type: custom`, an entry file, `queries` and `exclude` are the spec's candidate; the key names are this draft's.
- **[Design]** `queries` names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$` and are unique per tile. Each query is validated by the existing placeholder and locked-snapshot rules, with the error naming tile and query. The validator also records each query's **DuckDB column names and types** (it already runs the query and has `rel.types`) and rejects duplicate column names, because a plain object keyed by column name would silently drop one. `exclude` applies to every query of the tile; being custom excludes nothing by itself.
- **[Design]** Asset names match `^[a-z][a-z0-9_-]{0,63}$`, are unique per tile and each name maps to a local file.
- **[Decided D3]** Every path (`entry`, each style, each asset, every discovered import and CSS reference) must exist, be a regular file **after resolving symlinks** and resolve inside the config directory tree; otherwise a build error names the declaration, the resolved path and the escape. The config's directory is resolved lexically, as `cli.py` does for sources.
- **[Decided D4]** No remote module or stylesheet reference is fetched or passed through in v1, in any mode. `http(s):`, `//host/…`, bare package names and absolute paths are rejected with a diagnostic naming importer, specifier and reason, with "bundle this beforehand or declare it as a local asset". Authors bundle libraries into the entry graph; trusted code may still make runtime network requests (§5).
- **[Design]** Asset types: the probe's image set only (`png jpg jpeg gif webp avif svg`), by extension; anything else is a build error naming the asset. Fonts, audio, video, `.wasm` and workers are not supported in v1. No size numbers (§8).

### Static import subset — **[Decided D1]** bounded, documented, static, relative; diagnostic on unsupported forms. **[Design]** the exact lists

Accepted at module top level, specifier a quoted literal starting `./` or `../` and ending `.js` or `.mjs`, resolved against the **importing** file's directory: `import "x"`, `import a from "x"`, `import {a as b, c} from "x"`, `import * as ns from "x"`, `export {a} from "x"`, `export * from "x"`, `export * as ns from "x"`; either quote style; line comments, block comments and multi-line import statements between tokens.

Rejected with a diagnostic naming importer, specifier and reason: bare specifiers; remote, absolute, `data:` and `blob:` specifiers (D4); `import(...)`; `import.meta` in code; import attributes (`with {…}`); JSON, CSS and WASM module imports; template-literal specifiers; escape sequences inside a specifier; and **cycles**, reported with the chain. A diamond (two importers of one module) is allowed; the rewriter gives one module one identical URL, so there is one instance.

**Feasibility is unproven and no dependency is authorized** (D1). A lexer must tell strings, comments, template literals and regular expressions apart; the regex-versus-division ambiguity is the hard case. **[Design]** It fails closed (rejects the file when it cannot classify a token) and never skips a possible import; the claim is "the documented subset", never "any JavaScript". The repository already applies the same rule to vendor bundles (`assets.py`: "nothing may still use import.meta; a Perspective upgrade that moves one fails the build"). #191 proves the lexer with a fixture table (E0) before the owner treats the subset as final; if a robust lexer needs a dependency, return to the owner.

**[Open, technical, for #191]** Whether nested data URLs (observed) or an import map (untested) carries the graph. Import-map entries may remove the nesting inflation and the cycle limit; one bounded experiment decides. Not a product choice.

CSS (`styles`, in declared order, after app CSS). **[Design]** Quoted and unquoted `url(…)` with a relative local image path is embedded as a data URL; `url(data:…)` and `url(#…)` pass through; `@import`, remote URLs, fonts and `image-set` members that cannot be resolved are build errors. CSS is global to the page in v1 and the documentation tells authors to prefix selectors; scoping is a feature nobody asked for.

### Ordering and failure — **[Design]**, following the observed ordering

Resolution and preflight run after config load and **before** snapshot, upload or output, in every mode. A failure changes no output and uploads nothing; diagnostics name tile, declaration or importer, and the missing or unsupported input; an existing output is never rewritten.

## 4. Module, lifecycle and results (#190)

### Module — **[Design]** on the spec's candidate

```js
export const manifest = {customTile: 1};
export function mount(host, api) { /* sync */ return {update, resize, themeChanged, destroy}; }
// update({results, filters, theme, signal}) ; resize({width,height}) ; themeChanged({dark}) ; destroy()
```

- The build never executes author JS, so the manifest and `mount` are checked in the browser: a missing or unsupported manifest, or a non-function `mount`, is a tile-attributed error before `mount`. `update` is required; `resize`, `themeChanged`, `destroy` are optional. No automatic retry.
- `api = {id, asset(name), dim, toggle, date, range}`: the existing core actions with unchanged validation (shell.md; specs 0007/0008). `dim` replaces, `[]` is All and an invalid member rejects the whole call; `range` is inclusive, takes finite numbers, exact digit strings or `null`, ignores min > max and clears on both `null`; `date` takes a calendar day or `null`. No renderer-private mutators. After `destroy`, action calls are ignored. `api.asset(name)` returns a URL string; an undeclared name raises a tile-attributed error and fetches nothing.
- `filters` is a detached snapshot `{dims, from, to, ranges}`, as the shell receives it. Option lists, bounds and default dates are not exposed in v1 (**[Open O5]**; the spec's interface list does not name them).
- **Generations.** One filter state → one generation of all named queries, delivered together only if all succeed and the generation is current; closed tabs do not query; a newer generation or `destroy` aborts the previous `signal`. The renderer does not await an old `update` before starting the next. A synchronous throw or rejection is shown only if current and live; a stale rejection neither sets nor clears an error; a later clean generation clears it. Later asynchronous errors are the author's; **[Design]** `api.reportError(err)` (one line) lets a handler attribute one.
- `resize({width,height})` from the host's content box in CSS pixels: first nonzero size and each changed visible size, duplicates coalesced, redelivered when the host becomes visible, observer disconnected on removal. `themeChanged({dark})` on scheme change. Neither reruns SQL; the initial `update` carries `theme: {dark}`. Hidden tab and `pagehide`: abort, no new queries; `destroy` at most once.
- Shell v3 **[Established]**: a sized non-KPI host, `handle.update({busy, empty, error})`, the shell places the tile-named error; the author owns keyboard, labels and focus inside the host; the module version is independent of the shell version; v2 is rejected before output or upload. The full v3 text is #190's.
- Not a sandbox **[Established]**; the documentation says so.

### Results — scalars

**[Decided D2 scalar]** integers outside the JS safe range and DECIMAL are exact strings; date/time values are strings. **[Design]** the formats below; the last column is what exists today (§2.3).

| SQL value | Delivered (proposal) | Today |
|---|---|---|
| NULL | `null` | — |
| BOOLEAN | `true` / `false` | same |
| INTEGER within ±(2^53 − 1) | Number | rounded Number unless `exact` |
| INTEGER outside, **including exactly ±2^53** | exact digit string `"9007199254740993"` | a BigInt only in exact mode; options keep 2^53 as a Number (`jsonable`) |
| DECIMAL(w,s) | exact string in DuckDB's VARCHAR-cast form with all `s` decimals: `"100.00"`, `"-2.50"` | `valueOf(scale)` gives a double; a wide DECIMAL is rounded (`filters.mjs:164`) |
| DATE | `"YYYY-MM-DD"`; `infinity` and `-infinity` as DuckDB's own text, as `page.defaultDates` already carries them | locale-formatted by built-in tiles |
| TIMESTAMP without zone | `"2025-01-05 14:30:00.123456"`: the engine's VARCHAR-cast text as `stampTexts` writes it, fraction to the column's precision, trailing zeros dropped | a number in ms plus `rows.stamps` text |
| TIMESTAMP WITH TIME ZONE | a string; **format [Open O1]** | `stampTexts` gives `+00`; options carry the build machine's offset |
| DOUBLE / REAL | Number as the engine gives it, NaN and ±Infinity included (`range` already rejects non-finite endpoints) | same |
| text | string | same |

Two things the table must not hide:

- **Form identity.** A value a tile passes back to `dim` must be identical (`Object.is`) to its embedded option. Options come from the build-time path (`AS_TEXT` cast, then `jsonable`): DECIMAL, DATE, TIME, UBIGINT and HUGEINT options are therefore **text**, a plain BIGINT option is a Number up to 2^53 and digits beyond, a BOOLEAN option is a boolean. **[Design]** The custom-tile converter derives each scalar's form from the **column's DuckDB type** (embedded per query by the validator) with the same rules that produced the options, preferably by letting the engine cast (`(col)::VARCHAR` over a wrapped `(tile SQL)`, which keeps cardinality) as the build does; formatting in JS (as `stampTexts` does) is the alternative where a cast is impossible. Unproven on both adapters (E4).
- **Conflict C1, sharpened.** `jsonable` uses `abs(v) <= 2**53`, shell.md says outside ±(2^53 − 1), and `plain` uses `Number.isSafeInteger`. Exactly ±2^53 is therefore a Number in options but a digit string in results, and `dim` would reject it. **[Design]** Align the build-time boundary to shell.md (one comparison) so exactly 2^53 is text on both paths. That is a change to existing code: E1/E2 run first and the foreman routes the fix to #190. Reachable: a BIGINT dimension holding exactly 9007199254740992 and a tile that passes it back.

### Results — nested values

**[Decided D2 nested]** both explicit SQL unpacking and native nested values; never a silent flatten. **[Decided D2 binary]** BLOB, nested included, as documented base64 text. **[Design]** the shapes:

| SQL | Delivered (proposal) |
|---|---|
| LIST / ARRAY (`T[]`) | Array, one element per position in SQL order, each element by these same rules. Three distinct values: `NULL::INT[]` → `null`, `[]::INT[]` → `[]`, `[NULL]::INT[]` → `[null]` |
| STRUCT | Plain object with the field names as own properties in declaration order, each field by these same rules; read a field by bracket access or `Object.hasOwn` (shell.md's convention for a field named `constructor`) |
| MAP(K, V) | **Recommended: array of `[key, value]` pairs in SQL order**, keys and values by these same rules; keys may be of any type and nothing is stringified. Alternative: an object with string keys, which is convenient but makes `MAP(VARCHAR, INT){'1': 1}` and `MAP(BIGINT, INT){1: 1}` collide and needs a build diagnostic for non-text keys (**[Open O2]**) |
| BLOB | Base64 text of the bytes, RFC 4648 with padding: `'\x00\xff\x41'::BLOB` → `"AP9B"`, `'AB'::BLOB` → `"QUI="`, empty BLOB → `""`, NULL → `null`. Nested BLOBs by the same rule |
| BIGINT, DECIMAL, DATE, TIMESTAMP or BLOB inside a nested value | the scalar rule above, applied recursively: a BIGINT beyond 2^53 inside a LIST is a digit string; a DECIMAL inside a STRUCT is an exact string |
| UNION | not named by the owner (**[Open O2]**): a diagnostic in v1 (recommended) or a STRUCT-like shape |

- **Cardinality is preserved.** One delivered row per result row; conversion is per cell; the build never rewrites the author's SQL. `unnest` in author SQL changes the row count by the author's own choice, and the documentation says so.
- **Explicit unpacking** is the author's path: any scalar-producing SQL (`base64(b)`, `to_json(l)`, `l[1]`, `struct_extract(s, 'a')`, `strftime(ts, …)`) is delivered by the scalar rules, and `base64(col)` gives the same text as the native BLOB rule (E6).
- **Type collisions are real.** Delivered values are plain JS values and carry no SQL type: a BLOB's base64 and a VARCHAR holding the same text, a DATE string and a VARCHAR date, a digit string and a VARCHAR of digits, a LIST and the text `to_json` returns all look alike. **[Design]** Each result also carries `columns: [{name, type}]` with the DuckDB type names the validator recorded (an extension of the existing `rows.columns`), which is also what the converter needs for form identity. Alternatives: typed envelopes (verbose, and contrary to the owner's plain-string choices) or nothing ("the author knows the SQL"). For review with this draft.
- **The owner's question** ([7375803697](https://github.com/legout/featherBI/issues/189#issuecomment-7375803697)): can nested SQL values be unpacked cleanly on the fly? Technically yes, in principle: a per-cell recursive conversion at the result boundary keeps cardinality and needs no SQL rewrite, and both adapters expose typed List, Struct, Map and Binary vectors. Unmeasured: the per-adapter value shapes (BigInt or number inside a List, Decimal objects inside a Struct, Binary as a `Uint8Array`), what the build-time `to_json` path does with BLOBs and non-text map keys, and the cost for large nested results. E5 and E6 measure them. No custom tile exists today, so none of this is a claim about current behavior.

## 5. Asset embedding by mode (#191)

- Local bytes (the entry graph, styles, declared assets, CSS images) are embedded in **every** output mode. **[Established]** output needs no source server; **[Decided D4]** v1 has no remote references, so there is no other source of those bytes. Consequence for the owner to confirm in review (not a separate decision): default, `--split` and `--remote` pages inline them; in `--split` they go into `index.html`, not the folder. Revision 1's C2 is thereby resolved by D4.
- The current mode rules on main (§2.2) are unchanged by this contract: `--offline` with either engine; `--offline` with `--split` rejected; `--remote` exclusive.
- D4 narrows the spec's "online output may refer to external resources" and "may fetch them at build time": v1 fetches nothing and checks no remote digest; for the foreman to reconcile (§2.2). A remote-descriptor design (`url`, `version`, `sha384`, redirect and cache policy) would be a separate request.
- Runtime `fetch` and URL construction cannot be ruled out statically; a blocked-network journey verifies the exercised paths only. **[Established]**

## 6. Preview publication and snapshot identity (#192)

**[Design]** Preview is a CLI-owned local process; the browser only reads. Command names are #192's.

- **Identity**: an in-memory SHA-256 of canonical JSON: the lexical absolute config directory, the ordered resolved `sources` declarations (names, `read`/`attach`/`table`/`sql`), the fixed DuckDB binding and session version, and any builder option #192 proves affects source reads. It excludes HTML bytes, tile, presentation, SQL and asset edits, the output mode, the browser engine (a config key that does not affect the native snapshot) and credentials. It is never logged, written or served. If the builder cannot show that credentials, environment, extensions or symlink targets are unchanged, identity is **uncertain** and a fresh snapshot is required. A remote data change is not detected; only an explicit refresh rereads it.
- **Reuse**: presentation, tile SQL, config and asset edits reuse the bytes and are revalidated against them; changed or uncertain identity needs a successful fresh snapshot. First snapshot failure: the preview exits with the error and publishes nothing. After a failed refresh the last complete page stays, labelled stale; retry is the next explicit refresh or an edit that triggers a rebuild.
- **Serialization**: one build at a time (`sources.opened` uses process-wide `chdir`); a monotonically increasing generation; atomic replacement of the complete HTML plus identity only if that generation is the latest; superseded builds are discarded; failed builds publish nothing.
- **Triggers**: watch the config, each declared entry, style and asset, every discovered import or CSS reference and the parent directory of a missing one, the theme logo and an external shell. Debounce: no number (§8). Refresh is a CLI-side command, not an HTTP endpoint.
- **Serving**: `127.0.0.1` (and `::1` optionally); only the current HTML and a read-only status document (generation, stale flag and reason, section titles). No project tree, history, refresh, write or agent authority. The preview wrapper is injected at serving time, never in `build` output; the accessible stale notice (`role="status"`) is the wrapper's.
- **State across reload — [Decided D5] typed handoff. [Design]** The wrapper records the current validated state `{tabTitle, dims, from, to, ranges}` in `sessionStorage` before it triggers a reload, and after load applies it through the same validated actions the page already gives its shell (`actions.dim`, `actions.date`, `actions.range`, `tab`). The existing validation then drops a removed option and keeps an open date or a default the input cannot show, which the hash alone cannot (oracle: `parseHash` restores dates only as an ordered pair of valid ISO days and matches options by printed text). Tab title → new 1-based position; the first tab when removed or renamed. No zoom or scroll promise. #192 designs the read-only hook the wrapper needs; the shell's `filters()` callback already receives the snapshot. Preview-only; exported HTML carries none of it.

## 7. Recovery copies (#193)

- A **step** is one author instruction. The agent declares every path it will touch (created and deleted files included) in a `begin` call; the tool records existence, exact bytes and mode **before** any edit and refuses on any failure, so the agent edits nothing. `end` records post-bytes and reports watched paths changed outside the declared set as uncovered. Whether this is CLI commands or a skill procedure is #193's (technical); the watcher alone cannot reconstruct preimages.
- Location: a `mkdtemp` directory (mode 0700) outside the project and every served or watched root, with a session lock and a manifest. Symlinks are recorded as links, not followed; non-regular files are refused.
- **Recover step N**: a fresh unique subdirectory, exclusive creates, a copy of each prior file and a manifest `{original path, existed, copy path}`. It never writes an original; multiple steps and later independent edits stay distinct; it reports partial failure; it does not trigger a rebuild, only an authorized source edit does. Application is a separate instruction that shows the diff against the **current** bytes at inspection, asks for confirmation, and is described as a point in time only.
- Crash remnants: the next start lists them; they are never restored or deleted silently. Raw dataset files are not captured unless declared; the documentation says recovery of large data files is not promised.

### Storage-failure semantics — **[Decided U1]** no silent eviction, stop with a clear error. **[Design]** the exact meaning

- **No step is ever evicted, overwritten or deleted by the tool**, at a limit, at session end or after a crash. There is no step count and no byte budget.
- **"Cannot safely continue"** means any of: the storage root is gone, is no longer the private directory this session created (owner, mode, not a symlink) or is not writable; free space is below the **measured need** of this step (the sum of the exact byte sizes of the declared pre-images plus the manifest, measured at `begin`, with no fixed threshold); a read of a declared path fails; a declared path is neither a regular file nor a symlink; any write error during capture (`ENOSPC`, quota, `EACCES`, `EIO`).
- **On failure** `begin` exits non-zero naming the step, the path and the OS reason. No source is edited (the agent's rule: no edit after a failed `begin`). The partial step directory is **kept and named** in the message, never deleted; earlier steps are untouched; the session's copies remain inspectable.
- **[Open O4] Unresolved material workflow choice:** what the author may do once checkpoints stop. (a) Continue editing **without** recovery under an explicit, recorded author instruction. (b) Name earlier steps to remove in a separate confirmed instruction: a deletion, not silent, but still a deletion of recovery copies, so it is the owner's. (c) End the session, or point recovery storage elsewhere and start a new one. Recommended: (c) by default, (a) only on record, (b) only if the owner wants it.

## 8. Isolated placeholders — none proposed for approval

The owner: no placeholder limits are proposed for approval ([7375763118](https://github.com/legout/featherBI/issues/189#issuecomment-7375763118), [7377944791](https://github.com/legout/featherBI/issues/189#issuecomment-7377944791)). Revision 1's numbers (8 MiB per file, 32 MiB in total, 100,000 rows, 250 ms, 50 steps, 64 MiB) are withdrawn. What remains:

| Item | Status | Before any number exists | Who decides |
|---|---|---|---|
| Per-file and total embedded size | no number | measure real tile graphs and page weight on both engines | owner, after measurement (O3) |
| Rows per query | no number; **never** silent truncation | measure built-in behavior and large nested results | owner (O3: whether a cap exists at all) |
| Reload debounce | no number | #192 measures edit-to-rebuild latency | team, in #192 |
| Steps or bytes of recovery storage | obsolete: U1 forbids eviction; the only check is the measured need of the next step (§7) | — | — |
| Free-space floor | not proposed | would be a number; measure first | owner |

## 9. Validation plan (bounded; hand-worked oracles; both current adapters)

Nothing below ran in this attempt. Each example names its oracle (an owner decision, DuckDB semantics or a hand computation), never adapter output. Run each on `engine: duckdb-wasm` (dev127) **and** `engine: haybarn` (rc3), in Chromium and Firefox, over `file://` with the network blocked, and record both adapters' raw shapes before any converter exists.

| # | Issue | Example | Expected (oracle) |
|---|---|---|---|
| E0 | #191 | Fixture table of JS and CSS inputs: comments, strings, templates, regex versus division, a minified bundle, multi-line imports, `import.meta` in code, a cycle, a bare specifier, a `data:` specifier, `@import`, an unquoted `url()` | accept or reject per §3, each rejection naming importer and specifier; an unclassifiable token rejects the file (the lexer fails closed) |
| E1 | #190 | BIGINT column `9007199254740991`, `9007199254740992`, `9007199254740993`, `-9007199254740993` | Number `9007199254740991`; strings `"9007199254740992"`, `"9007199254740993"`, `"-9007199254740993"` (D2; shell.md boundary); the same forms as options after the C1 fix |
| E2 | #190 | Spec acceptance 6: counters `9007199254740992` and `9007199254740993`; the tile passes the delivered upper value as a minimum with an open maximum | only the upper row; `"9007199254740992"` selects both; a value recovered from the rounded Number would select both and is forbidden |
| E3 | #190 | `DECIMAL(10,2)` 100 and −2.5; `DECIMAL(38,10)` `12345678901234567890.1234567891` | `"100.00"`, `"-2.50"`, `"12345678901234567890.1234567891"` (DuckDB's VARCHAR cast keeps the scale; exact per D2) |
| E4 | #190 | DATE `2025-01-05` and `infinity`; TIMESTAMP `2025-01-05 14:30:00.123456` and `.100000`; TIMESTAMPTZ `2025-01-05 13:00:00+01` with the build machine at +01; a UBIGINT dimension option and its result value | `"2025-01-05"`, `"infinity"`, `"2025-01-05 14:30:00.123456"`, `"2025-01-05 14:30:00.1"`; the zoned value by O1, plus a measured statement whether it equals its option text; the UBIGINT pair is the same text |
| E5 | #190 | Three rows with `INT[]`: `NULL`, `[]`, `[1, NULL, 9007199254740993]`; `STRUCT(a INTEGER, b VARCHAR, c DECIMAL(10,2))`; `MAP(VARCHAR, INT)` and `MAP(BIGINT, INT)`; `MAP(VARCHAR, INT){'1': 1}` beside `MAP(BIGINT, INT){1: 1}` | still three rows; `null`, `[]`, `[1, null, "9007199254740993"]`; an object with own properties in order; pairs in order; the two maps distinguishable (an object form would collide) |
| E6 | #190 | `'\x00\xff\x41'::BLOB`, `'AB'::BLOB`, `''::BLOB`, NULL, `['\x00\xff\x41'::BLOB]`, and `base64('\x00\xff\x41'::BLOB)` | `"AP9B"`, `"QUI="`, `""`, `null`, `["AP9B"]`, and the same `"AP9B"` from the SQL path (hand-computed, RFC 4648) |
| E7 | #190 | `SELECT 1 AS a, 2 AS a` as a named query | a build error naming tile, query and the duplicate column; no silent drop |
| E8 | #191 | Spec acceptance 7 on the current engines: the oracle fixture graph plus two named queries, `--offline`, both engines, Chromium and Firefox; then a cycle, `import("x")`, a bare `d3`, a missing `../words.mjs`, a CSS `@import`, a missing `logo`, and a symlink pointing outside the config tree | builds and renders; each failure names file and specifier, leaves an existing output byte-identical and uploads nothing |
| E9 | #192 | Spec acceptance 3 with an open `to`, a default the input cannot show (`infinity`), a range with digit strings and a tab moved by an inserted section; then a source-definition edit to an unreadable source | after reload every valid filter and the same titled tab at its new position; the stale page stays and says so |
| E10 | #193 | Spec acceptance 4; then force `ENOSPC` or read-only storage before `begin` | distinct copies and a manifest naming the previously absent file; originals unchanged; the failed `begin` names step, path and reason, edits nothing, keeps the partial directory and every earlier step |

## 10. Acceptance examples (maps to spec 0009 acceptance 1–10)

1. (5, 7) E8: a custom tile with a static import and a CSS image builds offline on both engines; each unresolvable or unsupported input fails before output with a named diagnostic; nothing is uploaded.
2. (6) E2, plus a dimension set and a date range set from the custom element; built-in tiles respond; a stale rejected generation does not replace the current success.
3. (3) E9: the snapshot is reused after a title edit and a section insert; the same titled tab, an open date and a digit-string range survive the reload; a failed source change leaves the old page visibly stale.
4. (4) E10: two successive edits, an independent edit and a new file yield distinct copies and a manifest naming the previously absent file; current sources are unchanged; a full store stops checkpoints with a clear error and evicts nothing.
5. (5, 6) E1–E7: native LIST, STRUCT, MAP and BLOB values keep row count, precision and type identity on both adapters; explicit SQL unpacking gives the same text.
6. (9, 10) A loopback-only listener with no write or control path; a v2 shell is rejected before any output, with and without custom tiles.

## 11. Decisions

### 11.1 Recorded — §1

### 11.2 Team technical design proposed here (reviewed with this draft; no separate question)

Declaration keys and naming rules; the accepted and rejected import forms and the fail-closed lexer; the validator recording column names and types and rejecting duplicate columns; result formats for DECIMAL, DATE and unzoned TIMESTAMP (DuckDB cast form); form identity from the column's DuckDB type; LIST, STRUCT and BLOB shapes and the recursive scalar rules; the `columns` type list; `api.reportError`; global CSS in v1; local bytes embedded in every mode, with `--split` placing them in `index.html`; identity inputs and publication rules; the handoff mechanism; the recovery storage mechanics of §7; the C1 boundary alignment (a fix to existing code, routed to #190 after E1 and E2).

### 11.3 Owner product choices still open

| # | Question | Recommendation |
|---|---|---|
| O1 | Text form for TIMESTAMP WITH TIME ZONE: (A) the engine's cast text in UTC, as built-in charts show and `stampTexts` writes (`…+00`); (B) the build machine's offset text, as the options carry it; (C) ISO-8601 with `T` | A, with the documented rule that a zoned result value is passed to `dim` only after E4 shows it equals its option |
| O2 | Nested types the owner did not name: UNION (a diagnostic in v1, or a shape) and MAP with non-text keys (pairs, no narrowing; or an object with a build diagnostic) | a diagnostic for UNION; pairs for MAP |
| O3 | Result and asset size caps: does any cap exist (failing, never truncating), or none until measured | none in the contract; revisit with measurements |
| O4 | After checkpoints stop: (a) continue without recovery on explicit instruction, (b) explicit confirmed removal of named steps, (c) end or relocate the session | (c) by default and (a) only on record; (b) only if wanted |
| O5 | Exposing option lists, range bounds and default dates to tiles | not in v1 |

## 12. Risks and unverified assumptions

- A hand-written lexer is the smallest dependency-free option and has the highest false-accept risk; failing closed trades convenience for no silently incomplete artifact; author bundling is the escape hatch. Feasibility is unproven (D1).
- Nested data URLs inflate size (about 4/3 per level); the import-map experiment bounds it.
- Exact DECIMAL text needs a new formatter from unscaled digits; today's paths round (`filters.mjs:164`). Unproven on both adapters.
- Form identity for UBIGINT, HUGEINT, DECIMAL, DATE and TIME dimensions depends on the converter using the option-form rules; a mismatch makes `dim` reject the whole call, which the viewer sees as a filter that did not change.
- Zoned timestamps: options carry the build machine's offset and results would be in UTC; identity between them is unmeasured.
- Trusted code in the page can read data and use the network; nothing here reduces that.
- **Unverified assumptions.** All [Read] facts were read, not executed. The Arrow value shapes per adapter (BigInt or number in Lists, Decimal objects in Structs, the Binary representation) are unknown. The build-time `to_json` behavior for BLOBs and non-text map keys is unknown. DuckDB's cast text for a negative-zero DECIMAL and for `infinity` dates is taken from shell.md's wording, not run. The oracle's prototype was not re-run on a v3 carrier or on dev127. No test, build or browser ran in this attempt.
