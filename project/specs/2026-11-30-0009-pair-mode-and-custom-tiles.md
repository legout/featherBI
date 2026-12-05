# Spec 0009: Pair Mode and custom tiles

Status: **approved, revision 3** (owner, 2026-12-05: Pair Mode reduced to the MVP preview, see *Pair Mode (preview)*; custom tiles unchanged from revision 2, approved 2026-12-03). [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) governs where this spec and it disagree.

Related: [spec 0001](2026-11-24-0001-featherbi-v1.md), [spec 0005](2026-11-26-0005-tables-locale-sections-shell.md), [spec 0007](2026-11-30-0007-multi-value-filters.md), [spec 0008](2026-11-30-0008-brush-and-zoom.md), [ADR 0001](../adr/0001-dashboard-stack.md), [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md). Specs 0007/0008 were implemented and verified on integrated commit `35b0531`; later changes must be reconciled against the actual integrated filter contract. Contract: planning-contract v1; installed provenance unknown.

## Goal

An author and an agent iteratively edit an existing dashboard while the author watches a local browser preview. Authors can also add trusted custom visualizations as source files, declared in `dashboard.yaml` and included in the built dashboard, independently of Pair Mode.

## Established owner direction

- The first Pair Mode works from accessible dashboard sources and data; editing a standalone HTML file without its sources is out of scope.
- The agent edits source files directly. An automatic page reload is acceptable. Preserve still-valid filters and the selected tab.
- Undo covers multiple logical edits during the current Pair session and works locally without Git. It provides prior versions as separate recovery copies instead of automatically overwriting source files. Persistence after the session is not required.
- Agent, source files and browser run on the same machine; no network exposure is required.
- A custom tile is an independent source file referenced by an entry in `dashboard.yaml`. It may execute JavaScript, declare multiple named SQL queries, and in v1 can read and change all dashboard filter types. Its interface gives it the **active** filter state only, not option lists, bounds or defaults; a tile queries any other value itself.
- For a custom tile's inputs, the v1 build fetches no remote module or stylesheet and passes none through, in any output mode (D4); authors bundle libraries into the tile's local entry graph. The built-in libraries' pinned CDN modules are unchanged: a default page still references them and `--offline` still fetches and inlines them at build time. Trusted tile code may still make runtime network requests. A custom tile's local bytes — its entry graph, styles and declared assets — are embedded in the HTML page in **every** output mode (default, `--split` and `--remote`; in `--split`, in `index.html`), while the data snapshots stay split or remote as today. The existing mode exclusions and the remote snapshot contract are unchanged.
- Custom Tiles v1 support ordinary JavaScript module bodies and realistic bundled output; only the imports are bounded, to a documented set of static relative forms, and an unsupported form fails the build with a diagnostic. Every custom-tile file must resolve inside the config directory tree after symlink resolution.
- The new builder requires **shell v3 for every dashboard**, including those without custom tiles; shell v2 files must be migrated and are not accepted.
- Pair Mode is not required to open or share the finished dashboard. A failed preview build leaves the last working preview visible.
- Across a preview reload, a typed state handoff preserves the valid filters, including an open date endpoint, and the selected tab.
- No recovery copy is ever deleted silently. When no safe checkpoint can be made, the tool stops with a clear error before editing; the author may explicitly confirm continuing without a new checkpoint, and that gap is made visible and recorded.
- The real size and cost of results and assets are measured before any limit is proposed; no number is approved and none is enforced.

## Pair Mode (preview)

