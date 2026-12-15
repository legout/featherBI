# Plan 0018: Parameters, control tiles, values in text, shown SQL, page language

Status: **approved** (owner, 2026-12-15: "freigabe" to the plan, its issues and their implementation through PRs with review and CI). Source: [spec 0018 revision 1](../specs/2026-12-15-0018-parameters-controls-text-values-ui-language.md) (approved 2026-12-15).

Capture checkpoint: the vocabulary of spec 0018 (Parameter, Control tile, Value, Shown SQL, Page language, Label) goes into `CONTEXT.md` with the task that ships each term. No ADR. **Shell contract:** T1 declares `shell: 7` and adds its first members; T2–T5 add theirs to the same, still unreleased v7. This follows the precedent of ADR 0003's amendment for issue #171 (members added to an unreleased version); no release happens between T1 and V, and the v7 migration table in `references/shell.md` grows with each task.

## Sequence and checks

One issue and one PR per task, in order T1 → T2 → T3 → T4 → T5 → V. All write `assets/shell.js` and `assets/renderer.js`, so they are never parallel writers. Every PR passes the GitHub gate (`detect`, `npm test`, `npm run test:python`) and, for the `ui` ones, a fresh reviewer with the ADR 0007 contract (AGENTS.md "UI work"). Locally: the task's own spec file and the files it changes, chromium; macOS runs are valid evidence again since #341.

| Spec acceptance | Task |
|---|---|
| 1 — number parameter, link, refuse off-grid | T1 |
| 2 — choice parameter | T1 |
| 3 — a parameter is bound, never spliced | T1 |
| 4 — control tile | T2 |
| 5 — values in text | T3 |
| 6 — shown SQL | T4 |
| 7 — page language, `labels` | T5 |
| 8 — shell v7 | T1 (declaration), each task for its members, V |
| 9 — offline | each task for its examples, V |
| 10 — unchanged without the new keys | T1 (baseline), V |

## T1 (#347) — Parameters and `shell: 7` (lane standard, `ui`)

**Owns:** `config.py`, `schema/dashboard.schema.json`, `validate.py` (the `params` key, names, reserved names, `{{param:…}}` in every SQL slot), `filters.py` and `assets/filters.mjs` (expand `{{param:name}}` to a bound `$n`, the hash `p.<name>`), `cli.py` (declaration `shell: 7`), `assets/renderer.js` (`page.params`, `actions.param`, re-run only tiles that name the parameter, Reset, `view.filters({…, params})`), `assets/shell.js` (the "Parameters" group in the filter panel: number input with bounds, slider when min and max are set, choice select; refusal message), `tests/fixtures/plain-shell.js` and `examples/shell-v6` → `shell-v7`, `references/{config.md,shell.md}`, `CONTEXT.md`, CHANGELOG.

- [ ] Build: every `params` rejection of spec §1 names the key; `{{param:x}}` with an unknown `x` names the tile.
- [ ] Expansion in Python and JS gives the same SQL and parameter list for the same input (extend the existing paired tests of `expand`).
- [ ] Page: acceptance 1, 2, 3 and 10; hash round trip; a tile without the placeholder does not re-run (count its queries).
- [ ] `shell: 6` rejected naming v7; plain shell receives `page.params`; an invalid `actions.param` changes nothing.

**Delivery (owner, 2026-12-15, option a):** T1 ships in two PRs on #347. **T1a** — build side and expansion without UI: `params` in config, schema and validation (every rejection of spec §1), `{{param:…}}` in `filters.py` and `assets/filters.mjs` with the same SQL and parameter list, every build-time `expand` binding the defaults, `params` in the page's filter model, the renderer binding the defaults. **T1b** — renderer state and `actions.param`, hash `p.<name>`, Reset, re-run only the tiles that name a parameter, the filter panel's Parameters group, `shell: 7`, docs, browser tests and the UI review.

## T2 (#348) — Control tile (lane standard, `ui`)

**Owns:** `config.py`/`schema`/`validate.py` (`type: control`, `controls`), `assets/renderer.js` (no query, no busy, page tile entry with `controls`), `assets/shell.js` (one control per entry using the filter panel's controls, kept in step with the panel; narrow stacking), `references/{config.md,shell.md}`, `CONTEXT.md`, CHANGELOG.

- [ ] Acceptance 4 in each design, including 390 px and 320 px with doubled text; the two controls of one input stay in step both ways.
- [ ] Keyboard: every control in the tile is reachable and named; focus stays on a control across the repaint a change causes.

## T3 (#349) — Values in text (lane standard)

**Owns:** `config.py`/`schema`/`validate.py` (`values`, the one-row one-column `value` shape against the snapshot, unused and missing names), `assets/renderer.js` (run the queries under filters and parameters, format like a KPI, replace `{{value:…}}` as text), `references/config.md`, `CONTEXT.md`, CHANGELOG.

- [ ] Acceptance 5, including a value text that looks like Markdown, a NULL, a failing query, and the build rejections.
- [ ] In `report` the values read as prose (one check in `tests/report.spec.mjs`).

## T4 (#350) — Shown SQL (lane standard, `ui`)

**Owns:** `config.py`/`schema` (`show_sql` page and tile), `assets/renderer.js` (the last expanded statement per tile with bound values written in as literals for reading; a helper with its own unit test for literal quoting), `assets/shell.js` (toolbar entry, panel, Copy, Escape and focus return), `references/{config.md,shell.md}`, `CONTEXT.md`, CHANGELOG.

- [ ] Acceptance 6; a string value with a quote is written as a valid SQL literal; text and custom tiles list each query.
- [ ] Off by default: no SQL entry and no extra DOM without `show_sql`.

## T5 (#351) — Page language and `labels` (lane standard, `ui`)

**Owns:** a new `assets/labels.mjs` (or JSON) with the `en` and `de` tables and slot rules, `config.py`/`schema`/`validate.py` (`labels`, unknown keys, dropped slots), `assets/renderer.js` and `assets/shell.js` (every page text from the table; `page.lang`, `page.labels`), the plain shell (uses two labels), `references/{config.md,shell.md}` (the key list), `CONTEXT.md`, CHANGELOG.

- [ ] First step: the inventory of every text the renderer and the default shell write (a grep-based list in the PR), each mapped to a key; none left as a literal (a test greps the two files for known English strings outside the `en` table).
- [ ] Acceptance 7 in each design; `de` texts proposed in the PR for the owner's review.
- [ ] The existing English page is unchanged (acceptance 10 of spec 0018 and spec 0005 acceptance 1).

## V — Integrated verification (read-only)

From the integrated `main`: build the hand fixture with all new keys (params, a control tile, a text tile with values, `show_sql`, `locale: de-DE`) in `classic-bi`, `report` and `explorer`, default and `--offline`. Walk acceptance 1–10 in Chrome and Firefox at 1440×900, 390×844 and 320 px with doubled text, keyboard only for one pass. Report per acceptance example. Then the release (0.9.0) is an owner decision.

## After V

featherbi-siemens moves its iX shell to v7 (its own session), using `page.labels` for its chrome.
