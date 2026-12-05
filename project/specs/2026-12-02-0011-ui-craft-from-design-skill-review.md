# Spec 0011: UI craft from the design-skill review

Status: **approved**, revision 2 (owner, 2026-12-02). Revision 1 was proposed on 2026-12-02 on the owner's direction "We should definitely include this into featherbi, no matter what old ADRs or Specs says". Revision 2 applies the review of 2026-12-02 by two fresh-context reviewers (gpt-6.2-astra and claude-opus-5-5; 30 findings, all accepted) and is approved by the owner's instruction "passe entsprechend den review ergebnissen an. dann approve", given before this revision was written. Paths are those of `main` after the Python-builder cutover (`e59eb58`). It changes [spec 0006](2026-11-28-0006-dashboard-designs.md) §3 and §4 (a design's grid closes a lone last row), extends the contrast warning of [spec 0003](2026-11-26-0003-themes.md) (*Behaviour*, "Contrast warning") to series colours, and adds two duties to the shell v3 planned by [spec 0009](2026-11-30-0009-pair-mode-and-custom-tiles.md) (§2 and §3).
Builds on: spec 0003 r3, [spec 0004](2026-11-26-0004-brainstorming-mode.md), spec 0006 r1, [spec 0007](2026-11-30-0007-multi-value-filters.md), [spec 0008](2026-11-30-0008-brush-and-zoom.md), spec 0009 r1.
Architecture: [ADR 0003](../adr/0003-replaceable-page-shell.md), [ADR 0004](../adr/0004-built-in-dashboard-designs.md), amended by [ADR 0007](../adr/0007-ui-craft-rules.md).
Contract: planning-contract v1. Installed provenance: unknown.

## Goal

The builder, its authoring playbook and its factory apply what the design-skill review found: an agent chooses charts and KPIs by rules rather than habit, a generated page closes its own grid and tells a screen-reader user when filters changed, charts move only to show change, an unreadable series colour is named at build time, the floor is tested, and every later UI change is reviewed against written tiers.

## Scope

### 1. Authoring playbook (`skill/featherbi/references/presets.md`, `skill/featherbi/references/brainstorm.md`)

- `references/presets.md` gets three columns for each of the 21 presets: **Use when**, **Avoid when**, **Fallback**. Every Fallback names a tile the builder has: `kpi`, `table` or `pivot`. These rows carry at least these rules:
  - `pie`, `donut`: at most 5 slices and one dominant share; otherwise, or when slices lie within 5 percentage points of each other or exact values matter, `hbar` or a `table`.
  - `bar`: at most 15 categories with short names. `hbar`: long names, or 16 to 50 categories. Beyond about 50 categories: a `table` of the top rows.
  - `line`, `area`: at least 4 points and at most 6 series; fewer points is a `kpi`, more series are split into tiles or shown as a `table`.
  - `gauge`: one value against a stated target or threshold; never several gauges where KPI tiles with `compare` would do.
  - `scatter`: at least 20 points. `funnel`: 3 to 8 stages. `waterfall`: at most 12 steps. `heatmap`: at least 20 cells. `boxplot`: at least 20 values per group. `pareto`: at least 5 categories.
  - `sankey`, `treemap`, `sunburst`: always beside a `table` of the same rows.
- `references/brainstorm.md`, proposal rules: a KPI measured over time gets `spark`; it gets `compare` when the data holds a target or a prior period of the same length; each idea names its lead tile and keeps its KPI tiles to the figures the decision needs (at most four unless the user asks for more). `size` keeps meaning priority: closing a lone last row is the shell's job (§2), not a reason to set `wide`.

### 2. A lone last tile spans its row

- Where a design lays `medium` tiles in two columns, a last row that would hold exactly one `medium` tile shows that tile across the full row: its left edge is the grid's left edge and its right edge is the grid's right edge, and the two tiles of the row before it still share that row.
- The decision is taken per tile grid whenever the grid's width changes (a viewport resize, the filter panel docking or undocking, a rail appearing) and whenever a tab opens. Tiles in a closed tab have no size and are not decided.
- Unchanged: tile order, `small`, `large` and `wide` tiles, KPI rows, and every narrow-screen layout (one full-width tile per row, spec 0006 acceptance 3).
- The rule holds per section in `stack` layout and per tab in `tabs` layout, for all four designs, in the default shell. An alternate `--shell` may ignore it, as it may ignore `design`.
- Shell v3 (spec 0009) keeps the rule (acceptance 10).

### 3. Filter results are announced

- The default shell renders one visually hidden `role="status"` region. It is empty after the first load.
- **When.** The renderer tells the shell when a round has settled. A round is one `refresh()`: the latest pass of every open group; it has settled when that call's promise resolves. The signal is an optional `round()` method on the `view` object the shell hands the renderer; the renderer calls it after every settled round except the first load. A shell that does not implement `round()` is unaffected, so the contract stays `shell: 2`; `references/shell.md` documents the method as optional. Shell v3 lists it among the default shell's duties.
- **What.** On that signal the shell composes the sentence from the filter state of the round, using its chip texts without the name's colon: `Filters applied: `, then each active filter as its name, a space and its values joined by `, `, filters joined by `; `. A date range other than the build's default is a filter: `date 2025-03-02 – 2025-03-02`. When no filter is active the sentence is `Filters reset.`, whatever route cleared the last one (a chip's remove button, deselection, Reset, a link, browser history).
- A sentence identical to the one already shown is not announced again, so opening a tab with unchanged filters stays silent. A superseded round is never announced. A round that leaves no rows announces like any other; the tiles then show their empty states. Tile errors keep `role="alert"`.
- With the hand fixture: choosing `EU` reads `Filters applied: region EU.`; adding `US` reads `Filters applied: region EU, US.`; removing the last chip, or Reset, reads `Filters reset.`
- An alternate `--shell` is not required to render the region.

### 4. Chart motion

- By default a chart draws without an entrance animation: its first painted frame is its final frame.
- By default a chart's transitions after a data update (a filter change, Reset, a tab opening) take at most 250 ms from the moment the chart applies its new data.
- Under `prefers-reduced-motion: reduce` nothing animates.
- A tile's own `option` may set `animationDuration` or `animationDurationUpdate`; the tile's `option` wins, and acceptance 5 holds for tiles that set neither.

### 5. Palette contrast warning

- When a theme file gives `palette`, the build warns, and does not fail, for each entry whose contrast against `base-100` is below 3:1 in a scheme the page uses. Tokens the file leaves out come from the default theme, as today.
- The message names the theme as the build names the config's `theme` value (a built-in name or the file path), the entry, the colour, the scheme and the ratio with two decimals: `featherbi: warning: theme <theme>: palette[<i>] (<colour>) on base-100 (<scheme>) has a contrast of <ratio>:1, below 3:1`.
- A theme file `faded.yaml`, chosen with `theme: ./faded.yaml`, with this content builds and prints exactly one warning, `featherbi: warning: theme ./faded.yaml: palette[0] (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1`, and nothing for dark (14.64:1):

  ```yaml
  name: Faded
  light: { base-100: "#ffffff" }
  dark: { base-100: "#111111" }
  palette: ["#ffe08a"]
  ```

- The four built-in themes and a theme file without `palette` draw no palette warning; their text-pair warnings are unchanged (spec 0003).
- **Acme.** In `examples/acme-theme/theme.yaml` the palette entry `#ff7a00` is 2.61:1 on white. It becomes `#e05c00` (3.68:1 on white, 5.01:1 on `#111418`); `references/themes.md` and the example's README say why. The Acme example keeps building without a warning.
- The warning lives in the builder's theme validation, `src/featherbi/theme.py`, the only builder since the cutover.

### 6. Checks that hold the floor

- **Four viewports.** (a) 1440×900; (b) 390×844; (c) 320×700; (d) doubled text: a 32 px root font size at 1280×800, where the layout stays the desktop one because media queries use the browser's initial font size and the filters are docked.
- **320 px and doubled text.** The hand fixture in every design at (c) and (d) has no horizontal scroll; at (c) every filter is reachable from the `Filters` disclosure; at (d) every filter control is visible and operable where the desktop layout shows it.
- **Status region.** The sentences of §3 are asserted in the existing EU, US and reset journey.
- **Worst-case fixture.** `fixtures/worst/` (new: a README with worked values, `make.sql`, `dashboard.yaml`, `dashboard-de-DE.yaml`): a KPI of `1234567890123`; a `format: currency` KPI of `-1234.5`; a KPI whose SQL returns no row; a dimension whose values are `Benachrichtigungseinstellungen`, `王秀英`, `نور الهدى`, `🦊 Fox` and `J`; a `table` of one row with a 64-character unbreakable cell. The page is opened through a link that selects all five values. In every design at (a) to (d): no horizontal scroll; KPI values are complete and as the README works them (`1,234,567,890,123`, `-$1,234.50`, `–`; with `locale: de-DE`, `1.234.567.890.123` and `-1.234,50\u00a0$`, a no-break space before `$`); each of the five chips is fully visible and its remove button operable; every cell of the one-row table is readable in full, wrapped or through the cell's tooltip where AG Grid truncates it.

### 7. The detector in CI

- A CI job `detect` checks out with `persist-credentials: false`, installs Node and uv, runs `uv sync --locked`, builds `fixtures/hand/dashboard.yaml` with `uv run --locked featherbi build`, and runs `npx --yes impeccable@4.13.0 detect --sarif` on `src/featherbi/assets/app.css` and on the built HTML in one invocation, writing `impeccable.sarif`, which it uploads as an artifact.
- The job passes only when the detector exits 0 or 2 and `impeccable.sarif` parses as JSON. Any other exit (including 127, which the npm shim returns when it cannot start its engine) or a missing or invalid file fails it. Findings never fail it.
- `4.13.0` pins the top-level package only; its transitive dependencies resolve unlocked. The job uses no secret and the workflow's read-only token. A lockfile-pinned dev dependency is the alternative if the owner prefers it.
- Making findings blocking is a later owner decision. The job changes no repository permission and adds no runtime dependency.

### 8. Process and documents

- `AGENTS.md` gains this section, after "Shared rules (every session)" and before "Writing workers". `foreman init` generates a merge template rather than overwriting `AGENTS.md`; whoever merges a regenerated template keeps this section.

  ```markdown
  ## UI work (the built dashboard, the themes, the shell, the authoring playbook)

  - Dashboards are **Operate** surfaces: earned familiarity, standard controls, and a visual world that lends only type, palette, density and one signature move; the design still owns its layout (ADR 0004). Work in impeccable's Operate mode when it is installed; `../archive/research/2026-12-02-ui-design-skills-review.md` states the rules either way.
  - Rules come in tiers (ADR 0007). **Floor**, never waived: WCAG 2.2 A and AA, including a single-pointer path for every drag; one self-contained file; no horizontal scroll at 320 px or at doubled text; visible focus; reduced motion; no state by colour alone; tile order as configured within each group and in full on narrow screens. **Reflex**, waivable in the PR with guard evidence and a reason: soft-shadow card walls, equal tile sizes, bare KPIs, entrance animation, decorative colour, nested cards. **Finish**, answered in the PR, never blocking. The same Reflex waiver on three merged PRs is a house style: raise `needs:owner` to record it in `DESIGN.md` or an ADR.
  - A reviewer of a `ui` issue gets Appendix A of the review pasted into the brief, with the issue's criteria.
  - No marketing-page skill (Hallmark, taste-skill) directs a dashboard. The header line, the KPI tile, the `pie`, `donut` and `gauge` presets and the `pareto` second axis are deliberate (ADR 0007).
  ```

- `DESIGN.md` at the repository root records, for each of the four designs, its type voice, its palette discipline, its corners, its signature move and its motion character, then the Floor list and the deliberate decisions. About sixty lines; written with `impeccable document` or by hand; committed.
- `PRODUCT.md` is brought current: shell v2 with v3 planned (spec 0009); multi-value filters shipped (spec 0007); an "Accessibility & Inclusion" section (WCAG AA text contrast, spec 0003 r3; no horizontal scroll at 320 px and at doubled text; reduced motion).
- `README.md` ("17 chart presets"), both places in `skill/featherbi/SKILL.md` (the description and the presets paragraph) and `CHANGELOG.md` ("17 ECharts presets") say 21.
- The headers of spec 0006 and spec 0003 name this spec where it changes them.

## Non-goals

- The header line's format, the KPI tile, the `pie`, `donut` and `gauge` presets and the `pareto` second axis (ADR 0007 §2).
- Reordering tiles or a masonry layout to close a row.
- A compact chip group for many values of one dimension; decal patterns on charts; a new design or a re-dealt palette.
- A blocking detector gate; a lockfile entry for the detector.
- Committing `.foreman/AGENTS.template.md`, a generated merge template.
- Installing a design skill on a worker host.
- Rewriting the 21 examples beyond what CI needs, save the Acme palette of §5.

## Acceptance examples

1. **Playbook.** `references/presets.md` has the three columns for each of the 21 presets with the rows of §1, and every Fallback names `kpi`, `table` or `pivot`; `references/brainstorm.md` carries the `spark`, `compare`, lead-tile and KPI-count rules. The reviewer reads each row against §1 and confirms that every relative link in the two files resolves.
2. **Lone last tile.** `examples/sales-ecommerce` in each design at 1440×900: the last tile's left and right edges are within 1 px of its grid's left and right edges, the two tiles of the row before it share that row, and tiles keep config order. The same holds after resizing to 1024×768 and back, and in each tab of `fixtures/hand/sections.yaml` (`layout: tabs`). `fixtures/hand/acceptance.yaml`, whose last row has two `medium` tiles, keeps every pair of `medium` tiles sharing a row at 1440×900.
3. **Narrow screens.** Each design at 390×844 is unchanged (spec 0006 acceptance 3).
4. **Status region.** Hand fixture, any design, Chromium and Firefox: after load `getByRole("status")` is empty; after choosing `EU` it reads `Filters applied: region EU.`; after adding `US`, `Filters applied: region EU, US.`; after Reset, `Filters reset.`; after choosing `EU` again and removing that chip with its remove button, `Filters reset.`; opening a second tab with unchanged filters adds no sentence. A failing tile still shows a `role="alert"`.
5. **Motion.** Hand fixture, Chromium, the chart "Revenue by channel" (it has no `exclude`, so `EU` changes it), its canvas sampled on every animation frame from before its first paint: the first painted frame is the only frame before the click; after clicking `EU`, with `T` the first frame that differs from those before the click, the first sampled frame at or after `T` + 250 ms equals the frame at `T` + 1.5 s; with `prefers-reduced-motion: reduce` emulated, the old static chart remains visible while the query runs, the canvas still changes observably from the old result to the new result at `T`, and every frame at or after `T` is identical (no transition animation). This reduced-motion wording follows the [owner decision of 2026-12-03](https://github.com/legout/featherBI/issues/207#issuecomment-7374654553).
6. **Palette warning.** The Faded file of §5 builds and prints exactly that one warning sentence, and nothing for dark. The four built-in themes, a theme file without `palette` and the corrected Acme example print no warning (the existing test, extended).
7. **320 px and doubled text.** Each design with the hand fixture at 320×700 and at 1280×800 with a 32 px root font size: `scrollWidth` is at most the viewport; at 320 px every filter is reachable from the disclosure; at doubled text every filter control is visible and operable.
8. **Worst case.** `fixtures/worst` in each design at the four viewports of §6, opened by its link: no horizontal scroll; the KPI values and the `de-DE` variants as §6 works them; each of the five chips fully visible with an operable remove button; the one-row table readable in full.
9. **Detector.** CI has a `detect` job that uploads a `impeccable.sarif` that parses, passes on exit 0 or 2, and fails on any other exit or a missing or invalid file; `permissions` is unchanged.
10. **Shell v3.** With the shell v3 of spec 0009, examples 2, 3 and 4 hold. This is verified by the later of this spec's plan and #190; if v3 has not landed when this plan's final verification runs, that run reports this example as deferred to #190.
11. **Documents.** `AGENTS.md` carries the section of §8; `DESIGN.md` exists and names each design's type voice, corners, signature move and motion character; `PRODUCT.md` names shell v2 and multi-value filters; `README.md`, both places of `SKILL.md` and `CHANGELOG.md` say 21 presets.

## Capture checkpoint

- **Vocabulary:** add **status region** to `CONTEXT.md`: the page's single `role="status"` live region that announces filter rounds (spec 0011 §3).
- **Decisions:** [ADR 0007](../adr/0007-ui-craft-rules.md), revision 2, accepted with this spec; it amends ADR 0004 and the contrast warning of spec 0003.
- **Behavior:** this specification. It changes spec 0006 §3 and §4, extends spec 0003's contrast warning and adds two duties to the shell v3 of spec 0009.
- **Uncertainty:** none blocking. Open for the owner, later: a blocking detector; a lockfile entry for the detector in place of the top-level pin.
