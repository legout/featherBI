# ADR 0005: Source-based custom tiles and local Pair Mode

Status: **accepted as an architectural direction** (owner, 2026-12-02, “ja. freigabe” to the reviewed spec and ADR). Amended 2026-12-03 (owner, [#189](https://github.com/legout/featherBI/issues/189#issuecomment-7383542137)): the import recognizer is two pinned native parser packages and local tile bytes are embedded in every output mode (amendment below). Amends decisions 3 and 7 of [ADR 0001](0001-dashboard-stack.md), not its snapshot and engine decisions. Implementation and release require their own gates. Behavior belongs to [spec 0009](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md).

## Context

Built-in presets make dashboards repeatable and easy to author, but cannot express every desired visualization. The owner also wants to work with an agent while watching a local browser preview. Editing the generated HTML alone would lose changes on the next build and cannot reliably recover the original source project.

## Decision

- Retain the config-to-build-to-dashboard workflow. A custom tile is declared in `dashboard.yaml`, with its code in a separate source file included at build time. Built-in presets remain the default; custom tiles are an explicit escape hatch and can be used without Pair Mode.
- Custom tile code runs as trusted code in the dashboard recipient's browser, not in a security sandbox. A versioned integration contract, with core-validated filter actions, decouples tiles from renderer internals but does not limit browser privileges.
- The owner chose shell v3 for every dashboard, rather than maintaining v2 alongside v3, when custom tiles are introduced. The new builder rejects v2 shells, including for dashboards without custom tiles; shell authors must migrate. This follows ADR 0003's version-bump rule.
- Pair Mode edits the dashboard sources locally and publishes successful builds to a local automatically refreshing preview. It provides local recovery copies without a Git dependency or automatically overwriting source files; the exported dashboard has no dependency on the preview process.
- The owner chose the spec 0010 Python-builder cutover first, followed by Pair Mode and custom tiles on that one builder. This avoids maintaining two builder implementations; the existing spec 0010 feasibility and release gates still apply.
- Offline exports embed required resources, discovered automatically where possible and explicitly supplied when discovery cannot resolve them. Arbitrary JavaScript may still contain undiscovered runtime network access, so a blocked-network journey is evidence for exercised paths, not a static proof for every possible execution.

### Amendment (owner, 2026-12-03, issue #189): the import recognizer is two pinned native parser packages; local tile bytes go into every output mode

Decisions 1, 2, 4 and 5 stand. For decision 6, the owner decided on #189:

- **Ordinary module bodies, bounded imports.** A custom tile's JavaScript may use ordinary constructs and a prebundler's output; only its imports are bounded to a documented set of static relative forms, and an unsupported or remote form fails the build with a diagnostic ([spec 0009](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md), *Dependencies*). A hand-written positive grammar that also restricted statements, regexes and identifiers false-rejected 3 of the 39 hand-labelled modules — all three valid: an arrow function, a regex after an `if` head, a minified IIFE — and its acceptance was not syntax validation, so it is not the recognizer.
- **The recognizer is `tree-sitter==0.27.0` together with `tree-sitter-javascript==0.25.0`**, approved as the Python builder's only new runtime dependencies for this feature, for bounded static import discovery only. No released pure-Python parser qualified: `esprima-fork` 5.0.0 and `esprima2` 6.0.0 share two wrong export answers, and `oxc-python` 0.1.1 loses the nodes the import policy needs. The builder stays free of a Node prerequisite ([ADR 0006](0006-standalone-python-builder.md)). The parser is not a browser-ESM validity certification: a module with a clean tree can still be unloadable and then fails as a tile-attributed error in the page. The pair has been executed on ARM64 only; x86_64, the shipped traversal and packaging are open qualification ([plan 0009](../plans/2026-11-30-0009-pair-mode-and-custom-tiles.md)).
- **No remote module or stylesheet in v1; local bytes in every output mode.** For a custom tile's inputs, the build fetches no remote JS or CSS and passes none through; authors bundle libraries into the local entry graph, and trusted tile code may still make runtime requests (decision 2 stands). The built-in libraries' pinned CDN modules are unchanged: a default page still references them and `--offline` still fetches and inlines them at build time. The tile's entry graph, styles and declared assets are embedded in the page in every output mode — default, `--split` (in `index.html`) and `--remote` — while the data snapshots stay split or remote as today; the remote snapshot contract is unchanged. The size and cost of those pages are measured before any limit is decided; none is approved.

## Alternatives

- **Only expand ECharts options:** preserves a narrower stack, but cannot satisfy arbitrary forms and interactions.
- **Edit generated HTML:** can change one artifact but breaks source-based repeatability and subsequent rebuilds.
- **Sandbox arbitrary custom code:** could reduce privileges but imposes additional integration and portability constraints; it is not claimed by this proposal. Its feasibility and trade-offs remain a future decision if isolation becomes a requirement.
- **A restricted positive grammar without a dependency (amendment):** rejected; it false-rejects ordinary author and bundler code.
- **A pure-Python parser (amendment):** no released one qualified; two candidates share two wrong export answers and one binding drops the template and import nodes the policy needs.
- **A regex or previous-token heuristic (amendment):** rejected; it can mistake division for a regex and miss an import inside `${…}`.
- **Node or a vendored JS/Wasm parser at build time (amendment):** rejected; ADR 0006 requires no Node, and a vendored engine is still a runtime component to maintain.

## Consequences

ECharts remains the built-in chart library, not the only permitted visualization. Agents may write rendering code for explicitly declared custom tiles. Builds must resolve declared source and asset inputs; runtime code and third-party dependencies are a trust and maintenance responsibility. Deterministic build inputs do not guarantee deterministic behavior of arbitrary code at runtime. The existing snapshot architecture and shell ownership remain unless separately amended.

From the amendment of 2026-12-03:

- The builder loads native parser code and hands it author-supplied bytes. Its security is unverified; the parser must fail closed on any error or missing node, and it cannot enforce filesystem containment, validate asset URLs or stop runtime requests.
- Pin and upgrade the two packages as a pair, checking wheel and ABI availability, grammar changes in error recovery, node types and byte spans before an update.
- Every page carries its custom tiles' local bytes, so large assets weigh on `--split`'s `index.html` and the `--remote` page. No limit exists until the size and cost are measured; a limit, once the owner decides one, fails and never silently truncates — where it is enforced is decided with it, not here.
