# Plan 0011: UI craft from the design-skill review

Status: **approved**, revision 2 (owner, 2026-12-02: "passe entsprechend den review ergebnissen an. dann approve", after the two fresh-context reviews of revision 1), together with spec 0011 revision 2 and ADR 0007 revision 2. Source: [spec 0011 revision 2](../specs/2026-12-02-0011-ui-craft-from-design-skill-review.md), whole spec.
Architecture: [ADR 0003](../adr/0003-replaceable-page-shell.md) amended by [ADR 0004](../adr/0004-built-in-dashboard-designs.md) and by [ADR 0007](../adr/0007-ui-craft-rules.md); shell contract v2 ([references/shell.md](../../skill/featherbi/references/shell.md)), v3 planned by spec 0009.
Contract: planning-contract v1. Installed provenance: unknown.
Base: `main` after the Python-builder cutover (`e59eb58`). The builder is `uv run --locked featherbi`; the tests build through `tests/cli.mjs`; the browser assets live under `src/featherbi/assets/`.
Capture checkpoint: the term **status region** goes into `CONTEXT.md` in U2; ADR 0007 revision 2 is accepted with the spec; no blocking uncertainty.

## Goal

Spec 0011 acceptance 1–11 hold on integrated `main`: the playbook's chart and KPI rules, a closed grid and an announced filter round in the default shell, charts without entrance animation and with updates of at most 250 ms, the palette contrast warning with a corrected Acme example, the 320 px, doubled-text and worst-case checks, the advisory detector job, and current documents.

## Constraints for sequencing

- **U2 goes first among the code tasks and does not wait for #190** (shell v3). It lands on shell v2; its browser tests then gate #190's CI, and #190 carries spec 0011 §2 and §3 into v3.
- **One writer per file**, except `CHANGELOG.md`: every code task appends its own one-line entry, and the foreman keeps both lines if two conflict.
- **`src/featherbi/assets/renderer.js`: U2, then U3.** U2 adds only the round signal of spec 0011 §3; U3 changes the chart options.
- **`tests/design.spec.mjs`: U2, then U5.** A renderer, shell or CSS repair that U5 needs is made inside U5 only because U2 and U3 have merged first.
- **Deliberate differences.** The status region exists on every default page, so U2 excludes it by name from the same-page tree comparison (`tests/same-page.spec.mjs`); the `#dashboard` JSON stays byte-identical. U2 asserts the grid change directly (acceptance 2); the same-page check is not used for it.
- **CSS.** `sr-only` is already in the prebuilt `app.css`; rebuild with `npm run build:css` only if a task uses a class that is not there yet.
- **TDD.** U2, U3, U4 and U5 each start with one failing test whose expected values come from the spec. A worst-case check that passes everywhere is a valid result; a break is repaired in scope when it is a shell, CSS or renderer detail, and reported with its screenshot otherwise.
- **Non-goals** (spec): the header line, the KPI tile, the presets, the Pareto axis, reordering, chip groups, a blocking detector, a lockfile entry for the detector, the foreman template, skill installs, example rewrites beyond the Acme palette.

## Requirement → task map

| Spec 0011 | Task |
|---|---|
| §1; acceptance 1 | U1 |
| §2, §3; acceptance 2, 3, 4; `CONTEXT.md` term | U2 |
| §4; acceptance 5 | U3 |
| §5; acceptance 6 | U4 |
| §6 (320 px, doubled text, worst case); acceptance 7, 8 | U5 |
| §7; acceptance 9 | U6 |
| §8; acceptance 11; spec 0006 and 0003 headers | U7 |
| Acceptance 10 (shell v3) | the later of U8 and #190 |
| Acceptance 1–9 and 11 on integrated `main` | U8 |

## Tasks

### U1: Authoring playbook

- **Files:** `skill/featherbi/references/presets.md` (three columns for the 21 presets), `skill/featherbi/references/brainstorm.md` (`spark`, `compare`, lead tile, KPI count; `size` keeps meaning priority).
- **Behavior:** spec 0011 §1. Every Fallback names `kpi`, `table` or `pivot`; `bar` and `hbar` get their own ranges.
- **Validation (low risk, written guidance):** `no-new-test`. The reviewer reads each row against §1 and confirms that every relative link in the two files resolves (a one-line `node -e` over the links is enough).
- **Done:** links ok; review pass; merged.

### U2: The shell closes a lone last row and announces filter rounds

- **Prerequisite:** none; the first code task.
- **Files:** `src/featherbi/assets/shell.js` (the span, decided per tile grid from a `ResizeObserver` on the grid and whenever a tab opens; the `role="status"` region; the sentence of §3, composed from the chip texts when the renderer signals a settled round), `src/featherbi/assets/renderer.js` (only the signal: after every settled `refresh()` except the first load, `view.round?.()`, an optional method the renderer guards), `src/featherbi/assets/app.css` (rebuilt only if needed), `skill/featherbi/references/shell.md` (the optional `round()`), `CONTEXT.md` (**status region**), `CHANGELOG.md`, `tests/design.spec.mjs` (acceptance 2, 3), `tests/filters-multi.spec.mjs` (acceptance 4, in the existing EU, US and reset journey), `tests/same-page.spec.mjs` (the status region excluded by name).
- **Behavior:** spec 0011 §2 and §3. Sentence format exactly as §3: `Filters applied: region EU, US; date 2025-03-02 – 2025-03-02.` and `Filters reset.`; an identical sentence is not repeated; a superseded round is not announced.
- **Validation (normal risk, public shell behavior):** `new-test`. Oracle: the sentences and geometry of spec 0011, hand-worked. Red first on acceptance 2 (dead space to the right of the donut in `examples/sales-ecommerce`) and acceptance 4. Focused: `npx playwright test tests/design.spec.mjs tests/filters-multi.spec.mjs tests/same-page.spec.mjs tests/shell.spec.mjs --workers=1`. Reviewer: Appendix A of the review, pasted; screenshots of the four designs with `examples/sales-ecommerce` at 1440×900 attached to the PR.
- **Done:** green; review pass; CI green.

