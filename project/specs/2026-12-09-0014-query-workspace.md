# Spec 0014: Query placement and keeping tiles in a tab

Status: **owner-approved behavior, revision 1** (2026-12-09). The owner chose YAML-configurable placement with a docked default and asked the authoring agent to ask when building a dashboard. The owner answered “ja” to the full contract: `query: dock`, `query: tab`, `query: false`, a non-modal narrow view, non-interactive CLI builds, and **Keep as tile** targeting the active dashboard tab. The owner [approved the written revision](https://github.com/legout/featherBI/pull/283#issuecomment-7559972360); [epic #286](https://github.com/legout/featherBI/issues/286) tracks execution.

Amends [spec 0012 §2](2026-12-05-0012-interactive-dashboards.md#2-the-query-panel) for Query placement and the save destination. It leaves [dashboard section navigation](2026-11-26-0005-tables-locale-sections-shell.md), [selection](2026-12-08-0013-selection-everywhere.md), and the [MVP scope](../adr/0008-mvp-scope-and-threat-model.md) intact. The invisible-chart regression in v0.4.0 is tracked separately in [#282](https://github.com/legout/featherBI/issues/282).

## 1. Placement

| YAML | Standard shell behavior |
|---|---|
| Omitted or `query: dock` | **Query** opens a closable side pane beside the dashboard when there is room. The dashboard and its filters remain operable. When there is not room, Query is a full-width view with a **Back** action to the dashboard. Neither view is a modal. |
| `query: tab` | **Query** opens a dedicated Query tab in the same page. This is a separate view, not a browser tab or a dashboard section. The **Dashboard** view switch returns to the last active dashboard section. |
| `query: false` | No Query launcher, host, or Query assets, as before. |

The build names `query` and the accepted values if the author gives a different value. On a new dashboard, the authoring skill asks about placement if the author has not already chosen it. Recommend dock, with tab and off as alternatives. An explicit config choice is not asked again. The CLI stays non-interactive; it does not invent an interview on subsequent builds.

The same editor and last successful result survive opening, closing, and switching between Query and Dashboard within a page. These actions do not change filters, their hash, the saved dashboard-section hash, or the query's existing rule for using filters. When Query closes, focus returns to its launcher or the **Dashboard** view switch. Keyboard users can reach the editor, controls, result, and return action, with visible focus. The narrow view works at 320 CSS pixels and with doubled text without horizontal page scroll; the result itself may scroll.

The shipped shell implements both placements. Existing custom shells declaring `shell: 4` still build and control their own presentation. `page.query` remains a boolean and the existing Query actions, host and phases remain compatible; any placement information exposed to a custom shell is additive. Standalone and offline HTML, query assets' lazy loading and existing query/chart/download behavior are unchanged.

## 2. Keep as tile

Only `featherbi serve` can write the author’s config. A static file, static HTTP server or BB gallery cannot write back. Preserve the existing preview’s same-Origin and same-config checks; configuring Query placement does not turn a share into a writable preview.

- With a top-level `tiles:` list, append to that list as before.
- With `layout: tabs`, append to the active Dashboard tab's section. In dock mode this is the tab active when **Keep as tile** is pressed, even if the draft query was opened from another section. In the separate Query tab, use the last active Dashboard tab, including one restored from its link. Query itself cannot receive tiles.
- The server validates that a tabbed save names an existing destination and that the candidate with the new tile builds. Invalid or missing tabbed destinations are not redirected to another section. With stacked sections there is no active tab and no automatic save destination in this revision.
- Preserve the existing saved forms: a table for the table view and free ECharts for the chart view, based on the last successful statement and the shown result. Preserve YAML comments and ordering. On success, the refreshed Dashboard shows the new tile in its destination without resetting the existing filters. On error, show the error in Query, leave the prior result usable and keep the original file byte-identical.

## Acceptance examples

1. **Dock and default.** Build a dashboard with no `query` key, open Query in a desktop browser, run the channel-revenue query and see Online 1,020.00 and Retail 1,240.50. The chart is visible, the filter controls and other dashboard tabs remain usable, and closing/reopening Query preserves the editor and result. Run the same journey with explicit `dock`. On a 320 px viewport use the full-width view and go back by keyboard, without horizontal page scroll or a modal.
2. **Dedicated tab, off and authoring.** With `query: tab`, start on the second Dashboard tab using a filtered link, enter Query, and return to the same filtered Dashboard tab. Query is not in the section list or in its hash. With `query: false`, an offline artifact contains no Query assets or launcher. Prove an invalid placement gets a usable build error and the authoring flow asks only when the choice is unspecified.
3. **Save table and chart.** In a local preview with two Dashboard tabs, open docked Query on Overview, switch to Detail, and keep a table. Only Detail gains the table; reopen in `query: tab` from the saved Detail link and keep a chart; the chart also lands in Detail. Verify the YAML and the rebuilt page, not just a success message. With an invalid destination or a tile that fails validation, the file is unchanged. Check the existing flat-config path still works.
4. **Static and shell compatibility.** The same example served as static HTTP can run and chart a query but explains why it cannot keep a tile. The current unmodified shell v4 example still builds. Retain the established 320 px, doubled-text, focus and reduced-motion requirements in [ADR 0007](../adr/0007-ui-craft-rules.md).

## Scope

No resizable/drag-to-dock layout, simultaneous Query views, creating or reordering dashboard sections, tab destination picker, saving to stacked sections, remote write API, runtime dependency, or theme/grid redesign. Demonstrate the two placements and section saving with a worked example, not a re-skin of every dashboard. This spec does not authorize publication or replacing the current gallery.

Capture: **Query placement** and **Dashboard tab** distinguish the Query view from a section and its save destination in [CONTEXT.md](../../CONTEXT.md). The configurable default and compatibility are behavioral choices in this spec; no new ADR. Planning contract v1, installed provenance unknown. Written review and decomposition are recorded in [Plan 0014](../plans/2026-12-09-0014-query-workspace.md); #282 was a separate prerequisite.
