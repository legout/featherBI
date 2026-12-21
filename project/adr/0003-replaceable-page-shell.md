# ADR 0003: Replaceable page shell

Status: **accepted** (owner, 2026-11-26), together with [spec 0005](../specs/2026-11-26-0005-tables-locale-sections-shell.md) r2. Amends [ADR 0001](0001-dashboard-stack.md): "one generic renderer" becomes one generic renderer plus a replaceable shell for the page chrome; the rest of ADR 0001 stands.

## Context

ADR 0001 fixes one generic renderer with DaisyUI 5 markup. Spec 0003 lets an author change colours, palette, radius, font and logo, but not the components: layout and markup changes are a non-goal there.

The owner plans a derived edition, maintained outside this repository, that renders the same dashboards with another Web Components library. Forking the renderer for that would mean every fix to engine start, filters, charts, tables and the build has to be ported by hand, and the fork would drift within weeks.

## Decision

1. **Split the renderer in two.**
   - **Renderer** (unchanged ownership): engine adapter, snapshot loading, filter state and URL hash, latest state wins, tile SQL, chart option building, ECharts and AG Grid instances.
   - **Shell** (new module, `assets/shell.js`): everything that creates page chrome — header, header line, theme toggle, filter bar, chips, Reset, sections or tabs, tile cards with their busy and error states, KPI card, Explore dialog.
2. **The renderer talks to the shell only through a versioned contract** (`shell: 1`, documented in `references/shell.md`): the renderer calls shell functions with plain data and DOM elements, and the shell reports user actions back through callbacks. The renderer never queries shell markup by selector.
3. **The default shell renders today's DaisyUI markup**; with it, every existing dashboard renders the same page (spec 0005 acceptance 1: same embedded data and CSS, same accessibility tree after load).
4. **A shell is chosen per installation, not per dashboard:** `build --shell <file>`. `dashboard.yaml` has no shell key, so one config builds with any shell.
5. **Only the default shell ships in this repository.** Derived editions keep their shells, and any company or brand assets, in their own repositories.
6. **A contract change bumps the version.** The build rejects a shell whose declared version it does not support.

### Amendment (owner, 2026-12-01, issue #171): `page.defaultDates` stays in `shell: 2`

Decision 6 stands. One scoped exception: the read-only `page.defaultDates` and the date chip it serves ([spec 0008](../specs/2026-11-30-0008-brush-and-zoom.md) §5, §6) join the shell v2 change of specs 0007 and 0008 instead of becoming `shell: 3`. The reasons are specific to this case: shell v2 is unpublished, no release happened between its changes, and the member is additive (a v2 shell that ignores it still builds and runs, without a date chip). This is no general waiver: any other contract change, and any change after shell v2 is released, bumps the version.

### Amendment (owner, 2026-12-05, spec 0012): the shell contract becomes `shell: 4`

Decision 6 applies. The query panel replaces Explore: `page.exploreTable`, `exploreHost`, `view.explore(phase)` and `actions.openExplore`/`closeExplore` leave the contract; a panel host, `actions.openQuery()`/`closeQuery()` and a toolbar slot for a tile's buttons (the download of spec 0012) come. The builder requires `shell: 4` and rejects v3 with a message that names the migration; the default shell, the test shell and the shell example move to v4. `customTile: 1` is independent of the shell version and stays.

## Alternatives considered

- **Fork the renderer per edition:** rejected; every core change has to be ported by hand.
- **CSS-only theming (spec 0003) for derived editions:** not enough when the edition must use another component library.
- **A `shell:` key in `dashboard.yaml`:** rejected; a config would then depend on files that exist only in one installation.
- **Swap only the CSS framework (DaisyUI) at build time:** rejected; components such as selects, tabs and dialogs differ in markup and behaviour, not just in class names.

## Consequences

- The renderer gets a seam and some indirection; markup moves into `shell.js`. The default page must not change (spec 0005 acceptance 1 compares the rendered page, not the HTML bytes, because the renderer itself is embedded).
- The shell contract becomes a public interface; changes need a version bump and a note in the CHANGELOG.
- A derived shell is responsible for its own accessibility, `file://` and `--offline` behaviour; this repository tests only the default shell and a minimal test shell.
- Charts and tables keep ECharts and `@tanstack/table-core` (amended by [ADR 0011](0011-unified-duckdb-tables-on-tanstack-table-core.md); formerly AG Grid, then Tabulator in ADR 0009) in every shell, so their theming stays in the renderer's `chartTheme()` and table tokens.
