# Spec 0018: Parameters, control tiles, values in text, shown SQL, page language

Status: **approved**, revision 1 (owner, 2026-12-15: "ja. freigabe"; the four points the draft fixed itself stand: parameters also in the filter panel, refuse off-step values, `de-*` share the German texts and languages without a table use English, the German texts are reviewed in the implementation). Owner requests: 2026-12-14 "C ja" (parameters and controls in featherBI, not only in custom tiles), "ja nimm in 0018 auf" (values in text and shown SQL in this spec), and the UI language by `locale` handed over from the featherbi-siemens session (owner option 1). Owner choices 2026-12-15: parameter types number and choice; a control tile shows parameters and filters and the filter panel keeps them too; values in text through named queries; shown SQL only where the config turns it on.
Builds on: [spec 0001](2026-11-24-0001-featherbi-v1.md) (filters, placeholders, the URL hash), [spec 0005](2026-11-26-0005-tables-locale-sections-shell.md) (`locale`, the shell), [spec 0007](2026-11-30-0007-multi-value-filters.md), [spec 0008](2026-11-30-0008-brush-and-zoom.md) (ranges), [spec 0012](2026-12-05-0012-interactive-dashboards.md) (Query, Download), [spec 0017](2026-12-14-0017-report-and-explorer-designs.md) (`report`, `explorer`).
Architecture: [ADR 0003](../adr/0003-replaceable-page-shell.md) decision 6: this spec changes the shell contract, so it is **`shell: 7`**; one version for all of §1–§5, so shell authors migrate once. Amends spec 0001's non-goal "a query language beyond DuckDB SQL with placeholders" by one placeholder kind (`{{param:…}}`), bound like every filter value.

## Goal

A featherBI page can take inputs that are not filters (a growth rate, a scenario) and feed them into its SQL; put those inputs, and filters, where they belong in the page; say figures in prose; show where a figure comes from; and speak the viewer's language. Still one HTML file, no server, nothing saved but the link.

## 1. Parameters

```yaml
params:
  growth:   { type: number, label: Growth [%], default: 5, min: 0, max: 20, step: 0.5 }
  scenario: { type: choice, label: Scenario, options: [base, best, worst], default: base }
```

- **Kinds.** `number`: `default` (required), optional `min`, `max`, `step` (> 0), `label`. `choice`: `options` (a non-empty list of distinct strings or numbers, one type), `default` (one of them, required), `label`. Names follow the dimension rule (`^[A-Za-z_][A-Za-z0-9_]{0,63}$`), share one namespace with `dims`, `ranges` and `date`, and the reserved names (`date`, `tab`, `zoom`) are refused.
- **In SQL.** `{{param:<name>}}` may stand wherever a value may stand in tile SQL, `compare`, `spark`, a custom tile's `queries`, a text tile's `values` (§3), and a Query statement. It is **always a bound parameter** (`$n`, as filter values are), never text spliced into the statement, so a parameter cannot change the statement's shape. A `number` binds as `DOUBLE`, a `choice` as its option's own type. An unknown name stops the build naming the tile and the placeholder.
- **Value.** The page starts at each `default`. A change re-runs every open tile whose SQL names that parameter, and no other. A number outside `min`/`max`, or off the `step` grid, is refused at its input (the input says so) and never reaches SQL; a `choice` value not in `options` is ignored.
- **Link.** A parameter that differs from its default is in the URL hash as `p.<name>=<value>` (numbers in their shortest exact form, choices by their text). Reset returns every parameter to its default together with the filters. A hash value that is invalid for its parameter is ignored (the default stays), like an invalid filter value today.
- **Not filters.** A parameter has no chip and does not count as an active filter; `exclude` does not apply to it. It is shown (§2) under its `label`, or its name without one.

## 2. Control tiles

```yaml
- type: control
  title: Assumptions            # optional
  controls: [growth, scenario, region, date]
  size: wide                    # optional, as any tile
```

- `controls` lists, in order, parameter names, dimension names, range names and `date`. Each appears as the same control the filter panel uses (a dimension's list with search, a range's two inputs, From/To), and a number parameter as a number input with its bounds (a slider beside it when both `min` and `max` are set), a choice as a select.
- **Both places.** The filter panel keeps every filter, also one a control tile shows; parameters appear in the filter panel too, under a "Parameters" heading, so a viewer finds every input in one place. Both controls of the same input show the same state and either changes it.
- A control tile runs no query, is never busy, has no toolbar and no Download. It takes part in the tile order and in `size` like any tile; on a narrow screen it stacks in config order (its inputs stay reachable without the filter disclosure).
- An unknown name, a name listed twice, or an empty `controls` stops the build naming the tile.

## 3. Values in text