### U3: Chart motion

- **Prerequisite:** U2 (shares `renderer.js`).
- **Files:** `src/featherbi/assets/renderer.js` (the base option of a chart: no entrance animation, updates of at most 250 ms; a tile's `option` still overrides), `CHANGELOG.md`, `tests/presets.spec.mjs` (the frame checks of acceptance 5 on "Revenue by channel": a sampler installed with `addInitScript` before the chart mounts, `T` the first frame that differs from those before the click, the reduced-motion case).
- **Behavior:** spec 0011 §4.
- **Validation (normal risk):** `new-test`. Red first: today's first draw animates for 1000 ms, so the sampled frames differ. No fake clock: the engine's worker keeps real time, and no tile is `aria-busy` after a change, so the changed frame is the anchor. Focused: `npx playwright test tests/presets.spec.mjs --workers=1`. Reviewer: Appendix A.
- **Done:** green; review pass; CI green.

### U4: Palette contrast warning

- **Prerequisite:** none.
- **Files:** `src/featherbi/theme.py` (each `palette` entry against `base-100` of each scheme the page uses, at 3:1; the message names the theme as the build names it), `examples/acme-theme/theme.yaml` (`#ff7a00` becomes `#e05c00`), `examples/acme-theme/README.md` and `skill/featherbi/references/themes.md` (the Acme paragraph with the corrected orange and its ratios; the warning with the Faded file), `CHANGELOG.md`, `tests/theme.test.mjs` (extend).
- **Behavior:** spec 0011 §5, message format included.
- **Validation (low risk, build output):** `new-test`. Oracle: the Faded file of §5 prints exactly one warning, `… (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1`; the built-ins, a file without `palette` and the corrected Acme example print none (the existing test keeps that assertion). Red first. Focused: `node --test tests/theme.test.mjs` (needs `uv sync --locked`). Reviewer: Appendix A, surface "build".
- **Done:** green; review pass; merged.

### U5: The floor in tests: 320 px, doubled text and the worst case

- **Prerequisites:** U2 and U3.
- **Files:** `tests/design.spec.mjs` (320×700 and 1280×800 at a 32 px root font size), `fixtures/worst/` (`README.md` with worked values, `make.sql`, `dashboard.yaml`, `dashboard-de-DE.yaml`), `tests/long-values.spec.mjs` (new; opens the page through the link that selects all five values), `CHANGELOG.md` only if a repair lands.
- **Behavior:** spec 0011 §6. Expected values: the README's, worked by hand; the browser's `Intl` is the trusted reference for `de-DE`, with a no-break space (`\u00a0`) before `$`.
- **Validation (normal risk):** `new-test`. Focused: `npx playwright test tests/design.spec.mjs tests/long-values.spec.mjs --workers=1`. A table cell that AG Grid truncates passes when its full text is reachable through the cell's tooltip; one that is clipped with no way back is a break. Reviewer: Appendix A.
- **Done:** green; review pass; CI green.

### U6: The detector in CI

- **Prerequisite:** none.
- **Files:** `.github/workflows/ci.yml` (a `detect` job: `actions/checkout` with `persist-credentials: false`, Node, `astral-sh/setup-uv`, `uv sync --locked`, `uv run --locked featherbi build fixtures/hand/dashboard.yaml --out <tmp>`, `npx --yes impeccable@4.13.0 detect --sarif src/featherbi/assets/app.css <built html> > impeccable.sarif`, upload the artifact; the job passes only on exit 0 or 2 and a file that parses as JSON).
- **Behavior:** spec 0011 §7. No change to `permissions`; no secret.
- **Validation (low risk):** the job's run on the PR is the evidence: a findings run uploads its file and stays green. Reviewer: quick.
- **Done:** job green; merged.

### U7: Process and documents

- **Prerequisite:** none; may run first, so later reviewers find the contract in `AGENTS.md`.
- **Files:** `AGENTS.md` (the section of spec 0011 §8, verbatim, after "Shared rules (every session)"), `DESIGN.md` (new), `PRODUCT.md` (shell v2 and v3 planned, multi-value filters shipped, an "Accessibility & Inclusion" section), `README.md`, `skill/featherbi/SKILL.md` (both places that say 17), `CHANGELOG.md` (its "17 ECharts presets"), the status lines of spec 0006 and spec 0003 ("changed by spec 0011 §…").
- **Behavior:** spec 0011 §8 and acceptance 11.
- **Validation (low risk):** `no-new-test`; every relative link resolves; a second reader confirms the section equals spec §8.
- **Done:** links ok; merged.

### U8: Final verification (verify-only)

- **Prerequisite:** U1–U7 merged.
- **Journeys:** spec 0011 acceptance 1–9 and 11 on integrated `main`, Chrome and Firefox over `file://`; screenshots of each design with `examples/sales-ecommerce` and with `fixtures/worst` at 1440×900, 390×844, 320×700 and doubled text, read against the Floor list of ADR 0007.
- **Acceptance 10** belongs to the later of this task and #190. If the shell v3 has not landed, this task reports acceptance 10 as deferred to #190, not as green.
- **Done:** report on the epic; no PR.