*Revision 3 (owner, 2026-12-05, MVP under [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md)) replaces the revision 2 text on snapshot identity and reuse, serial publication and the stale notice. The issue that builds this is [#192](https://github.com/legout/featherBI/issues/192).*

At the author's request, the agent starts `featherbi serve <config>`. It watches the config, the sources' local files, the custom tile inputs and the theme file, and after a change (collected for a short debounce) runs one ordinary build into `dist/`, as `featherbi build` does. It serves that page on `127.0.0.1` only and prints the address; it opens no browser. The author may open it in any browser, a built-in one included.

The served page reloads itself after a successful build. Filters and the open tab survive the reload because the page keeps them in the URL; an open date endpoint does not. A failed build writes nothing: the last good page stays, the error is in the terminal, and the page is not marked as stale. `featherbi build --notify <config>` builds once and tells a running `serve` for that config to reload without building again, so an agent can write several files and then reload on purpose. After each build `serve` prints how long it took and marks a build above two seconds.

Every reload is a full build. There is no reuse of the data snapshot between builds for the MVP: a build is about half a second on a small dashboard, and the timing line shows when that changes. The preview is a development tool and not part of an exported dashboard; stopping it leaves `dist/` and the sources as they are.

### Local undo

Deferred by the owner (2026-12-05, [#193](https://github.com/legout/featherBI/issues/193)): recovery copies of earlier edits are not built for the MVP; Git covers recovery until then. The revision 2 text on steps, private storage, consented gaps and separate application is in the [archived revision](https://github.com/legout/featherBI/blob/4648793c38445513bc299d1a4a1f9991ffc154dc/project/specs/2026-11-30-0009-pair-mode-and-custom-tiles.md) should the work be taken up again.

## Custom tiles

A tile entry identifies a separate local JavaScript entry file relative to the config and contains one or more named SQL queries and ordinary metadata. The entry may create HTML and use CSS, images and libraries; their resources are considered by the build (*Dependencies*). A build validates the entry and reads the declared code and assets; generated output contains what it needs without a source-file server. The feature is available to ordinary `build`, not only preview.

The built-in tile types and presets remain the recommended default. Custom code is an explicit escape hatch for needs those types cannot represent; it must not require editing featherBI's renderer or the generated HTML. The agent may write the custom code and include third-party libraries as needed for the author's requested dashboard change, and reports any new external dependencies and their provenance. This does not alter the project rule requiring owner approval for new featherBI runtime dependencies. It runs as trusted code in the recipient's browser, with the privileges of that page. The supported integration interface is not a security sandbox: browser APIs may permit access to dashboard data or the network. The skill and documentation must warn authors and recipients to trust the custom code and its dependencies.

Each named custom-tile query is subject to the existing snapshot and filter-placeholder rules, like a standard tile; a failure names the tile and the query. `exclude` applies to every named query of the tile with the same semantics as built-in tiles; being custom excludes nothing by itself. A faulty custom tile must produce a tile-attributed visible error rather than be described as a successful render; the shell owns error placement, and the default shell may display the attributed error at the top of the page, as in the existing contract. Other tiles should continue working where possible. How far a misbehaving script can affect the rest of the page is limited by the trusted-code model.

### Declaration

*Revision 2 (owner, 2026-12-03, #189): replaces “exact syntax is not yet specified”.*

One tile in `dashboard.yaml`; paths are relative to the config directory:

```yaml
- type: custom
  title: Sales by region
  entry: ./tiles/map.mjs            # required, ES module
  styles: [./tiles/map.css]         # optional, ordered
  assets: {logo: ./img/logo.svg}    # optional, name -> file
  queries:                          # required, one or more
    byRegion: "SELECT region, SUM(revenue) AS total FROM sales WHERE {{filters:sales}} GROUP BY 1"
  exclude: [region]                 # same tile-level semantics as built-in tiles
```

- `queries` names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$` and are unique per tile. The validator records each query's DuckDB column names and types and rejects duplicate column names, because a plain object keyed by column name would silently drop one. Asset names match `^[a-z][a-z0-9_-]{0,63}$`, are unique per tile and each maps to a local file.
- **Path containment**: every path (`entry`, each style, each asset, every discovered import and CSS reference) must exist, be a regular file **after resolving symlinks** and resolve inside the config directory tree; otherwise a build error names the declaration, the resolved path and the escape. The config's directory is resolved lexically, as the builder does for sources.
- **No remote module or stylesheet of a custom tile** is fetched or passed through in v1, in any mode; the built-in libraries' pinned CDN modules — referenced by a default page, fetched and inlined by `--offline` — are not tile inputs and are unchanged. `http(s):`, `//host/…`, bare package names and absolute paths are rejected with a diagnostic naming importer, specifier and reason, with the guidance to bundle the library beforehand or declare it as a local asset.
- **Asset types**: images only (`png jpg jpeg gif webp avif svg`), by extension; anything else is a build error naming the asset. Fonts, audio, video, `.wasm` and workers are not supported in v1. No size limits exist until measured (*Remaining gates*).

### Interface

*Revision 2 (owner, 2026-12-03, #189): replaces the revision 1 candidate interface. The result shape `{columns, rows}` is a change from the candidate's direct rows.*

```js
export const manifest = {customTile: 1};
export function mount(host, api) {                                // sync; returns the callbacks it has
  const list = host.appendChild(document.createElement("ul"));
  return {
    update({results}) {                                         // one generation of every named query
      list.replaceChildren(...results.byRegion.rows.map(r => {  // rows: plain objects keyed by column name
        const item = document.createElement("li"), button = document.createElement("button");
        button.textContent = `${r.region}: ${r.total}`;      // a native button keeps keyboard and focus
        button.onclick = () => api.dim("region", [r.region]); // a gesture calling a validated action
        item.append(button);
        return item;
      }));                                                     // an empty result has rows: [] and keeps columns
    },
  };
}
// Not used here: resize({width,height}) ; themeChanged({dark}) ; destroy() ; filters, theme, signal in update
```

- A config declares `type: custom`, a relative `entry`, `queries` and optionally `styles`, `assets` and `exclude`. The entry is an ES module. The build never executes author JavaScript, so the manifest and `mount` are checked in the browser: a missing or unsupported manifest, or a non-function `mount`, is a tile-attributed error before `mount`. `update` is required; `resize`, `themeChanged` and `destroy` are optional. No automatic retry.
- The renderer owns the host and calls `update({results, filters, theme, signal})` after the named queries complete for a filter state. Each result is `{columns, rows}`: `rows` is an array of plain objects keyed by column name in SQL order, and `columns` is `[{name, type}]` with the DuckDB type names the validator recorded, present when `rows` is empty. A column named `constructor` is read by bracket access or `Object.hasOwn`, the shell contract's rule for shell fields. Delivered values are plain JavaScript values and carry no SQL type, so `columns` is what tells a base64 BLOB from the same text, or a date from a string.
- `filters` is a detached snapshot `{dims, from, to, ranges}`, as the shell receives it: dimension selections as arrays of original option values, range endpoints as a number, an exact integer digit string or `null`. It is the only filter data a tile receives (owner decision 2026-12-03); a tile that needs option-like values queries them itself — a query without a filter placeholder runs unfiltered — and such a query runs with every generation, which counts toward the cost measured before any limit.
- `api = {id, asset(name), dim, toggle, date, range, reportError}`: the existing core actions with unchanged validation and semantics (shell contract; specs 0007/0008). `dim` replaces, `[]` is All and an invalid member rejects the whole call; `range` is inclusive, takes finite numbers, exact digit strings or `null`, ignores min > max and clears on both `null`; `date` takes a calendar day or `null`. No renderer-private objects. `api.asset(name)` returns a URL string; an undeclared name raises a tile-attributed error and fetches nothing. After `destroy`, action calls are ignored. `api.reportError(err)` lets a later handler attribute an asynchronous error to the tile.
- Implementations must not rely on renderer internals. The module version is independent of the shell version.

### Lifecycle

The owner approved the update sequencing and cancellation direction on 2026-12-01; revision 2 completes the callback details.

1. The renderer calls `mount` once per tile instance and retains the returned callbacks. A mount failure is a named tile error; no updates are delivered to that failed instance.
2. Each filter change creates a new generation of the named queries. Results for one generation are delivered together only when all its queries succeed and the generation is still current. A failed query shows a tile error instead of mixing old and new results; a later successful generation clears the error. A closed tab follows the existing rule that its tiles do not query. The renderer does not await an older `update` before starting the next generation.
3. Each delivered update carries an `AbortSignal`. Starting a newer generation or destroying the tile aborts the previous signal. An element that performs its own asynchronous work must check the signal before painting. Since the JavaScript is trusted and not sandboxed, the core cannot prevent an element that ignores cancellation from modifying its host later.
4. `resize({width, height})` reports the host's content box in CSS pixels: the first nonzero size and each changed visible size, duplicates coalesced, redelivered when the host becomes visible, the observer disconnected on removal. `themeChanged({dark})` reports a scheme change; the initial `update` carries `theme: {dark}`. Neither authorizes new queries.
5. The renderer aborts pending work and calls `destroy` at most once when the tile is removed, when its tab is hidden or the page is torn down (`pagehide`); no new queries start then. A synchronous exception or rejected promise returned by a lifecycle callback is reported as a tile-attributed error only if its generation is still current and the tile is live; a stale rejection neither sets nor clears an error. Arbitrary later asynchronous errors remain the custom code's responsibility.

### Results

*Revision 2 (owner, 2026-12-03, #189): replaces “other result types and metadata still require a complete contract”.*

Integers outside JavaScript's safe range and DECIMAL values are exact strings; date and time values are strings. The forms:

| SQL value | Delivered |
|---|---|
| NULL | `null` |
| BOOLEAN | `true` / `false` |
| BIGINT and every narrower integer type within ±(2^53 − 1) | Number |
| INTEGER outside, **including exactly ±2^53** | exact digit string: `9007199254740993` → `"9007199254740993"` |
| UBIGINT and HUGEINT at any size | digit string, `7::UBIGINT` → `"7"`: the options of these types are cast to text at build time, so a Number result would make `dim` reject |
| DECIMAL(w,s) | exact string with all `s` decimals: `"100.00"`, `"-2.50"` |
| DATE | `"YYYY-MM-DD"`; `infinity` and `-infinity` as DuckDB's own text, as the page's default dates already carry them |
| TIMESTAMP without zone | the engine's cast text, fraction to the column's precision with trailing zeros dropped: `"2025-01-05 14:30:00.123456"`, `.100000` → `.1` |
| TIMESTAMP WITH TIME ZONE | a string in the offset of the **viewer's machine** at that instant, never forced UTC and never the build machine's zone: `2025-01-05 13:00:00.1+01` |
| DOUBLE / REAL | Number as the engine gives it, NaN and ±Infinity included (`range` rejects non-finite endpoints) |
| text | string |
| LIST / ARRAY | Array, one element per position in SQL order, each element by these same rules; `NULL::INT[]` → `null`, `[]::INT[]` → `[]`, `[NULL]::INT[]` → `[null]` are three distinct values |
| STRUCT | plain object with the field names as own properties in declaration order, each field by these same rules |
| MAP(K, V) | array of `[key, value]` pairs in SQL order, keys and values by these same rules; a key may be of any type and nothing is stringified (a DECIMAL or out-of-range integer key is an exact string by the rule above) |
| BLOB | base64 text of the bytes, RFC 4648 with padding, nested included: `'\x00\xff\x41'::BLOB` → `"AP9B"`, empty → `""`, NULL → `null` |
| UNION | rejected in v1 with a clear diagnostic naming tile, query and column, before any output; nothing delivered. This is the UNION **data type**, at any nesting depth, not the SQL `UNION` set operation |

- **No silent flattening.** One delivered row per result row; conversion is per cell and the build never rewrites the author's SQL. Both explicit SQL unpacking (`base64(b)`, `to_json(l)`, `l[1]`, `struct_extract(s, 'a')`, `strftime(ts, …)`, whose results follow the scalar rules) and native nested values are supported. `unnest` in author SQL changes the row count by the author's own choice, and the documentation says so. A UNION-typed source column is reachable only through explicit unpacking in v1.
- **Form identity.** A value a tile passes back to `dim` must be identical (`Object.is`) to its embedded option. Options come from the build-time cast, so DECIMAL, DATE, TIME, every TIMESTAMP type and UBIGINT/HUGEINT options are text, a plain BIGINT option is a Number up to 2^53 and digits beyond, and a BOOLEAN option is a boolean. The converter derives each scalar's form from the **column's DuckDB type** with the rules that produced the options, preferably by letting the engine cast over the wrapped tile SQL, which keeps cardinality; formatting in the browser is the alternative where a cast is impossible. The build-time boundary that keeps exactly 2^53 as a Number while the shell contract and the page treat outside ±(2^53 − 1) as text is aligned to the shell contract, so exactly 2^53 is text on both paths; that is a change to existing code, made in #190 after its first two value checks.
- **Zoned timestamps** are text in the viewer's offset (owner decisions 2026-12-03): the same output may display differently across viewers, and no build-machine timezone is embedded to dictate results. Options are cast to text in the **builder's** zone at build time; a result is rendered in the **viewer's** zone. The two texts are identical when the two offsets at that instant coincide — the same zone, or two zones sharing the offset then — and the test is the offset at the instant, never the zone name: `+00` is a legitimate offset (London in winter), and Berlin and Paris print the same text. For every other instant the option text differs, so a zoned result identifies its option by **instant**, never by printed text: `api.dim` applies the core's existing same-instant rule inside the API. The exact text form, its daylight-saving handling and the route that brings the page's engine to the viewer's zone are evidence not yet established (*Remaining gates*); a silent UTC is ruled out.

### Shell v3

A new `custom` tile changes the public shell contract: `page.groups[].tiles[].type` currently enumerates only `kpi|echarts|pivot|table|text`. A shell may use the type to build its card and host. Owner decision 2026-12-01: introduce **shell v3** and require it for every dashboard, not only those with custom tiles. The build rejects v2 with a diagnostic naming the shell and supported version before writing output or uploading anything. The default shell and the plain test shell move to v3; custom shells require migration. A v3 shell sizes and preserves a host for `custom` as for other non-KPI tiles, offers `handle.update({busy, empty, error})`, and reports tile-attributed errors using its own chrome; the author owns keyboard, labels and focus inside the host. Document v2-to-v3 migration and the breaking change in the shell reference and CHANGELOG. The complete v3 text is #190's.

## Dependencies, offline and reproducibility

*Revision 2 (owner, 2026-12-03, #189): the v1 discovery and embedding rules replace the revision 1 candidate; the mode constraints follow main after #219.*

**Static imports.** featherBI resolves the static relative ES-module imports of a declared entry — including side-effect imports and re-exports — and CSS `url(...)` references, in **every output mode**: default, `--offline`, `--split` and `--remote` pages all carry the tile's entry graph, styles and local assets inline (in `--split`, inside `index.html`), while the data snapshots stay embedded, split or remote exactly as today. Resolution and preflight run after config load and **before** snapshot, upload or output, in every mode; a failure changes no output, uploads nothing and never rewrites an existing output. Diagnostics name the tile, the declaration or importer, and the missing or unsupported input.

Accepted, at module top level, with a specifier that is a quoted literal starting `./` or `../` and ending `.js` or `.mjs`, resolved against the **importing** file's directory: `import "x"`, `import a from "x"`, `import {a as b, c} from "x"`, `import * as ns from "x"`, `export {a} from "x"`, `export * from "x"`, `export * as ns from "x"`; either quote style; comments and line breaks between tokens.

Rejected with a diagnostic naming importer, specifier and reason: bare specifiers; remote, scheme-relative, absolute, `data:` and `blob:` specifiers; `import(...)`; `import.meta` in code; import attributes (`with {…}`, an empty `with {}` included); JSON, CSS and WASM module imports; template-literal specifiers; escape sequences and line continuations inside a specifier; combined clauses (a default binding together with named or namespace bindings); source-phase and deferred imports; a static declaration that is not at module top level; JSX; and **cycles**, reported with the chain. Any file with a parse error or a missing node anywhere is rejected whole, with no edge list. A diamond (two importers of one module) is allowed and yields one module instance.

**Module bodies are not restricted; the imports are.** The two lists above are the whole import policy (owner decision 2026-12-03): a tile body may use ordinary JavaScript constructs and a prebundler's output — control flow, arrow functions and classes, regex literals, an IIFE wrapper. The recognizer finds every import and re-export wherever it stands in the file, fails closed (a rejected file yields no partial edge list), and delivers an accepted file with exactly its declared edges in source order. The claim is "the documented subset over ordinary bodies", never "any JavaScript is validated".

**The recognizer is `tree-sitter==0.27.0` together with `tree-sitter-javascript==0.25.0`** (owner decision 2026-12-03, [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md) amendment): the only new runtime dependencies this spec authorizes, for bounded static import discovery only, with no Node build prerequisite. Pin and upgrade them as a pair. The parser is **not** a browser-ESM validity certification: a syntactically invalid module with a clean tree may pass the build and then fail only in the browser, as a tile-attributed error in the page; the build neither must accept nor must reject such a module. A specifier is the raw bytes of the declaration's source at UTF-8 byte offsets; a parse failure's diagnostic adds the byte range of the error or missing node, a policy rejection the specifier's raw text. The pair has been executed on ARM64 only; x86_64, the shipped traversal and its ranges, transitive resolution, containment after symlink resolution and packaging are evidence not yet established (*Remaining gates*).

**CSS.** `styles` are applied in declared order after the app CSS. Quoted and unquoted `url(…)` with a relative local image path is embedded as a data URL; `url(data:…)` and `url(#…)` pass through; `@import`, remote URLs, fonts and `image-set` members that cannot be resolved are build errors. CSS is global to the page in v1 and the documentation tells authors to prefix selectors.

**Declared assets.** An author declares additional resources by stable name or supplies an already bundled entry for graphs the builder does not resolve. `api.asset(name)` returns the URL of a declared asset — the embedded data URL. A missing declared asset is a build error naming the asset and the importer; an unknown lookup is a tile error.

**Carrier.** How the graph is carried in the page — nested data URLs (observed, about 4/3 size inflation per level) or an import map (untested) — is a technical choice for #191; one bounded experiment decides it. Not a product question.

Custom code can construct runtime URLs dynamically. A static build cannot generally prove that arbitrary JavaScript has no undeclared network dependency, and the parser cannot enforce filesystem containment, validate asset URLs or stop runtime requests. The author or agent must explicitly provide required resources that automatic discovery cannot resolve. If a blocked-network offline test exposes a missing resource, the agent reports it and attempts to embed it; the element is not reported as offline verified until the test succeeds. An offline browser journey verifies the exercised behavior, not every possible execution path. The build must not claim it has proved arbitrary code network-free.

Build reproducibility is about fixed config, data, tool versions and all resolved input bytes. Embedded executable code may itself use time, randomness or the network at runtime; identical output bytes are not a guarantee of identical runtime behavior. `--offline` works with either browser engine (`engine: duckdb-wasm`, the default, and `engine: haybarn`); `--offline` with `--split`, and `--remote` with either, remain rejected, with or without custom tiles.

## Acceptance examples

1. **Preview.** With `featherbi serve` running and the page open, the agent adds sales per region and month; the page reloads and shows the new chart with the filter and tab still selected. An invalid YAML leaves the last good page and names the error in the terminal. `build --notify` after several edits reloads once. Stopping `serve` leaves `dist/` intact.
5. **Independent custom tile.** Declare a custom source file and two named SQL queries in YAML and build without Pair Mode. It renders both result sets alongside a built-in tile, their values in the forms of *Results*. Changing its code and rebuilding changes the custom rendering.
6. **Two-way cross-filter.** A custom element sets a dimension set, a date range and a numeric range; built-in tiles respond. Given counters `9007199254740992` and `9007199254740993`, selecting the upper query result as a minimum with an open maximum retains its exact digits and selects only the upper row. A filter changed elsewhere is reflected in the custom element. Invalid actions do not corrupt state; a stale rejected update cannot replace the current generation's successful result with an error.
7. **Failure isolation and trust.** An invalid custom tile yields a named error. Documentation states that custom code is trusted browser code, not sandboxed, and distinguishes verified offline journeys from proof about all code paths.
8. **Shell v3.** Default and plain v3 shells build a dashboard with and without a custom tile. A v2 shell is rejected for either dashboard, with a named diagnostic and no new or overwritten output.

Each example's independent oracle, its surface (installed CLI, `file://`, a served `--split` folder, loopback preview or filesystem) and the engines and browsers it runs on belong to [plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md). Owner decision 2026-12-01 stands: the [spec 0010](2026-12-01-0010-standalone-python-builder.md) Python builder is the only builder — its cutover came first, this feature is implemented on it, and no Node prerequisite or second builder is introduced; the cutover's release gates are not waived by this ordering. Resolver feasibility in Python is decided for import discovery by the two parser pins and stays open as qualification (*Remaining gates*).

Each example's surfaces (installed CLI, `file://`, a served `--split` folder, the loopback preview or the filesystem) belong to [plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md). Owner decision 2026-12-01 stands: the [spec 0010](2026-12-01-0010-standalone-python-builder.md) Python builder is the only builder.

## Non-goals

- Editing a standalone HTML file whose sources are unavailable.
- Reusing the data snapshot between preview builds, a stale notice on the page, or recovery copies (deferred, see *Pair Mode (preview)* and *Local undo*).
- Hosting Pair Mode or remotely controlling it over a network.
- Automatic conversion of arbitrary existing HTML/JavaScript into a custom tile.
- Treating arbitrary custom code as safe to run merely because the build succeeded.
- A runtime guarantee that undeclared dynamic network calls can be statically detected.
- Changing source data, credentials, existing shell ownership, or the existing remote snapshot contract by implication.

## Remaining gates

These are evidence not yet established, not open product questions. Each blocks what it names and nothing else. Gaps accepted for the MVP are listed in [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md).

| Gate | Blocks | Owner of the next step |
|---|---|---|
| **Size and cost measurement**: real tile graphs and page weight in every output mode, large and nested results | any row, size or time limit; a limit, if decided, fails and never silently truncates | the timing line of `featherbi serve` is the first measurement; the foreman routes more before any limit is proposed |
| **Parser qualification on x86_64** with the installed builder (done on an earlier head, not repeated after the final changes) | treating the import subset as final on that platform | a hosted run when #191's files change again |
| Implementation, integration, release, any dependency other than the two parser pins | execution | separate owner gates |

## Capture checkpoint

Vocabulary: the terms are captured in `CONTEXT.md` (**Pair Mode**, **custom tile**, **local undo**, **Tile**, **Shell**); the contract's *step* and *checkpoint* are defined under *Local undo* and can be captured with #190's planned glossary work. Decision: [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md) is amended for the import recognizer and every-mode embedding. Behavior: this revision is the approved contract for #190–#194; no implementation approval follows. Uncertainty: the remaining gates above block only what they name.
