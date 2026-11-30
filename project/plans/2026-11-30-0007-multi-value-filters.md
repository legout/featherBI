# Plan 0007: multi-value filters

Status: **approved** by the owner on 2026-11-30 ("erstelle die issues entsprechend"). Source: [spec 0007 revision 1](../specs/2026-11-30-0007-multi-value-filters.md), approved by the owner on 2026-11-30, whole spec.
Architecture: [ADR 0003](../adr/0003-replaceable-page-shell.md) (contract change bumps the version), [ADR 0004](../adr/0004-built-in-dashboard-designs.md) (four built-in designs).
Contract: planning-contract v1. Installed provenance: unknown.
Capture checkpoint: CONTEXT.md wording of dimension/filter state as a set (M1); no new ADR; no blocking uncertainty.

## Goal

Spec 0007 acceptance 1–10 hold: every dimension filters by a set of values, chosen by a checkbox control or Ctrl/Cmd+click, reflected in chips, SQL, link and Explore, through shell v2.

## Constraints for sequencing

- **`assets/renderer.js` and `assets/shell.js` are shared write targets** with #162 (date x axis) and plan 0008. Order: #162 → M1 → M2 → plan 0008 B1–B3. No two run at once.
- **Shell v2 is one breaking change shared with spec 0008.** M1 introduces `shell: 2` with sets; plan 0008 B1 adds ranges to the same v2 before any release. No npm/GitHub release between M1 and plan 0008's last task (releases need the owner anyway).
- **The URL hash is untrusted input** (spec 0001): M1 carries a reviewer for `parseHash`.
- **Same-page check:** configs without filters selected render as before except the deliberate control change (button + popover instead of `<select>`); M1 records that as its deliberate difference; `#dashboard` JSON stays byte-identical.

## Requirement → task map

| Spec 0007 | Task |
|---|---|
| §1 state, §2 SQL `IN`, §3 plain/Ctrl click for charts, §5 control + chips, §6 hash, §7 shell v2, §8 Explore; acceptance 1, 2, 5, 8, 9 | M1 |
| §3 pivot and SQL-table rows incl. Enter, heatmap pair; §4 highlight; acceptance 3, 4, 6, 7 | M2 |
| Acceptance 1–10 on integrated main, all designs, both browsers, offline | M3 |

## Tasks

### M1: Sets, shell v2 and the checkbox filter control

- **Files:** `skill/featherbi/scripts/lib/filters.mjs` (state sets; `expand` → `=` for one, `IN (…)` for several, bound parameters in option order; `serializeHash`/`parseHash` with repeated keys, untrusted, duplicates collapse), `skill/featherbi/assets/renderer.js` (state as sets; chart click plain = replace/clear-if-only, Ctrl/Cmd = toggle; shell v2 actions `dim(name, values[])`, `toggle(name, value)`; `filters({dims: arrays, …})`; Explore with `IN`), `skill/featherbi/assets/shell.js` (all four designs: checkbox listbox popover control with summary label, search > 10 options, Select all/Clear, keyboard; one chip per value; manifest `shell: 2`), `skill/featherbi/assets/app.css` (rebuilt), `skill/featherbi/scripts/featherbi.mjs` (reject `shell: 1` naming file and supported version, no output), `tests/fixtures/plain-shell.js` (v2), `skill/featherbi/references/shell.md`, `references/config.md`, `CONTEXT.md`, `CHANGELOG.md`, tests: `tests/filters.test.mjs` (expand/hash), new or extended browser spec for acceptance 1, 2, 5, 8, 9, `tests/shell.spec.mjs`, `tests/same-page.spec.mjs`.
- **Validation (high risk: public contract + untrusted hash):** `new-test`, test-first. Oracles: hand README (EU 850.00, US 1,410.50, total 2,260.50). Hash cases from spec acceptance 5. Reviewer on `parseHash`, SQL expansion and the v2 contract. Focused: `node --test tests/filters.test.mjs tests/validate.test.mjs && npx playwright test tests/filters-multi.spec.mjs tests/shell.spec.mjs tests/same-page.spec.mjs --workers=1`.
- **Done:** green; review pass; CI green.

### M2: Row clicks, heatmap pairs and selection highlight

- **Prerequisite:** M1.
- **Files:** `skill/featherbi/assets/renderer.js` (pivot and SQL-table row Ctrl/Cmd+click and Ctrl/Cmd+Enter toggle; heatmap pair toggle; highlight: dim unselected elements in charts that exclude their own click dimension), tests extending M1's browser spec; `examples/sensor-time-series` README figures for S1+S2 if missing.
- **Validation (normal risk):** `new-test`, test-first. Oracles: spec acceptance 3 (sensor S1+S2 hand-derived from the generator), 4, 6, 7. Focused: `npx playwright test tests/filters-multi.spec.mjs --workers=1`.
- **Done:** green; CI green.

### M3: Final verification (verify-only)

- **Prerequisite:** M1, M2.
- **Journeys:** spec 0007 acceptance 1–10 on integrated main, Chromium and Firefox, `file://`, all four designs; acceptance 1 also `--offline` with the network blocked. Reuse exact-SHA CI where its assertions cover an item.
- **Done:** report on the epic; no PR.
