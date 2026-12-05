# Probe: offline embedding of a custom element

Date: 2026-12-01. Type: disposable feasibility probe, not production implementation. Related: proposed [spec 0009](../../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md).

## Question

Can a custom element using a JavaScript module with one further import and CSS with an image be embedded in one HTML file, opened over `file://` in Chromium and Firefox without network access?

## Method

A throwaway script wrote a single HTML file under `/tmp/featherbi-pair-probe.Xofoqw/`. It embedded a module entry and its one static helper import as `data:` URLs, and embedded an SVG used as a CSS background as another `data:` URL. Its rewrite recognizes exactly those two known references; it is **not** a general dependency resolver. The page displays text from the imported module. A Playwright browser check decodes the CSS background and reads an independently expected red pixel. HTTP(S) requests are aborted and recorded.

Command: `node /tmp/featherbi-pair-probe.Xofoqw/probe.mjs`.

## Observed result

- Chromium: imported text `linked module works`; CSS image decoded, pixel `[255,0,0,255]`; no HTTP(S) attempts and no page errors.
- Firefox: the same result.
- Both opened the generated single file over `file://`. Exit status 0.

## Conclusion and limits

The narrow approach is feasible for these explicitly known static module and CSS references in the tested browsers. It does **not** demonstrate automatic discovery or packaging of arbitrary module graphs, third-party packages, dynamic imports, WASM, fonts, workers, relative URLs computed at runtime, integrity-pinned downloads, or integration into featherBI. A blocked-network test covers only executed paths. Browser or library changes, a different asset graph, or different module resolution can invalidate the result.

For design: retain a self-contained export and define the supported dependency forms plus explicit fallback and error behavior before claiming general offline packaging. The probe does not authorize implementation or introducing a runtime dependency.
