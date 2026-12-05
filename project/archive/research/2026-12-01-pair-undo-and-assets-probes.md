# Pair Mode probes: undo conflicts and offline assets

Date: 2026-12-01. Type: disposable local feasibility probes, not product code. Related: proposed [spec 0009](../../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md).

## Undo: what does a pre-check protect?

Question: can an undo step safely restore two source files if an external editor also writes one? A disposable Node script created two files under `/tmp/featherbi-pair-probes.MTAuwd/undo`. It compared both current contents with expected post-agent contents before writing either pre-edit version. The experiment deliberately inserted a simulated external write at a controlled point; no user's file was touched.

Command: `node /tmp/featherbi-pair-probes.MTAuwd/undo-prototype.mjs` (exit 0).

- External edit **before** the comparison: conflict detected; neither file changed.
- External edit **after** the comparison, before restoration: the naive implementation overwrote that edit. This demonstrates a time-of-check/time-of-use race in this implementation, not a proof that every possible implementation is unsafe.
- Writing pre-edit versions to a new, exclusively created recovery directory left both originals unchanged and produced readable recovery copies.

The recovery-copy probe does not show automatic restoration, multi-file transaction atomicity, preservation of file metadata, symlink safety, crash recovery or cooperation with external editors. Locks help only when the writer cooperates. A production guarantee against uncooperative concurrent writes needs a separate design or a workflow that does not write the original files automatically.

## Offline: small static graph and missing dependency

Question: can a small local module graph and a CSS image be packaged offline, and does a missing dependency fail before output? A temporary prototype recursively resolved two known literal relative ES imports (`entry.js` → `helper.js` → `suffix.js`) and one CSS `url('./red.svg')`, rewriting them to data URLs in a single HTML file. The resolver is intentionally a small fixture-specific regular-expression prototype, not a general JavaScript or CSS parser.

Command: `node /tmp/featherbi-pair-probes.MTAuwd/assets-prototype.mjs` (exit 0).

- Removing `suffix.js` caused a diagnostic naming the missing file and its importer; no HTML output was created.
- With files present, Chromium and Firefox opened the single file via `file://`, displayed the imported text, decoded the CSS image to pixel `[255,0,0,255]`, and recorded no HTTP(S) attempts or page errors. HTTP(S) requests were routed to abort.

This does not validate bare package imports, JS syntax beyond the fixture, cycles, dynamic imports, WASM, workers, remote downloads, integrity verification, arbitrary CSS, third-party libraries or the featherBI build integration. A successful exercised path with blocked network does not prove arbitrary custom code network-free.

## Design consequence

Define the undo concurrency guarantee and restoration workflow with the owner before finalizing spec 0009. For packaging, specify a supported static subset and explicit declarations/bundled-entry fallback, then validate real dependency graphs during implementation. Neither probe authorizes product implementation or a dependency.
