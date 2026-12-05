# Spec 0009: Pair Mode and custom tiles

Status: **approved, revision 2** (owner, 2026-12-03: [approval](https://github.com/legout/featherBI/issues/189#issuecomment-7383542137) of contract draft revision 10, commit `ce53e69`, for reconciliation into this spec, ADR 0005 and plan 0009). Revision 1 (owner, 2026-12-02, “ja. freigabe”) is the planning basis: shell v3, recovery copies and Python-first sequencing stand unchanged. Revision 2 replaces revision 1's candidates — snapshot and build sequencing, recovery grouping and interaction, the custom-tile interface, its lifecycle, the result representation and v1 asset discovery — with the contract the owner decided on [#189](https://github.com/legout/featherBI/issues/189), and corrects the mode constraints that #219 changed on main. It approves no implementation, release or numeric limit, and no runtime dependency other than the two parser pins in *Dependencies*. The gates under *Remaining gates* are evidence not yet established, not product questions; none is waived. Evidence and the citation of every decision: [contract draft](../archive/research/2026-12-03-0009-custom-tile-and-pair-contract-draft.md), [packaging gate](../archive/research/2026-11-30-0009-pair-packaging-gate.md), [offline embedding probe](../archive/research/2026-12-01-custom-tile-offline-embedding-probe.md).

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

## Pair Mode

At the author's request, the agent locates the config and source files, starts a local preview and gives the author its browser address, then makes requested changes, builds, inspects errors and communicates the result. The preview watches relevant dashboard source inputs and rebuilds after a change. Presentation edits reuse the current data snapshot; an explicit refresh rereads sources, and a source-configuration change requires a new snapshot. If a source is unavailable or refresh fails, retain and visibly identify the last working preview; do not claim its data was refreshed. A successful, complete build is published to the preview atomically; errors are reported without publishing a broken or partial page. The last successful preview remains available until the session ends. The agent reports errors rather than claiming a change was rendered merely because a build finished.

The preview listens only on loopback and serves only the current dashboard and required preview resources, not an arbitrary filesystem. This restricts incoming preview access, not build-time access to permitted remote data sources. A web page must not gain filesystem-write or agent-control authority merely by reaching a loopback port. The preview is a development tool, not part of exported HTML. Stopping it does not delete or change the dashboard sources.

After reload, reapply the previous valid dimension, date and range filters and the selected tab. In a tabbed dashboard, track the selected section by its unique title across config edits and translate it to the new 1-based position in the existing hash. If that section is removed or renamed, use the first tab; if a filter or option is removed, retain only what the new config can represent. The state crosses the reload as a typed record, not through the hash alone, which cannot carry an open date endpoint or a default date the date input cannot show: the preview wrapper records the current validated state (tab title, dimension sets, date endpoints, range endpoints) in that browser tab's `sessionStorage` before it triggers the reload, and reapplies it after load through the page's own validated actions. The record is per browser tab: one saved state for the loopback origin would let a second preview tab's filters replace the first's. Before replaying a selection the wrapper intersects it with the **new** page's options, through the read-only hook #192 designs, and calls `dim` only with the surviving members: `[EU, US]` becomes `[EU]` once US is gone, because the core rejects a whole `dim` call that names a non-option; a selection with no surviving member is All; a dimension that no longer exists is skipped. This exposes no option list to a custom tile. Zoom and scroll restoration are not promised in this revision.

### Snapshot and build sequencing

*Revision 2 (owner, 2026-12-03, #189): the revision 1 candidate is approved as the contract; its inputs are fixed as follows.*

The session starts with a successful snapshot and associates it with the resolved source configuration and source-related build settings. Dashboard presentation, tile SQL and custom-element file edits may reuse that snapshot only while that source identity is unchanged. A source-definition or source-related setting change invalidates it and requires a fresh snapshot; source data changes alone are loaded on the author's explicit refresh. An unavailable source, a failed refresh or uncertainty about whether reuse is safe must not publish the prior snapshot as a successful fresh build. The last successful preview remains visible and the error explains that it is stale.

**Identity** is an in-memory SHA-256 over canonical JSON of: the lexical absolute config directory, the ordered resolved `sources` declarations (names and their `read`/`attach`/`table`/`sql`), the fixed DuckDB binding and session version, and any builder option that #192 proves affects source reads. It excludes the HTML bytes, tile, presentation, SQL and asset edits, the output mode, the browser engine and credentials; it is never logged, written or served. If the builder cannot show that credentials, environment, extensions or symlink targets are unchanged, identity is **uncertain** and a fresh snapshot is required. A remote data change is not detected; only an explicit refresh rereads it.

**Publication** is serialized (the source adapter uses a process-wide working directory): one build at a time, a monotonically increasing generation, and atomic replacement of the complete HTML plus identity only when that generation is the latest; superseded builds are discarded and failed builds publish nothing. A first snapshot failure exits the preview with the error and publishes nothing. After a failed refresh the last complete page stays, labelled stale; the retry is the next explicit refresh or an edit that triggers a rebuild.

**Triggers**: the config, each declared entry, style and asset, every discovered import or CSS reference and the parent directory of a missing one, the theme logo and an external shell. Debounce is measured in #192; no number is fixed here. Refresh is a CLI-side command, not an HTTP endpoint.

**Serving**: `127.0.0.1` (and `::1` optionally); only the current HTML and a read-only status document (generation, stale flag and reason, section titles). No project tree, history, refresh, write or agent authority. The preview wrapper is injected at serving time, never in `build` output; its accessible stale notice (`role="status"`) is the wrapper's own. Exported HTML carries none of it.

### Local undo

Before an agent-initiated edit, retain enough local pre-change content to recover that logical edit as a unit across all affected source files, including newly created and removed files. Multiple steps are available during the current Pair session; persistence after the session or recovery after a crash is not guaranteed. If recovery data remains after an unexpected stop, tell the author rather than silently restoring it. Undo does not require a Git repository.

Owner decision 2026-12-01: an Undo request **does not automatically overwrite source files**. It creates separate recovery copies of the prior versions and reports the affected paths and files that did not exist before the edit. The author and agent can inspect them and agree on a subsequent explicit application; no source is changed merely by requesting Undo. If recovery copies cannot be created safely without overwriting existing files, report the failure and leave the sources untouched. The preview changes only after a separately authorized source edit is built successfully. A [bounded conflict probe](../archive/research/2026-12-01-pair-undo-and-assets-probes.md) showed that a pre-check alone can overwrite an external edit made after the check; separate recovery copies left originals unchanged.

*Revision 2 (owner, 2026-12-03, #189): the revision 1 candidate grouping and interaction are approved as the contract.*

- **A step is one author instruction.** The agent declares every path it will touch, created and deleted files included, before editing; the tool records existence, exact bytes and mode **before** any edit and refuses on any failure, so the agent edits nothing. `end` records the post-edit bytes and reports watched paths changed outside the declared set as uncovered. Whether these are CLI commands or a skill procedure is #193's; the watcher alone cannot reconstruct preimages.
- **Location**: a private directory (mode 0700) created outside the project and every served or watched root, with a session lock and a manifest. Symlinks are recorded as links, not followed; non-regular files are refused. Raw dataset files are not captured unless declared, and the documentation says recovery of large data files is not promised.
- **Recover step N**: a fresh unique subdirectory, exclusive creates, a copy of each prior file and a manifest of original path, previous existence and copy path. It never writes an original, so multiple steps and later independent edits stay distinct, and it reports a partial failure. It does not trigger a rebuild; only an authorized source edit does.
- **Application is a separate instruction** that shows the difference against the **current** bytes at inspection, asks for confirmation, and is described as a point in time only: changes made after inspection are not covered by that comparison. Existing recovery files are never overwritten.
- **Crash remnants**: the next start lists them; they are never restored or deleted silently.
- **No step is ever evicted, overwritten or deleted by the tool** — at a limit, at session end, after a crash, or to make room. There is no step count and no byte budget; the only capacity check is the measured need of the next step.
- **"Cannot safely continue"** means any of: the storage root is gone, is no longer the private directory this session created (owner, mode, not a symlink) or is not writable; free space is below the measured need of this step (the exact byte sizes of the declared pre-images plus the manifest, with no fixed threshold); a read of a declared path fails; a declared path is neither a regular file nor a symlink; any write error during capture. On failure `begin` exits non-zero naming the step, the path and the OS reason, **edits nothing on its own authority**, keeps and names the partial step directory, and leaves earlier steps untouched — but says so when a vanished or closed store means this session cannot reach those copies.
- **Continuing without a checkpoint needs explicit consent.** After a failed `begin` the author may confirm that the declared step proceeds with no new recovery checkpoint, naming the step or an explicit scope it states itself; the tool records the confirmation with that scope. The tool never takes its own failure, a retry, an earlier confirmation outside its scope, a flag default or the passage of time as consent. The confirmed step itself is attempted again like any other: **every** `begin` tries the checkpoint first, so storage repaired between the failed `begin` and the confirmation gives that edit a copy, and only when that attempt fails does the recorded scope, or a fresh confirmation, let it proceed uncovered; storage that works again resumes checkpoints with nothing for the author to do. The gap stays visible in two records. The first is a **session record** that always exists: in memory, every uncovered step with its declared paths, the OS reason, the consent scope and the time — the only record of what the author authorized when the store is unavailable — and every later `begin`, `end`, `list` and `recover` output and the exit summary count and name the steps without a recovery copy; `end` reports such a step as *uncovered — no recovery copy exists*; `recover` never offers it. The second is a **durable `gap` entry** in the session manifest, written only when the store still verifies as this session's private directory **and** the write succeeds — a writable but no longer private store gets none, and the message says "recorded for this session only". Not promised: survival of the session record across a crash, a durable record while the store is unavailable, that earlier copies are still readable when their store vanished (only that the tool never deleted or overwrote them), or any recovery copy for an uncovered step. The #193 procedure has the agent's final report list the uncovered steps; that is a procedure, not a tool guarantee.
- **Not in v1**: explicit removal of earlier steps. A separate request if wanted.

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

1. **Pair an existing dashboard.** Start preview for a config with accessible sources; ask the agent to add sales per region and month. A valid new chart appears after automatic reload. The built result remains openable after the preview stops.
2. **Last good build.** Introduce invalid YAML or SQL. The error identifies the problem and the previous working dashboard remains visible. Correct it; the browser shows the change.
3. **State across reload and freshness.** Start on snapshot A, select a filter and a uniquely titled tab, change a tile title and insert a section before that tab: A is reused and the same titled tab and valid filter remain selected, with its updated hash position, including an open date endpoint. Change source data to B, explicitly refresh, and observe B. If changing the source definition then fails to read the new source, the last successful preview remains visible and is identified as stale. A removed value is dropped and the rest of its selection survives (`[EU, US]` → `[EU]`).
4. **Undo without overwriting.** Make two successive edits to the same tile file, then independently edit it again and add a custom file. Without Git, request recovery for each recorded step: each yields its own distinct prior bytes in separate copies, and the manifest identifies any file that was previously absent. Current source files, including the independent edit, remain unchanged. The author can then explicitly decide whether to apply a recovery; a comparison only describes the state when inspected. A full store stops further checkpoints with a clear error and deletes nothing; no edit follows a failed checkpoint without the author's explicit confirmation, and the step that confirmation lets proceed is reported as uncovered by every later command.
5. **Independent custom tile.** Declare a custom source file and two named SQL queries in YAML and build without Pair Mode. It renders both result sets alongside a built-in tile, their values in the forms of *Results*. Changing its code and rebuilding changes the custom rendering.
6. **Two-way cross-filter.** A custom element sets a dimension set, a date range and a numeric range; built-in tiles respond. Given counters `9007199254740992` and `9007199254740993`, selecting the upper query result as a minimum with an open maximum retains its exact digits and selects only the upper row. A filter changed elsewhere is reflected in the custom element. Invalid actions do not corrupt state; a stale rejected update cannot replace the current generation's successful result with an error.
7. **Offline.** Build a custom tile with a static module import and a referenced CSS image using `--offline`; open the resulting single HTML file with network blocked and exercise its rendering and filter interaction. The same tile built with `--split` or `--remote` carries the same local bytes in its page and its snapshots where those modes put them. A known required dependency that cannot be resolved or verified fails the build clearly, in each mode, before any output or upload. A more complex library supplied as a bundled module or explicit assets can be built and exercised offline without changing featherBI's renderer. A declared `logo` asset obtained through `api.asset('logo')` decodes successfully with the network blocked; a missing declared `logo` fails the build.
8. **Failure isolation and trust.** An invalid custom tile yields a named error. Documentation states that custom code is trusted browser code, not sandboxed, and distinguishes verified offline journeys from proof about all code paths.
9. **Preview boundary.** The listener binds to loopback only. A separate page cannot use it to write project files or control the agent; another machine on the LAN cannot reach it. Stopping preview leaves source files and exported dashboard intact.
10. **Shell v3.** Default and plain v3 shells build a dashboard with and without a custom tile. A v2 shell is rejected for either dashboard, with a named diagnostic and no new or overwritten output.

Each example's independent oracle, its surface (installed CLI, `file://`, a served `--split` folder, loopback preview or filesystem) and the engines and browsers it runs on belong to [plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md). Owner decision 2026-12-01 stands: the [spec 0010](2026-12-01-0010-standalone-python-builder.md) Python builder is the only builder — its cutover came first, this feature is implemented on it, and no Node prerequisite or second builder is introduced; the cutover's release gates are not waived by this ordering. Resolver feasibility in Python is decided for import discovery by the two parser pins and stays open as qualification (*Remaining gates*).

## Non-goals

- Editing a standalone HTML file whose sources are unavailable.
- Hosting Pair Mode or remotely controlling it over a network.
- Automatic conversion of arbitrary existing HTML/JavaScript into a custom tile.
- Treating arbitrary custom code as safe to run merely because the build succeeded.
- A runtime guarantee that undeclared dynamic network calls can be statically detected.
- Changing source data, credentials, existing shell ownership, or the existing remote snapshot contract by implication.

## Remaining gates

These are evidence not yet established, not open product questions. Each blocks what it names and nothing else.

| Gate | Blocks | Owner of the next step |
|---|---|---|
| **Size and cost measurement**: real tile graphs and page weight in every output mode, large and nested results, on both browser engines | any row, size or time limit; a limit, if decided, fails and never silently truncates — where it is enforced, at build time or in the page, is decided with it, not here | not assigned; the foreman routes it before any limit is proposed |
| **Parser qualification**: the E0 fixture table through #191's **shipped policy** on the **installed builder** and on **x86_64** — not only the pair imported on x86_64 beside a scratch policy run on ARM64 — covering the shipped traversal and its byte ranges, transitive resolution, cycles and diamonds, containment after symlink resolution, attributed diagnostics before output, the rewritten installed-builder artifact, the carrier experiment | treating the import subset as final | #191 |
| **Both engines, both browsers** for the value examples E1–E6 (raw-value evidence before any converter exists), and the route that gives a zoned timestamp the viewer's offset on each engine (no ICU offline; `SET TimeZone` fails there today) | the converter of #190; if no route works on both engines in both browsers, #190 returns to the owner for a decision. The packaging, preview and recovery examples stay mandatory on their own surfaces — E8 through the installed builder (#191), E9 on the loopback preview (#192), E10 on the filesystem with no adapter or browser (#193) — and gate only their own tasks; #190 does not wait on them | #190 |
| **Alignment of the build-time integer boundary** (exactly 2^53) with the shell contract | a tile passing exactly 2^53 back to `dim` | #190, after its first two value checks |
| Explicit removal of earlier recovery steps | nothing in v1 | owner, on request |
| Implementation, integration, release, any dependency other than the two parser pins | execution | separate owner gates |

## Capture checkpoint

Vocabulary: revision 1's terms are captured in `CONTEXT.md` (**Pair Mode**, **custom tile**, **local undo**, **Tile**, **Shell**); the contract's *step* and *checkpoint* are defined under *Local undo* and can be captured with #190's planned glossary work. Decision: [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md) is amended for the import recognizer and every-mode embedding. Behavior: this revision is the approved contract for #190–#194; no implementation approval follows. Uncertainty: the remaining gates above block only what they name.
