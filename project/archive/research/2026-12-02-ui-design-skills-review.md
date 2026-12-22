# UI design-skill review (research, 2026-12-02)

Status: evidence. This note decides nothing. The decisions are in [ADR 0007](../../adr/0007-ui-craft-rules.md) and the behavior in [spec 0011](../../specs/2026-12-02-0011-ui-craft-from-design-skill-review.md). The owner accepted the findings and the recommendations on 2026-12-02 ("include this into featherbi, no matter what old ADRs or Specs says"). Revision 2 (2026-12-02) applies the corrections of two fresh-context reviews and records the Python-builder cutover in §7.

## Question

What can featherBI learn from six agent design-skill collections, what of it should the builder, its authoring playbook and its factory adopt, and which of the six should work on web apps use, and when?

## Sources reviewed

Each repository read at the commit below: the main `SKILL.md` and the references that concern dashboards, forms, data, motion, accessibility and review.

| Collection | Commit | What it is |
|---|---|---|
| [pbakaus/impeccable](https://github.com/pbakaus/impeccable) 4.13.0 | `4832897` | 24 commands, four surface modes (Persuade, Operate, Read, Experience), `PRODUCT.md`/`DESIGN.md`, a world catalog, a deterministic detector |
| [Nutlope/hallmark](https://github.com/Nutlope/hallmark) 2.0.0 | `04977e1` | 50 theme "materials", `sloplint`, Floor / Reflex / Finish gates, an app-screen branch |
| [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) 2.5.1 | `952435f` | Company-website builder: dealt layouts, palettes and photographs; a browser checker and a finish gate |
| [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | `5b829a2` | Searchable design database (styles, palettes, fonts, 25 chart types, 141 UX rules, 23 stacks) and a design-system generator |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | `f2a50de` | Interaction craft: motion values and rules, worst-case data, layout shift, taste capture |
| [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | `672ae44` | Design-engineering rules that cite WCAG 2.2, and a change-scoped interface review |

featherBI at `main` `e266a76`.

## Setup

- `examples/sales-ecommerce` (4 KPI, 3 chart tiles) built with each of the four designs, default mode, over `file://` in Chromium (Playwright 1.65.1).
- Read from the built pages: computed styles, the chart host's accessible name, ARIA roles, grid geometry, overflow at 320 px and at a 32 px root font size (200 %), the empty state under a filter with no rows, the chip row with five chips (four values of one dimension and a date range).
- The installed impeccable CLI (`detect --list-rules`: 64 rules), run on the built HTML (pattern rules) and on a local HTTP copy (render rules).

## Findings

### 1. What the six agree on

Three teams that never coordinated (impeccable, Hallmark, UI UX Pro Max) describe a task surface the same way, and Emil Kowalski's and Jakub Krehel's rules fit it exactly:

- **Earned familiarity.** A dashboard is an Operate surface: the tool disappears into the task, and someone fluent in the category trusts it at once. Expression shows as precision, not ornament.
- **A visual world lends four things and no more:** type, palette, density and one signature move. It never supplies the layout, the navigation model or the controls.
- **Standard controls, all states.** Buttons, selects, date inputs, tabs, dialogs; hover, focus, active, disabled, loading, error, empty.
- **Crisp motion.** 150–250 ms, state change only, no page-load choreography; the more often an action repeats, the less it animates.
- **Hardening is part of the design.** Long values, huge and negative numbers, NULL, empty results, 30 % longer translations, RTL and CJK text, 320 px width, 200 % text size.
- **Changing numerals are tabular.** `font-variant-numeric: tabular-nums` on values that update.

The disagreements are all marketing-page rules or taste: whether a pie is ever allowed, whether a header may use middle dots, how many words a screen may hold, whether a page needs an entrance animation.

### 2. Measured state of the built dashboards

Holds today in all four designs:

- Every chart host is `role="img"` with an ECharts-generated description (`renderer.js:338`, `aria: { enabled: true }`).
- Filters are an ARIA listbox with roving tabindex; tiles carry `aria-busy`; errors use `role="alert"`; chips wrap without overflow; `lang="en"`; `tabular-nums` on KPI values.
- No horizontal scroll at 320 px or at a 32 px root font size.
- An explicit empty state, "No data for the current filters."; a NULL KPI shows `–`.
- Chart animation is switched off under `prefers-reduced-motion` (`renderer.js:338`); `app.css` has 21 reduced-motion blocks and 38 `focus-visible` rules; no `transition: all`.
- The detector's render rules found no contrast or tiny-text failure.

Gaps:

- **Dead grid.** With an odd number of `medium` tiles the last one leaves half a row empty: 576 px (`classic-bi`), 484 px (`market-desk`), 704 px (`timetable-board`), 592 px (`visible-grid`) of empty grid to the right of the last tile at 1440 px.
- **No status region.** No `role="status"`, `role="alert"` for results or `aria-live` element exists, so a filter change is silent for a screen-reader user.
- **Bare KPIs in every example.** The `kpi` tile supports `compare` (Δ %) and `spark`; `references/presets.md` shows both keys, but no config under `examples/` uses them and no playbook line says when to.
- **Chart motion uses ECharts defaults.** The renderer sets only the on/off flag and no preset sets a duration, so a chart animates for 1000 ms on first draw and 300 ms on each update (the library's documented defaults; no update was timed).
- **An author `palette` is used raw.** `renderer.js:203` falls back to the derived, lightness-normalised palette only when the theme file gives none; the build warns on two text pairs only (`theme.mjs:26`), never on a series colour against the surface.
- **Unprotected passes.** 320 px, 200 % text, `lang` and the status of numerals have no test.
- **Drift.** `README.md`, `SKILL.md` and `CHANGELOG.md` say 17 presets; `references/presets.md` lists 21. `PRODUCT.md` still names shell v1 and calls multi-select unspecified; `CONTEXT.md` says `shell: 2` and spec 0007 shipped.

Detector findings on the built pages. On `classic-bi` the pattern scan flags two `side-tab` hits (a DaisyUI input inset) and one advisory `repeating-stripes-gradient`; its render scan flags three `side-tab` hits (a right border on a rounded box). On `market-desk` the render scan flags `cream-palette` ("the default tasteful AI surface, reached for by reflex"). That paper ground was dealt by impeccable's own world catalog for spec 0006; Hallmark's gate 65 names the same family. A shipped signature design becomes a house style the moment many dashboards share it, and the catalog's idea of distinctive moves on.

### 3. Lesson per collection

**impeccable.** The only collection with a real Operate playbook, and the one that already shaped spec 0006. To keep: "narrow targets get better results"; "refinement preserves; redesign replaces"; "never repair drift as a side effect of a design task"; the craft floor's unclaimed line about browser surfaces (`caret-color` is unset); `critique` with its dashboard personas (Alex, the impatient power user; Sam, the screen-reader and keyboard user); `harden` on interrupted gestures (the brush) and text expansion; the detector in CI.

**Hallmark.** The tiered gate is the best structural idea in the set: **Floor** (never waivable: access, honesty, correctness), **Reflex** (a model default a build may waive on the record with guard evidence), **Finish** (answered, never blocking), and "the same gate waived on three consecutive builds is a house style, not an exception". Its app-screen branch says "the bar is earned familiarity" and "the signature is the one object this tool is known by, not a greeting above four stat cards". Its `data-viz.md` gives a form-first table and "the dashboard bar: one hero figure, one supporting chart, one table; the KPI wall is the tell". Its `redesign --kept` check (fail if a link or handler went missing) is what `tests/same-page.mjs` already does. Its Floor cannot hold here: a single-file in-browser SQL dashboard cannot show content with scripting off.

**taste-skill.** A marketing-page system; its required hero entrance and dealt moments are the opposite of Operate and must not reach a dashboard. Its process is the most mature verification loop of the six: named check ids, a `GATE: PASS | OPEN | DONE` line, `waivers.json` with reasons, three rounds at most, "never edit the kit's files to clear a check", and a 320 px walk for overflow, collision and 44 px tap size.

**UI UX Pro Max.** A database, not a doctrine. `charts.csv` gives each chart type a *when to use*, *when not*, a volume threshold, an accessibility risk and a fallback ("labelled start/end inputs replace brush dragging" is what `ranges` and the date inputs already are). UX rules 115 (chips wrap or offer an operable "+n"), 78 (no skeleton flash for fast work) and 86 (compact numbers) apply directly. Its `MASTER.md` plus page overrides is the same locked-system-plus-surface pattern as impeccable's `DESIGN.md` plus surface briefs. Its style search returns the average of its corpus: a quick scaffold, not an own-world look.

**Emil Kowalski.** The frequency rule ("tens of times a day: remove or drastically reduce"; "a professional dashboard should be crisp and fast") settles chart motion. `break-ui`'s worst-case catalogue translates one-to-one to BI data. `fix-layout-shift` confirms the fixed-width KPI skeleton and points at the remaining shift: each selected value adds a chip, so twelve selections push every tile down. `learn-taste` is the discipline behind a `DESIGN.md`: "a check beats a sentence".

**Jakub Krehel.** "Evidence, not taste", escalation triggers that are HIGH on sight (no accessible name, no visible focus, clipped at 320 px or 200 %, a failing contrast pair, state by colour alone, a drag without a single-pointer alternative), a fix ladder of delete → platform → reuse → correct → add, and `interface-review` that statuses every finding Introduced, Regression or Pre-existing by `git blame`. It reads as `agent-guardrails` applied to interfaces.

### 4. Where featherBI's own decisions stand against the collections

Each of these breaks a rule in at least one collection. Each is deliberate and stays, as a recorded decision, until the owner changes it:

| Decision | Who would flag it | Why it stays |
|---|---|---|
| Header line `Data as of … · Period … · Source …` (spec 0005 §4) | Hallmark 63 (middle-dot meta strings) | Three build-time facts in one caption; a documented convention |
| The KPI tile: label above a large figure | impeccable's "hero-metric template", Hallmark 46b | The category's native unit; `timetable-board` already sets it label-left, figure-right |
| `pie`, `donut`, `gauge` presets | Hallmark ("never a pie, a donut or a gauge") | Category conventions; the playbook gets the *avoid when* rules instead (spec 0011 §1) |
| `pareto`'s 0–100 % right axis | Hallmark ("one y-axis") | The second axis is the Pareto; `candlestick` puts its volume axis in a separate panel, so no other preset draws a second axis on the same plot |

### 5. Which collection to use, and where

For work on featherBI (the decision is ADR 0007):

| Work | Use | Because |
|---|---|---|
| The built dashboard: shell, CSS, renderer, themes, designs | impeccable in **Operate** mode; Emil's motion and state rules; Jakub's accessibility, typography and colour rules | Operate is the only playbook written for task surfaces; the other two supply exact values |
| The authoring playbook: `presets.md`, `brainstorm.md`, domain playbooks | UI UX Pro Max `charts.csv` and Hallmark `data-viz.md` as data; impeccable's cognitive-load rubric | Chart choice and tile count are decided in `dashboard.yaml`, never in code |
| Review of a `ui` issue | Jakub's evidence format under Hallmark's tiers (Appendix A) | Findings need a rule, a cause, a location and a proportionate fix |
| The factory's gates | Hallmark's tiers and waivers; taste-skill's gate line and round cap | They match the owner's cap on agent-driven rounds |
| Never on a dashboard | taste-skill's layouts, motion or photographs; Hallmark's marketing Floor | They assume a page that persuades |

For web apps in general:

- **Always:** impeccable as the spine. It is the only one with all four modes, native platforms, context files and a deterministic detector that runs in CI without a model.
- **Product and app UI:** impeccable Operate, plus Emil Kowalski (motion, `break-ui`, `fix-layout-shift`, `mobile-native`) and Jakub Krehel (`better-interface` for reviews, `interface-review` on pull requests).
- **Marketing and landing pages:** Hallmark for restraint and honest gates, or taste-skill for award-site energy and a fully automatic gate. They share lineage; one of them, not both.
- **A fast scaffold or a data-heavy screen:** UI UX Pro Max for a generated design system with tokens (its `--density 8` dial for dashboards) or as a chart-type lookup. Replace its default palette and fonts.

Run one directing skill at a time on a narrow target and use the others as reviewers; stacked directors produce rule conflicts. The practices matter more than the choice: a locked `DESIGN.md`, a deterministic check in CI, a worst-case data pass, and a fresh-context review with evidence.

### 6. Recommendations

Adopted by spec 0011 in this order; the first two change what the agent writes, which is where every design decision in featherBI is made.

| # | Layer | Change | Source |
|---|---|---|---|
| 1 | Playbook | `presets.md`: use when / avoid when / fallback per preset | UI UX Pro Max, Hallmark |
| 2 | Playbook | `brainstorm.md`: `spark` and `compare` on KPIs over time, one lead tile, fewer truer figures (the first draft also suggested setting the last tile `wide`; spec 0011 §2 gives that job to the shell, so `size` keeps meaning priority) | impeccable, Hallmark |
| 3 | Shell | A lone last `medium` tile spans its row | Hallmark F20, taste-skill, impeccable |
| 4 | Shell | One `role="status"` region announcing filter rounds | Jakub, UI UX Pro Max 118 |
| 5 | Renderer | No entrance animation; updates in at most 250 ms | Emil, impeccable |
| 6 | Build | Warn when a theme `palette` entry is below 3:1 on `base-100` | Jakub, Hallmark 40 |
| 7 | Process | Evidence-based review contract and rule tiers for `ui` issues | Jakub, Hallmark |
| 8 | Tests | 320 px and 200 % text per design; a worst-case fixture | Jakub, Emil, taste-skill |
| 9 | CI | The impeccable detector, advisory | impeccable |
| 10 | Docs | `DESIGN.md`, a current `PRODUCT.md`, the preset count | impeccable, Emil |

Extra ideas, not adopted: a compact "+n" chip group for four or more values of one dimension; ECharts `aria.decal` patterns for colour-only series; re-dealing the two catalog-derived designs when their look ages; a 12 px to 14 px input size on desktop.

### 7. Post-review corrections (2026-12-02)

Two fresh-context reviews of ADR 0007, spec 0011 and plan 0011 (gpt-6.2-astra and claude-opus-5-5; 30 findings, all accepted) corrected this note:

- The chip row measured had five chips: four values of one dimension and a date range.
- `references/presets.md` shows the `compare` and `spark` keys; what is missing is their use in any example and any rule for when to use them.
- `candlestick` puts its volume axis in a separate panel; the Pareto is the only preset with a second axis on the same plot.
- The first draft of recommendation 2 also suggested that the agent set a lone last tile `wide`. Spec 0011 §2 gives that job to the shell, so `size` keeps meaning priority.
- The chart durations above are the library's documented defaults; no update was timed.

The base moved while the artifacts were written. `origin/main` is at `e59eb58`, seven commits past the `e266a76` this note measured. Commit `c15421c` landed the Python builder and cut over to it as the only builder: the assets now live under `src/featherbi/assets/` (`shell.js`, `renderer.js`, `app.css`), the themes under `src/featherbi/themes/`, and the theme validation, with its two text pairs and its warning, in `src/featherbi/theme.py` (`CONTRAST_PAIRS`, line 43; the warning, lines 205–217). There `renderer.js` sets the palette at line 203 and the animation flag at line 339; the line numbers in §2 are those of `e266a76`. Epic #181 (the Python builder) is closed; epic #187 (Pair Mode and custom tiles) is open, and #190 (shell v3) is gated behind #189 and has no pull request. The builder runs as `uv run --locked featherbi`; the tests build through `tests/cli.mjs`.

The detector's behaviour, read from its source at `4832897`: `detect` accepts several paths in one invocation and writes SARIF with `--sarif`; it exits 2 for findings and 1 when a target cannot be scanned; the npm shim exits 127 when it cannot start its engine. `4.13.0` pins the top-level package only.

## Appendix A: review contract for a `ui` issue

The owner approved an update to this active contract on 2026-12-22 to align pre-existing HIGH-on-sight reporting with the guardrails; the research findings above remain historical. See [ADR 0007 revision 3](../../adr/0007-ui-craft-rules.md).

Pasted by the foreman into every fresh reviewer's brief, with the placeholders filled:

```text
Review <base>..<head> against: <the issue's approved criteria>.
Surface: <the built dashboard (shell, CSS, renderer, themes) | the authoring
playbook (SKILL.md, references)>. Real use: a recipient opens one HTML file by
double-click in a desktop browser, filters, cross-filters and explores; the page
must also work at phone width and at 200 % text.
Rule tiers (ADR 0007). Floor, never waived: WCAG 2.2 A and AA (accessible names,
visible focus, 4.5:1 text and 3:1 UI pairs, reduced motion, reflow at 320 px and
200 % text, no state by colour alone, a single-pointer path for every drag), one
self-contained file, tile order as configured within each group (KPI row, tile
grid) and in full on narrow screens. Reflex, waivable in the PR with
guard evidence and a reason: soft-shadow card walls, equal tile sizes, bare KPIs,
entrance animation, decorative colour, nested cards. Finish, answered in the PR
and never blocking: typographic detail, copy case, spacing rhythm.
Deliberate, so not a finding: the header line's middle dots, the KPI tile, the
pie/donut/gauge presets, the Pareto's second axis.
Evidence: cite file:line and show the current implementation. Verify a visual or
runtime claim on the built page (file://, Chrome and Firefox, 1440x900 and
390x844; add 320 px and 200 % text for a layout change), or mark it "Not
verified". A check you cannot run is "Not verified", never a finding.
Fix ladder: delete, use the platform, reuse a token, correct the value, add.
Report only a named Floor rule or an approved criterion that this change caused
or worsened, that is reachable in the use above, and that has a proportionate
fix. Unwritten taste never blocks. Security: n/a unless the change touches an
untrusted input, a credential or a dependency; then name asset, attacker and path.
Format: | Severity HIGH/MEDIUM/LOW | Domain | Status Introduced/Regression/
Pre-existing (by git blame of the range) | Location | Before | After | Why |,
at most 15 change findings. A pre-existing issue not caused or worsened by the
change does not set the change verdict. Report a pre-existing HIGH-on-sight
trigger separately and escalate it to the foreman and owner; do not waive written
safety requirements or suppress a real danger. If the approved task requires the
whole affected surface to meet a criterion, assess that obligation as part of the
task. These are HIGH on sight and exempt from the cap: an interactive
control with no accessible name; no visible focus; a pointer-only path; motion
that ignores reduced motion; content clipped at 320 px or 200 %; a failing
contrast pair; state by colour alone; a truncated value with no way back; an
error that names no recovery. Tests: ask for one only for a named reachable
scenario no existing test covers; prefer sharpening an existing test.
Reruns: reuse green evidence unless the delta touches it. Verdict: pass or
fix-first. Then stop; do not repair or start a re-review.
```

## Appendix B: values the rules pin

- **Motion:** by default no entrance animation and updates of at most 250 ms (a tile's `option` may choose otherwise); `ease-out` for entries, `ease-in-out` for on-screen moves; never `ease-in` on a control; nothing animates `width`, `height`, `top` or `left`; keyboard-initiated actions do not animate.
- **Numerals:** `font-variant-numeric: tabular-nums` on every value that changes and every numeric table column; unitless line-height; headings of 24 px and up at `-0.01em` to `-0.02em`; inputs at 16 px when focused on a phone.
- **Colour:** text 4.5:1, UI and meaningful graphics 3:1, measured on the rendered surface; one accent per view; a multi-series palette is one hue family at constant lightness or clearly separated lightness steps; text never wears a series colour.
- **Form:** one value is a KPI, never a one-bar chart; two to five compared values are a stat row or horizontal bars; a part-to-whole is a stacked bar when there are more than five parts; more than about fifteen categories is a table; one accent series, the rest neutral.
- **States:** a skeleton the size of its content; no spinner flash for work under about 150 ms; an empty state names the cause and the exit ("No data for the current filters." plus Reset); errors say what failed and the next step.
- **Layout:** `min-width: 0` on a flex or grid child that holds text; `overflow-wrap: anywhere` for long identifiers; numbers, amounts and dates are never truncated; 44 px touch targets with 24 px as the floor.
