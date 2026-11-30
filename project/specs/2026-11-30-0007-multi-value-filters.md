# Spec 0007: multi-value filters

Status: **approved**, revision 1 (owner, 2026-11-30, "both specs are approved").
Changes: [spec 0001](2026-11-24-0001-featherbi-v1.md) §Filters (state, clicks, hash); [spec 0005](2026-11-26-0005-tables-locale-sections-shell.md) §6 shell contract (v1 → v2).
Architecture: [ADR 0003](../adr/0003-replaceable-page-shell.md) versioning rule (contract change bumps the version).
Contract: planning-contract v1.

## Goal

A recipient can filter one dimension to several values at once, for example two sensors or three categories, by chart click or by the filter control. Every tile, the chips, the copied link and Explore reflect the same set.

## Scope

### 1. Filter state

- Each dimension holds a **set** of values (spec 0001: at most one). An empty set means All.
- Applies to every declared dimension; there is no config key and no per-dimension opt-in.
- Values keep their original type and exact identity (including BIGINT digits and empty strings, as in specs 0001 and 0005).
- The date range is unchanged (one `from`/`to`).

### 2. SQL

- `{{filters:<table>}}` expands a dimension with one value to `col = $n` (as today) and with several values to `col IN ($n, $m, …)`, every value a bound parameter, in option order.
- `exclude` and multi-table dimensions behave as today.

### 3. Clicks

- **Plain click** keeps spec 0001 behavior: it replaces the dimension's set with the clicked value; a plain click on the only selected value clears it.
- **Ctrl+click or Cmd+click** toggles the clicked value in or out of the set without touching other values.
- A two-dimension element (heatmap cell): plain click replaces both sets with the cell's pair (clears both when it is the only selection); a modified click toggles the pair, i.e. each value in its own set.
- Applies to every click source: charts, pivot rows and SQL-table rows. Keyboard row activation (Enter) follows the same rule (Ctrl/Cmd+Enter toggles).
- On touch devices there is no modifier; several values are chosen in the filter control.

### 4. Selection highlight

- In a chart with `click` whose own dimension is in `exclude` (so it keeps showing every element), elements whose value is in the set keep full colour and the others are dimmed. With an empty set nothing is dimmed.
- Charts that do not exclude their dimension already show only the selected elements; no extra highlight.

### 5. Filter control (default shell, all four designs)

- Each dimension's control is a button showing **All**, the single value, the two values (`S1, S2`), or `<n> selected`.
- It opens a standard listbox popover with one checkbox per option, a search field when there are more than 10 options, and **Select all** / **Clear**. Keyboard: arrow keys move, Space toggles, Escape closes and returns focus to the button.
- Each selected value shows as its own chip; × removes that value only. Reset clears every set and restores the default date range (as today).
- On narrow screens the controls stay inside the `Filters` disclosure (spec 0006).

### 6. URL hash

- Format: one `<dim>=<value>` part **per selected value**, repeated, values in option order: `#sensor=S1&sensor=S2&date=…`.
- Parsing stays untrusted: each part is checked on its own; unknown dimensions and values are dropped, valid ones apply. Duplicate values collapse.
- Existing single-value links keep working unchanged.

### 7. Shell contract v2

- `manifest` becomes `{ shell: 2 }`; the build rejects `shell: 1` with an error naming the file and the supported version, and writes no output. The default shell and `tests/fixtures/plain-shell.js` move to v2.
- `view.filters({dims, from, to})`: `dims` is a name → **array** of selected values (empty array or missing = All), in option order.
- Actions: `dim(name, valuesArray)` replaces the set (empty array = All); new `toggle(name, value)` adds or removes one value. The single-value form `dim(name, valueOrNull)` is removed.
- Chart/table clicks stay inside the renderer; the shell is not involved in click modifiers.
- Spec 0008 (brush and range filters) adds ranges to the same shell v2; both ship as one breaking change.
- Everything else in §6 of spec 0005 is unchanged. `references/shell.md` documents v2 and the change from v1; the CHANGELOG notes the breaking change.

### 8. Explore

Explore opens with the current sets applied (same `IN` filter).

## Non-goals

- Range selection (brush) and numeric range filters: see spec 0008. Negation ("all except"), and OR across different dimensions (dimensions still combine with AND).
- Multiple date ranges.
- A per-dimension switch to keep single-value behavior.
- Keeping shell v1 working alongside v2.

## Acceptance examples

Fixture: the hand fixture (oracle values in its README) unless stated.

1. **Control.** Select EU and US in the region control: Revenue shows `$2,260.50`, the control reads `EU, US`, two chips show. Remove the US chip: `$850.00`, control `EU`. Hash after the first step: `#region=EU&region=US`.
2. **Toggle click.** Plain click on the EU bar → `$850.00`. Ctrl+click on the US bar → `$2,260.50`, two chips. Ctrl+click on EU again → `$1,410.50`, chip US only. Plain click on US (the only selection) → All, no chips.
3. **Two values of a dimension with more values.** The hand fixture's dimensions have only two values each, so this uses `examples/sensor-time-series` (sensors S1–S4): selecting S1 and S2 shows the reading count and average of those two sensors only, matching figures hand-derived from its generator rule.
4. **Highlight.** In a bar chart with `click: region` and `exclude: [region]`, after selecting EU the US bar is dimmed and EU is not; after clearing, neither is dimmed.
5. **Link.** Opening `#region=EU&region=US&region=XX&channel=Online` applies EU, US and Online and ignores XX, without console errors. Opening a pre-change link `#region=EU` applies EU.
6. **Heatmap pair.** Plain click on a heatmap cell sets both dimensions to that cell; Ctrl+click on a second cell adds its values to both sets.
7. **Tables and pivots.** Ctrl+click on a second row of a SQL table with `click` adds that value; same for a pivot row.
8. **Keyboard.** The control is operable by keyboard only (open, move, toggle, close); focus returns to the button.
9. **Shell v2.** The default and plain test shells build and pass examples 1 and 2; a `shell: 1` file stops the build with no output.
10. **All designs, both browsers.** Examples 1, 2 and 4 pass in Chromium and Firefox over `file://` for all four designs; example 1 also with `--offline`.

## Capture checkpoint

- **Vocabulary:** update **dimension** / filter state wording in `CONTEXT.md` to "a set of values".
- **Decision:** no new ADR; ADR 0003 already requires a version bump for a contract change. The breaking change to shell v2 is recorded here and in the CHANGELOG.
- **Behavior:** this spec; it supersedes the single-value rules in spec 0001 §Filters and the `dim` action and `filters` shape in spec 0005 §6.
- **Uncertainty:** none blocking.