```yaml
- type: text
  values:
    rev:  { sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency }
    grow: { sql: "SELECT {{param:growth}} AS value", format: { decimals: 1, unit: "%" } }
  markdown: "Revenue this period: **{{value:rev}}**, planned growth {{value:grow}}."
```

- `values` maps a name (the query-name rule of custom tiles) to `{ sql, format? }`. Each query returns one row with one column named `value`, exactly like a KPI's `sql`; `format` is a KPI's `format`. It runs under the page's filters and parameters, with the tile's `exclude`.
- `{{value:<name>}}` in `markdown` is replaced by the formatted value, as text (never as Markdown or HTML). Before the first result and while the tile is busy it shows `…`; a NULL shows `–`; a failing query shows the tile's error and leaves `–`.
- A name used in `markdown` but not in `values`, an unused `values` entry, a query with another shape: the build stops naming the tile and the name (the shape is checked against the snapshot like a KPI).
- A text tile without `values` is unchanged.

## 4. Shown SQL

```yaml
show_sql: true            # page-wide
tiles:
  - { type: kpi, title: Revenue, show_sql: false, sql: "…" }   # per tile, wins
```

- Off by default. `show_sql: true` on the page, or on a tile (which wins over the page), gives that tile a **SQL** entry in its toolbar next to Download. It opens a panel under the tile's title with the tile's statement as it last ran: the placeholders expanded to their predicates and parameters, with each bound value written in as a literal for reading (the statement that ran still bound them). The panel has a Copy button and closes with Escape or the entry again.
- For a text tile it lists each `values` query; for a custom tile each of its `queries`; a control tile has none.
- It shows only tile SQL, which runs in the browser and is already in the page; source SQL (read at build time) is never shown or shipped, except an openable source's `read` and `combine`, which the page already holds (spec 0015).

## 5. Page language

- `locale` now also picks the language of the page's own words, besides formats: the header status (Data as of, Period, Source, Opened), the filter panel (Filters, From, To, Reset, All, Select all, Clear, search placeholder, "No matching values", "Not in the link"), chips and their Remove names, Parameters, Query and its pane (Close, Back, Dashboard, Maximize, Restore, run and status lines), Download and its formats, the chart toolbar (Select range, Rectangle, Lasso, Zoom box, Reset zoom, Clear selection), section-rail and panel collapse controls, Open data, tile states (loading, no data, "Open data to see this tile", row counts and caps), the status-region sentences, and the renderer's error and contract messages shown on the page.
- featherBI ships **`en`** and **`de`** tables. The language is the `locale`'s language subtag (`de-AT` → `de`); a language without a table uses `en`. Without `locale` the page is English as today.
- `labels:` in `dashboard.yaml` overrides single texts by key (`labels: { reset: "Zurücksetzen" }`); the keys are documented in `references/config.md`. An unknown key stops the build naming it. A text with a count or a name uses `{n}` / `{name}` slots; a label that drops a required slot stops the build.
- Author text (titles, labels, notes, Markdown, option values) is never translated.
- **Shell.** `page.lang` (the BCP 47 tag the page uses) and `page.labels` (the resolved key → text map) are new in `page`; the renderer sends already-localized text in every `update`, `alert`, `data` and `remote` call, so a custom shell needs `page.labels` only for its own chrome.

## 6. Shell contract v7

Additive to v6 except the version line. New: `page.params` (`[{name, type, label, default, min, max, step, options}]`), `page.lang`, `page.labels`; `page.groups[].tiles[]` may have `type: "control"` with `controls: [{kind: "param"|"dim"|"range"|"date", name}]`, and `showSql: boolean`; `actions.param(name, value)` (validated like `actions.range`: an invalid value changes nothing); `view.filters({…, params})` carries the current parameter values; a tile handle gains an optional `sql` slot that the renderer fills when `showSql`. The builder rejects `shell: 6` naming v7 and the migration table in `references/shell.md`; the default shell, the plain test shell and `examples/shell-v6` (renamed `shell-v7`) move to v7.

## Non-goals

- Parameter types text, date and data-driven choices (owner choice 2026-12-15; each a later revision if needed).
- A "Calculate" button or deferred evaluation: inputs apply on change, as filters do.
- Parameters in source SQL (build time), parameter-dependent snapshots, parameters across pages.
- Conditional text, repeated sections, templated pages (the Evidence-style blocks) — a later spec if needed.
- Languages beyond `en` and `de` shipped in featherBI; right-to-left layout.
- Translating author content; a language switch in the page.

## Acceptance examples

All on the hand fixture (`fixtures/hand`, README values), built with the real CLI, opened over `file://`, Chrome and Firefox unless noted, 0 console errors.

