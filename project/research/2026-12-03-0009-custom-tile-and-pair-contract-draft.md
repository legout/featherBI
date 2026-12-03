# Proposed contract draft: custom tiles, offline assets, Pair preview and recovery (P0 / #189)

Status: **PROPOSED DRAFT for owner review. Not approved, not a spec revision.** It authorizes no implementation, dependency, release or change to [spec 0009](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md), [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md) or [plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md). Parent reconciles into those artifacts only after owner decisions. Issue [#189](https://github.com/legout/featherBI/issues/189); evidence: [oracle report](https://github.com/legout/featherBI/issues/189#issuecomment-7356624883), [evidence draft](2026-11-30-0009-pair-packaging-gate.md), [earlier probes](2026-12-01-pair-undo-and-assets-probes.md). Planning-contract v1; installed provenance unknown. Nothing here was run or prototyped by the writer; every "observed" claim is quoted from the oracle report.

**Labels used below.** **[Observed]** oracle result. **[Established]** approved in spec/ADR/owner comment (cited). **[Recommend]** my proposal; owner may change it. **[Open]** a real question I cannot answer from evidence. **[Decision Dn]** needs an explicit owner answer before the dependent issue starts (list at the end).

## 1. What is known

- **[Observed]** The installed 0.1.0 wheel (sha256 `957a7ef4…f113`), unmodified, built one offline HTML from a Python-side packager's generated v2 shell carrier. The fixture graph was: `import './lib/labels.mjs'` (named import) → re-export from `../words.mjs`, plus a side-effect import, one CSS `url("../img/red.svg")`, and one explicit `logo` asset. Under network-blocked Chromium 159 over `file://` the module button, the CSS image and `api.asset('logo')` worked, and the filter action moved KPI 20 → 7 (`#region=EU`). Two negative cases failed before output, **in the prototype**, not in the CLI.
- **[Observed]** The stock CLI has no custom-tile discovery, `type: custom` renderer branch, named-query validation, asset resolver, preview or history. `assets.py` is a pinned-vendor resolver, not a local resolver. Remote mode uploads **before** `render`. `sources.snapshot` takes the lexical absolute config directory and uses process-wide `chdir`. `sources.jsonable` accepts an int of magnitude exactly 2^53 as a Number, while shell v2 documents the string form for integers outside ±(2^53 − 1).
- **[Observed]** Not tested: general parsing, cycles, dynamic import, WASM, workers, fonts, bare packages, Firefox for this candidate, exact BIGINT option identity, any preview/undo behavior.
- **[Established]** Shell v3 for every dashboard, v2 rejected before output/upload; custom code is trusted and unsandboxed; offline embeds what is required and fails on a known unresolvable dependency; generated output needs no source-file server (so local bytes are embedded in **every** mode); update-sequencing/cancellation direction (complete-current-generation only, abort on supersession, stale rejections never set/clear errors, destroy once); loopback only; failed build keeps last good preview, labelled stale; Undo creates separate recovery copies and never overwrites sources; Python builder only, no Node prerequisite; no new runtime dependency without owner approval. All per spec 0009.

## 2. Declaration grammar (feeds #190/#191)

**[Recommend]** One tile in `dashboard.yaml`; all paths relative to the config directory:

```yaml
- type: custom
  title: Sales by region
  entry: ./tiles/map.mjs            # required, ES module
  styles: [./tiles/map.css]         # optional, ordered
  assets: {logo: ./img/logo.svg}    # optional, name -> file
  queries:                          # required, >= 1
    byRegion: "SELECT region, sum(amount) AS total FROM sales WHERE {filters} GROUP BY 1"
  exclude: [region]                 # same tile-level semantics as built-in tiles
```

Key names are proposals; `entry`, `styles`, `assets`, `queries` do not exist in the schema today. Rules:

- `queries` names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, are unique per tile, and each query uses the existing placeholder rules and locked read-only snapshot validation, with failures naming tile + query. `exclude` applies to all queries of the tile; being custom does not auto-exclude anything.
- Asset names match `^[a-z][a-z0-9_-]{0,63}$`, are unique per tile, and each maps to a local file. Remote asset descriptors, digests and downloads are **out of v1** (see D4).
- Every path must exist, be a regular file after resolving symlinks, and resolve **inside the config directory tree**; an escape through `..` or a symlink is a build error. [Decision D3]
- Per-file size 8 MiB and 32 MiB total embedded per dashboard; an overrun is a named build error. The numbers are placeholders chosen for this draft, not measured. [Decision D3]
- Asset MIME comes from a small extension allowlist: `png jpg jpeg gif webp avif svg`. Anything else is a build error naming the asset. Fonts, audio, video, `.wasm` and workers are unsupported in v1.

### Static import subset (recognized by a bounded hand-written lexer, no new dependency)

Supported, at module top level only, specifier a quoted string literal starting `./` or `../`, ending `.js` or `.mjs`, resolved against the **importing** file's directory:

`import "x"`, `import a from "x"`, `import {a as b, c} from "x"`, `import * as ns from "x"`, `export {a} from "x"`, `export * from "x"`, `export * as ns from "x"`. Multi-line forms, comments between tokens and either quote style are accepted.

Rejected with a diagnostic naming **importer, specifier and the reason** (plus "bundle this beforehand or declare it as an asset"): bare specifiers (`d3`), `http(s):`/`data:`/`blob:`/absolute `/` specifiers, `import(...)` and `import.meta` anywhere, import attributes (`with {…}`), JSON/CSS/WASM imports, template-literal specifiers, escape sequences in a specifier, and **cycles** (reported with the chain). A diamond (two importers of one module) is allowed and bottom-up rewriting must give one module a single identical URL so there is one instance.

Why reject cycles: a data-URL graph cannot express them; this is a limit of the prototype technique, not of ES. **[Open]** an import-map-based embedding may remove the cycle and nesting-size limits; it is untested, so #191 should decide between nested data URLs (observed) and import-map entries only after one bounded experiment.

CSS (`styles`, each file explicit, injected in declared order after shell/app CSS): `url("…")`, `url('…')` and unquoted `url(…)` with a relative local path to an allowlisted image are embedded as data URLs; `url(data:…)` and `url(#frag)` pass through; `@import`, remote URLs (offline), fonts and `image-set` with unresolvable members are build errors. CSS is **global to the page**; the doc must tell authors to prefix selectors. [Open] whether scoping is wanted.

**Accepted risk [Decision D1]:** a lexer must tell strings, comments, template literals and regular expressions apart; the regex/division ambiguity is the classic hard case. **[Recommend]** the lexer fails closed (rejects a file) when it cannot classify a token, never skips a possible import, and the claim is limited to "documented subset", not "any JS". The oracle did not demonstrate that this is feasible within the wheel's constraints; #191 must first prove it with a small fixture table (comments, strings, templates, regex, multi-line, minified bundles) before the owner treats the subset as final. If a robust implementation needs a dependency, return to the owner.

### Ordering and failure

**[Recommend, follows from observed ordering]** Asset resolution and preflight run **after config load and before snapshot, and in remote mode before any upload**, then before writing/replacing the output. Any failure produces no output file change and no upload. Diagnostics name tile, importer/declaration and missing/unsupported input. A failure never rewrites an existing output.

## 3. Module and lifecycle (#190)

**[Recommend]**

```js
export const manifest = {customTile: 1};
export function mount(host, api) { /* sync */ return {update, resize, themeChanged, destroy}; }
// update({results, filters, theme, signal}) ; resize({width,height}) ; themeChanged({dark}) ; destroy()
```

- The build **never executes** author JS, so the manifest and `mount` are checked in the browser: a missing/unsupported manifest or non-function `mount` is a tile-attributed error before `mount`. `update` is required; `resize`, `themeChanged`, `destroy` are optional. Retries: none automatic; a failed mount leaves the tile in error until page reload.
- `api` = `{id, asset(name), dim, toggle, date, range}`; `id` is the tile identity used in errors. Actions are the existing shell-validated core actions with unchanged semantics (spec 0007/0008 as in `skill/featherbi/references/shell.md`: `dim` replaces and `[]`=All, invalid member rejects the whole call, `range` inclusive with exact digit strings, `min>max` ignored, both null clears). No renderer-private mutators. After `destroy`, further action calls are ignored without error.
- `api.asset(name)` returns a synchronous URL string (a data URL). An undeclared name raises a tile-attributed error and performs no fetch.
- `filters` is a detached snapshot `{dims, from, to, ranges}` using the shell-v2 representation. Whether option lists/bounds/defaults are exposed is **[Open]** (D6); v1 can omit them, but then a tile cannot know valid `dim` values except from its own query results.
- **Generations.** One filter state → one generation of all named queries, delivered in a single `update` only if all succeeded and the generation is current. Closed tabs do not query. Starting a newer generation or `destroy` aborts the previous `signal`.
- **Concurrency [Recommend]:** the renderer calls `update` and does **not** await its returned promise before starting or delivering the next generation; each delivery has its own AbortController. Errors from a synchronous throw or rejection are shown only if that generation is still current and the tile live; a stale rejection neither sets nor clears an error. A later generation whose update completes without error clears the tile error. Later asynchronous errors (timers, event handlers) are the author's responsibility; they are not caught unless the author passes them to a documented reporting call. [Open] whether to add `api.reportError(err)` (one line of surface); omitted from the sketch above.
- **Size/theme.** `resize({width,height})`: content box of the shell-provided stable host, CSS pixels, first nonzero size and each changed visible size, duplicates coalesced, redelivered when the host becomes visible, observer disconnected on removal. `themeChanged({dark})` on scheme change. Neither reruns SQL. The initial `update` also carries current `theme: {dark}` (spec's candidate payload). Hidden tabs and `pagehide`: abort, no new queries; `destroy` called at most once.
- **Shell v3.** Shell provides a sized non-KPI host and `handle.update({busy,empty,error})`, places the accessible tile-named error. The tile author owns keyboard operation, labels and focus inside the host; the shell owns the card heading and the error region. The custom module version is independent of the shell version. The default and plain shells migrate to v3; v2 rejected before output/upload with a diagnostic naming both versions. Full v3 text remains for #190 to write. [Established direction; details Recommend.]
- The interface is **not** a sandbox. Documentation must say so. [Established]

### Results (D2)

**[Recommend]** `results[name]` is an array of plain objects keyed by column name, key order = column order. Duplicate column names in a query are a build error (the snapshot validator already runs the query and sees the column list). Conversions, listed so the owner can accept or change them:

| SQL value | Delivered |
|---|---|
| NULL | `null` |
| BOOLEAN | `true`/`false` |
| INTEGER types within ±(2^53 − 1) | Number |
| integers beyond that, including exactly ±2^53 | exact decimal digit string |
| DOUBLE/REAL | Number; NaN/±Infinity rejected as a tile error |
| DECIMAL | decimal string (exact) |
| DATE | `YYYY-MM-DD` string |
| TIMESTAMP | ISO-8601 string |
| text | string |
| LIST/STRUCT/MAP/BLOB/other | not supported in v1: a build error naming the column |

Empty result → `[]`. A row cap (100,000 rows per query is the placeholder) produces a tile error, not silent truncation.

**Conflict C1 (needs owner/#190 test).** The spec's candidate says integers outside the safe range become exact strings, matching shell v2's range value. Today `sources.jsonable` returns exactly ±2^53 as a Number, and `AS_TEXT` turns some integer types into strings even when small. If that same path feeds `results`, `9007199254740992` is not a string, and a tile using it as a range endpoint would still be accepted, but its identity relative to `…993` is not established. Exact rounding must be prevented **before** exposing values: convert on the exact-query path (`startEngine.query(..., true)` preserves BigInt; plain `run()` does not for non-brushed tiles) and never recover from a rounded Number. Whether dimension **options** for BIGINT columns use string or number identity on both engine adapters is **not tested**; #190's first test must use `9007199254740992` and `9007199254740993` for range and dimension actions on both adapters before the table above is frozen.

## 4. Asset embedding by mode (#191)

- **Local bytes embed in every output mode.** [Established: output works without a source server.]
- Existing `--offline` semantics, including Haybarn-only offline and its exclusion with split/remote, are **unchanged** unless the owner says otherwise. [Conflict C2: spec says `--offline` embeds and custom tiles are "available to ordinary build"; it is unclear whether a custom tile with local assets may be combined with `--split`/remote. **Recommend** supporting local embedding in all existing modes, treating "offline" as the only mode that additionally rejects non-local references; confirm.]
- Online mode: non-local module/CSS references are rejected by the grammar above in v1 (so `https:` modules are not passed through silently). **Spec leniency vs recommendation [D4]:** the spec says online custom tiles may use external resources and offline "may fetch" at build time. The smallest viable v1 neither fetches nor digests; remote libraries are bundled by the author or declared as local files. If the owner wants build-time fetching, the descriptor (`url`, `version`, `sha384`), HTTPS-only, redirect and cache policy are a separate design.
- Runtime `fetch`/URL construction cannot be ruled out statically. Documentation must say a blocked-network journey verifies only exercised paths. [Established]

## 5. Preview publication and snapshot identity (#192)

**[Recommend]** Preview is a CLI-owned local process; the browser can only **read**. Exact command names are #192's to propose.

- **Identity** is an in-memory SHA-256 of canonical JSON: the lexical absolute config directory + the ordered, fully resolved `sources` declarations (names, `read`/`attach`/`table`/`sql`) + the fixed DuckDB binding/session version + any builder option #192 proves affects source reads. It excludes HTML bytes, tile/presentation/SQL/asset edits, output mode, browser engine and credentials. It is never logged, written or served. Credentials/environment/extensions/symlink retargets: if the builder cannot show they are unchanged, treat identity as **uncertain** and require a fresh snapshot. Remote data change is not detected; only explicit refresh rereads it.
- **Reuse:** presentation, tile SQL, config and asset edits reuse the bytes **and are revalidated against them**. Changed or uncertain identity needs a successful fresh snapshot. First snapshot failure: preview exits with the error and publishes nothing. After a failed refresh: last complete page stays, labelled stale, and retry is the next explicit refresh or an edit that triggers a rebuild.
- **Serialization:** one build at a time (also avoids overlapping `chdir`); each request takes a monotonically increasing generation; publish via atomic replace of the complete HTML plus identity only if that generation is the latest. Superseded builds are discarded. Failed builds never publish partial output.
- **Triggers:** watch the config, each declared entry/style/asset, every discovered import/CSS reference and the **parent directory of a missing one**, theme logo and external shell. Trailing debounce 250 ms (placeholder). Refresh is a CLI-side command, not an HTTP endpoint.
- **Serving:** bind `127.0.0.1` (and `::1` optionally), serve only the current HTML and a read-only status document (generation, stale flag + reason, section titles). No project tree, history, refresh, write, or agent authority. The preview wrapper (stale notice with `role="status"`, reload poll, state script) is injected **at serving time**, never in `build` output. Accessible visible notice is the shell/wrapper's job; wording is #192's.
- **Conflict C3: restoring state.** Spec says reapply valid dimension, date **and range** filters and the selected tab. The existing hash can restore dates only as an ordered pair of valid ISO days, matches dimension options by text, and cannot represent an open-ended date or non-input default. [Observed in oracle source reading; not retested.] Options: **A** hash-only, accepting that open-ended/default-only cases are lost; **B (Recommend)** a small typed handoff (`{tabTitle, dims, from, to, ranges}` held by the preview wrapper in `sessionStorage` before reload and applied through the existing validated actions after load). B requires a small, owner-approved hook for the wrapper to read current state and apply it; A contradicts the accepted behavior for those cases. **[Decision D5]**. In both options: tab title → new 1-based position (first tab when removed/renamed), removed values dropped, no zoom/scroll promise.

## 6. Recovery copies (#193)

**[Recommend]**

- A **step** = one author instruction. The agent declares every path it will touch (including files that will be created or deleted) in a `begin` call; the tool records exact existence and bytes (and mode) **before** any edit and refuses on any failure, so the agent edits nothing. An `end` call records post-bytes and reports any watched changed path outside the declared set as uncovered. Whether this is CLI commands or skill procedure only is **[Open, D6]**; the watcher alone cannot reconstruct preimages.
- Location: a new `mkdtemp` directory (mode 0700) under the system temp dir, outside the project and outside every served/watched root, with a session lock file and manifest.
- Limits (placeholders): 50 steps, 64 MiB total. At the limit `begin` fails with a message; nothing is evicted silently. Symlinks are recorded as links, not followed; non-regular files refused; modes recorded.
- **Recover step N:** creates a fresh unique subdirectory with exclusive creates, copies each prior file, and writes a manifest `{original path, existed, copy path}`. Never writes to an original; absent-before paths are listed. Multiple steps and later independent edits stay distinct. Reports partial failure. It does not trigger a rebuild; only an authorized later source edit does.
- Application is a separate instruction: show the diff versus **current** bytes at inspection, require confirmation, and describe that comparison as a point in time only.
- After a crash the next start lists remnants and tells the author; recovery copies are never deleted or restored silently. Raw dataset files are not captured unless the declared path is itself a source file; the doc must say recovery of large data files is not promised. Subagent/credential content never goes into history intentionally. [Related evidence: pair-undo probe.]

## 7. Acceptance examples for the draft (maps to spec 0009 acceptance 1–10)

1. (Spec 5, 7) The oracle fixture graph plus two named queries builds offline with the stock CLI path; one module with a cycle, one with `import("x")`, one with a bare `d3`, one with missing `../words.mjs`, a CSS `@import`, and a missing `logo` each fail naming file/specifier, leave an existing output byte-identical, and never upload (remote).
2. (Spec 6) Rows `9007199254740992`, `9007199254740993`: range `min = "9007199254740993"`, open max selects only the upper row on both engine adapters; a stale rejected generation does not replace the current success.
3. (Spec 3) Reuse the snapshot after a tile-title edit and a section insert; same-title tab selected at the new hash position; a source-definition edit with unreadable source keeps the old page visibly stale.
4. (Spec 4) Two successive edits to one file, an independent edit, then a new file: each step yields distinct copies and a manifest listing the previously absent file; current sources unchanged.
5. (Spec 9, 10) Loopback-only listener with no write/control paths; v2 shell rejected before any output for dashboards with and without custom tiles.

Oracles are the sample values and the spec text, not implementation output.

## 8. Risks and tradeoffs

- A hand-written lexer is the smallest dependency-free option but has the highest false-accept risk. Failing closed trades authoring convenience for no silently incomplete offline artifact; whole-grammar claims must stay narrow. Bundling by the author (Node-side, out of featherBI) is the escape hatch.
- Nested data URLs inflate size (~4/3 per level); the 32 MiB cap and the import-map experiment bound this.
- Reusing snapshots on "uncertain-looking" identity is unsafe; the recommendation defaults to a fresh snapshot, which can be slow for remote sources.
- A typed state handoff adds a small core surface; hash-only is smaller but violates accepted wording.
- Trusted code in the page can read data and use the network; none of this contract reduces that.
- Placeholder numbers (size caps, row cap, step caps, debounce) were not measured.

## 9. Owner decisions required

| # | Decision | Recommendation |
|---|---|---|
| D1 | Accept the bounded JS/CSS subset in §2, fail-closed lexer, no dependency; require a fixture-table feasibility proof in #191 | yes |
| D2 | Result-type table in §3 including the exact-integer rule and DECIMAL/timestamp as strings, row cap | yes, after the C1 test |
| D3 | Path containment (config tree), allowlisted types, size caps | yes; numbers are placeholders |
| D4 | v1 has no remote fetching/digests; non-local references rejected in all modes; remote libraries bundled | yes (narrows the spec's "may use external resources") |
| D5 | State handoff A (hash-only) or B (typed hook) | B |
| D6 | Surface: `api.reportError`, option/bounds in `filters`, checkpoint as CLI command vs skill procedure | decide before #190/#193 |
| C1, C2 | Resolve the 2^53 representation and the mode combination questions above | tests, then owner |

Not decided here: exact CLI command names, full shell-v3 text, release/changelog, spec/ADR/plan wording. Reconcile those only after these answers; nothing here makes P1–P4 ready.
