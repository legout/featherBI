# Plan 0022: Fluid chart interaction

Status: **approved**, revision 1 (owner, 2026-12-21: “freigabe”, including ticket publication, commit and push). Source: [Spec 0022 r1](../specs/2026-12-21-0022-fluid-chart-interaction.md), approved by owner 2026-12-21 (“ja passt”). Contract: `planning-contract` v1, local skill.

## Shared gates

Start after [table verification #420](https://github.com/legout/featherBI/issues/420) and publication of approved sources on main. Sequence C0 → C1 → C2 → C3 → C4 → C5 → C6 → V. One writer at a time: C1–C6 share `src/featherbi/assets/renderer.js` (brushSelection/applyBrush, zoomLink, mountVega), `src/featherbi/assets/labels.json` and, for styles, `tools/app.css` → `src/featherbi/assets/app.css`. No changes to `shell: 7`, public config, hash syntax or dependencies. Existing Selection and Zoom terms stand; clarify viewport under Zoom in C2 and transient inspection in C4 in `CONTEXT.md`. No ADR needed within this boundary. Escalate any required departure before implementation.

Each UI slice includes its applicable §5 constraints and acceptance 6, EN/DE labels, keyboard and single-pointer alternatives. Run `node --test tests/labels.test.mjs` for label changes and `npm run build:css` for style changes. Browser checks below use `npx playwright test tests/<name>.spec.mjs --project=chromium` with each named file. Preserve CI and fresh ADR 0007 UI review; deep behavior changes require independent red → green evidence. No local full suite.

## Canonical GitHub tasks

Issues own scope, checks and dependencies. Phase 1 covers selection and navigation; phase 2 covers comparison and export. V verifies the integrated result without edits.

| Phase | Task | Depends on | Acceptance examples |
| --- | --- | --- | --- |
| 1 | [C0 · Browser feasibility (#421)](https://github.com/legout/featherBI/issues/421) | #420 | Feasibility for 1–3 |
| 1 | [C1 · Editable selections (#422)](https://github.com/legout/featherBI/issues/422) | #421 | 1, 2, 6 |
| 1 | [C2 · Pan, zoom controls and history (#423)](https://github.com/legout/featherBI/issues/423) | #422 | 3, 6 |
| 1 | [C3 · Calendar shortcuts and slider overview (#424)](https://github.com/legout/featherBI/issues/424) | #423 | 4, 6 |
| 2 | [C4 · Linked guides (#425)](https://github.com/legout/featherBI/issues/425) | #424 | 4, 6 |
| 2 | [C5 · Legend and colour inspection (#426)](https://github.com/legout/featherBI/issues/426) | #425 | 5, 6 |
| 2 | [C6 · Local PNG export (#427)](https://github.com/legout/featherBI/issues/427) | #426 | 5, 6 |
| Verification | [V · Integrated verification (#428)](https://github.com/legout/featherBI/issues/428) | #427 | 1–6 |

Note, 2026-12-25 (owner decision): the **Edit selection** form moved from C1 (#422) to [#459](https://github.com/legout/featherBI/issues/459), dragging an existing selection to [#458](https://github.com/legout/featherBI/issues/458); C1 (#422) delivers the repairs of the gestures that already exist.

Note, 2026-12-26 (owner decision, C3 #424): the time-axis shortcuts **7 days**, **30 days**, **90 days** and **All** live inside the existing **Zoom** panel only, on charts whose linked axis holds dates; they are not always visible in the toolbar. A shortcut that would change nothing is disabled like the panel's other buttons; one that is longer than the data shows the whole axis. On a daily category axis the window begins on the first day inside it that has a row.

Note, 2026-12-27 (owner decision, C4 #425): the linked guide follows the seven points of [the proposal on #425](https://github.com/legout/featherBI/issues/425#issuecomment-8125595751), approved as written (option A). It is shown by mouse or pen hover and by keyboard; no new touch gesture is added and a tap keeps its meaning. Charts whose linked axis is a date or number axis get it on both engines, authored `dataZoom` and authored Vega scale bindings included; `zoom: false` charts, bars on plain categories, maps and tables get none. A peer places the line with its own scale at the same value, hides it outside its view, never snaps to a neighbouring sample and shows the coordinate only, no value. Each such plot is one tab stop with slider keys (arrows, Home, End) that steps through the plotted coordinates in view and never moves the window. The hovered ECharts chart keeps its own axis line and tooltip and gets no second line. The pointer leaving, a press, window blur, focus leaving, Escape, a repaint and page Reset clear it; nothing enters the hash, filters, selection or zoom history.

Note, 2026-12-28 (C5 #426): an **Inspect** popover offers one isolation toggle per ECharts legend entry and, for preset-generated continuous colour scales only, inclusive numeric bounds with Apply and Reset. Double-click uses the same isolation toggle. Isolation snapshots the exact prior visibility; choosing another entry keeps that snapshot, repeating the isolated entry restores it, and page Reset restores it too. Bound legends defer an ordinary filter click briefly so a double-click never filters. An author-supplied `visualMap` gets no page controls and is not changed. The owner explicitly approved option A: **Inspect** includes bound and custom-styled legends while preserving author interactions.

Note, 2026-12-28 (owner decision, C5 #426 recheck): only an unmodified legend double-click isolates. On bound legends Ctrl/Cmd/Shift clicks are filter-only, including rapid pairs; an earlier independent plain pick settles before a newer modified pick, Shift adds without toggling off, and Alt keeps its existing local-hide behavior. A modified legend double-click neither isolates nor resets zoom.