1. **Number parameter.** `params: {growth: {type: number, default: 10, min: 0, max: 50, step: 5}}` and a KPI `SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) AS value FROM sales WHERE {{filters:sales}}`: shows `$2,486.55` (2,260.50 × 1.1); setting growth to 20 shows `$2,712.60` and the hash `#p.growth=20`; a KPI without the placeholder does not re-run (its query count stays); Reset shows `$2,486.55` and an empty hash. Typing 7 (off the step grid) or 60 (above max) is refused at the input with a message and the KPI keeps its value. Opening the link `#p.growth=20&region=EU` shows EU revenue 850.00 × 1.2 = `$1,020.00`.
2. **Choice parameter.** `scenario: {type: choice, options: [base, best], default: base}` and a KPI `SELECT SUM(revenue) * CASE {{param:scenario}} WHEN 'best' THEN 1.5 ELSE 1 END AS value …`: base `$2,260.50`, best `$3,390.75`; a hash `#p.scenario=worst` is ignored (base).
3. **Binding.** A choice option `x'; DROP TABLE sales; --` is bound as a value: the KPI query runs with it as a string and returns its normal result; no table is changed (a second KPI over `sales` still shows `$2,260.50`).
4. **Control tile.** `{type: control, controls: [growth, region]}` placed between two charts: the growth input and the region list appear there, in that order; changing region there updates the filter panel's region control, the chips and the hash, and the reverse; at 390 px the control tile stacks in config order and its inputs work without opening the filter disclosure. Validation: `controls: [nope]`, `controls: [region, region]`, `controls: []` each stop the build naming the tile.
5. **Values in text.** A text tile with `values: {rev: {sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency}}` and `markdown: "Revenue: **{{value:rev}}**."` reads `Revenue: $2,260.50.` (bold value); EU gives `$850.00`; a value whose SQL returns NULL shows `–`; a `markdown` with `{{value:missing}}`, an unused `values` entry and a query returning two columns each stop the build naming the tile and the name. A value whose text is `**x**` is shown literally, not bold.
6. **Shown SQL.** Without `show_sql` no tile has a SQL entry. With `show_sql: true` the Revenue KPI's SQL entry shows `SELECT SUM(revenue) AS value FROM sales WHERE "region" = 'EU'` after the EU filter (the predicate as expanded, the value written in), Copy puts that text on the clipboard, Escape closes it and returns focus to the entry; a tile with `show_sql: false` under a page `show_sql: true` has none; a text tile lists each `values` query.
7. **Language.** `locale: de-DE`: the filter panel reads Filter, Von, Bis, Zurücksetzen, Alle; the header status Stand, Zeitraum; the chart toolbar and Download in German; a filter round's status sentence in German; numbers `2.260,50 $`. `locale: de-AT` uses the same German texts. `locale: fr-FR` keeps English texts with French formats. `labels: {reset: "Alles zurücksetzen"}` changes that one button. `labels: {nope: "x"}` and a label dropping a required `{n}` slot each stop the build naming the key. At 320 px with doubled text, the German page has no horizontal scroll in every design (German words are longer).
8. **Shell v7.** A `shell: 6` file stops the build naming v7; the plain test shell at v7 receives `page.params`, `page.lang`, `page.labels`, shows a control tile through its handle, and `actions.param` with an invalid value changes nothing.
9. **Offline.** Examples 1, 4 and 7 built with `--offline` pass with every non-`file:` request blocked.
10. **Unchanged without the new keys.** The hand fixture without `params`, `show_sql`, `labels` and `locale` renders the same page as before (spec 0005 acceptance 1's definition), apart from the shell contract version.

## Capture checkpoint

- **Vocabulary:** add **Parameter** (a named page input that is not a filter, bound into SQL by `{{param:…}}`), **Control tile**, **Value (in text)**, **Shown SQL**, **Page language** and **Label** to `CONTEXT.md`; extend **Shell** with v7.
- **Decision:** ADR 0003 decision 6 (version bump) applies; no new ADR. The amendment to spec 0001's non-goal is recorded here.
- **Docs:** `references/config.md` (`params`, `control`, `values`, `show_sql`, `labels`, the label keys, `locale`), `references/shell.md` (v7 and its migration table), `references/brainstorm.md` (when to offer parameters), CHANGELOG.
- **Uncertainty:** the exact German texts are proposed in the implementation and reviewed by the owner; the label-key list is fixed in the plan from the full inventory of the renderer's and the default shell's texts. Whether `step` refusal should snap instead of refuse is a detail for review of example 1.
- **Plan:** the work is large; it gets a plan (`project/plans/2026-12-15-0018-…`) that splits it into issues, likely: parameters and `{{param}}` in build and renderer; control tile; values in text; shown SQL; language tables and `labels`; shell v7 migration (default, plain and example shells, `references/shell.md`). featherbi-siemens moves its iX shell to v7 after release.
