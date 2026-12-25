# Spec 0022: Fluid chart interaction

Status: **approved**, revision 1 (owner, 2026-12-21: “ja passt”, full scope including comparison and PNG; design approval only). Follows [plan 0021](../plans/2026-12-21-0021-interactive-tables.md). Extends [spec 0013](2026-12-08-0013-selection-everywhere.md) §§2, 5–6 and [spec 0008](2026-11-30-0008-brush-and-zoom.md). Unchanged behavior follows those specs.

## Goal

A reader finds a spike, pans to compare it with another period, then moves a selection through the data without repeatedly redrawing it. Looking at data must not accidentally filter the dashboard.

## 1. Three kinds of state

- **Selection** is dashboard filter state. Chips, URL, exclusions, other tiles and Reset keep their existing semantics. The preview of an unfinished gesture is not a selection.
- **Viewport** is zoom and pan. Only the primary axis uses the existing `zoom=` link and `zoom.sync` group by axis kind. A secondary axis stays local. No filter change, SQL rerun or KPI refresh from navigation.
- **Inspection** is transient: pointer guides, legend isolation and colour-scale highlighting never enter links, filters or zoom history. Page Reset clears all three kinds of state. Clear selection does not reset zoom; Reset zoom does not clear selection.

## 2. Adjust an existing selection

On Cartesian ECharts and Vega-Lite plots with a supported range or rectangle tool, activating that tool displays handles on an existing, representable contiguous selection. Drag the interior to move it, an edge to resize one bound, or a corner to resize two. Start outside to replace it. Non-contiguous sets and lassos remain selectable as today, without handles. Never collapse a sparse set to its bounding interval.

Preview on the plot with readable endpoint labels. Move preserves width, clamps at the data boundary and uses existing category, day and numeric precision rules. Resize cannot invert the interval. Release commits both axes together once if changed. Escape, pointer cancellation or a second finger discards the preview before any pinch. A newer external filter change wins over a pending gesture. Never turn a completed drag into a mark click.

Offer **Edit selection** with labelled lower/upper values for each applicable axis, Apply and Cancel. Category endpoints use ordered labels. Reject invalid or reversed bounds inline without changing state. This is also the keyboard and single-pointer alternative to dragging.

Note, 2026-12-25 (owner decision): **Edit selection** (the form) moved from #422 to [#459](https://github.com/legout/featherBI/issues/459), dragging an existing selection (handles, move, resize, preview) to [#458](https://github.com/legout/featherBI/issues/458); #422 delivers the repairs of the gestures that already exist.

## 3. Navigate without filtering

On Cartesian plots with page-managed continuous zoom, add **Pan**, **Zoom in**, **Zoom out**, **Undo zoom** alongside existing tools. Only one drag tool is active. Pan moves the visible window on each zoomable axis without changing its span. Direction buttons move by a quarter window. Plus halves and minus doubles the span around the midpoint, clamped to the full extent. Disable unavailable actions. Keep plain wheel for page scroll, Ctrl/Cmd wheel for zoom, two fingers for pinch/pan and one finger for the active tool.

One completed pan, box, slider drag, pinch, preset or button action creates one undo step; wheel events separated by less than 300 ms form one step. No-op actions and sync echoes create none. Undo restores the previous window, including the initiating plot's local secondary axis. Share history for the linked primary axis by group and kind; never copy secondary bounds to peers. Reset zoom clears that history and restores full extent. A loaded link starts with empty history. Discard history when data domains change.

For time axes offer **7 days**, **30 days**, **90 days**, **All**, ending on the last available day, not today. Count calendar days inclusively and clip to available data. These are viewport shortcuts, not date filters. Where an ECharts overview slider already exists, show the full-series silhouette behind its viewport; do not add a second slider or override author options.

## 4. Compare and export

- On linked time or numeric Cartesian plots show a shared guide at the same primary data coordinate, not the same pixel fraction. Hide it on peers where out of view. Leave, blur or Escape clears it. Provide keyboard stepping through plotted coordinates. Never fabricate a peer value between samples.
- On page-managed ECharts legends double-click isolates one series; repeat restores the exact prior visibility set. Offer the same actions through labelled controls. Preserve ordinary single-click toggles. On continuous ECharts colour scales offer adjustable highlighting with numeric bounds and Reset; dim out-of-range marks without removing rows. Keep author-managed scales intact.
- **Download PNG** saves the current plot including axes, visible legend, zoom and committed selection, excluding controls, tooltips and hover guides. Render locally without a service. If export fails, show a localized error and leave the dashboard usable.

## 5. Boundaries

Use equivalent page controls for equivalent supported Vega-Lite and ECharts interactions, not duplicate native and page gestures. Preserve authored Vega selections, scale bindings and free ECharts `dataZoom`. Do not expose unsupported actions. Maps retain roam; no new map navigation, lasso editing, YAML, runtime dependency, shell change (`shell: 7`), URL format or table work. No assumption that native transformable brushes meet these semantics.

Keep one-file offline builds, all designs, English/German labels and ADR 0007 Floor. Controls must wrap or use accessible overflow at 320 px and doubled text. Show active tools by more than colour, expose pressed state for modes, maintain visible focus, restore focus on close and respect reduced motion. Provide button or form alternatives for every new drag.

## Acceptance examples

1. On days 1–10 with sales equal to day number, select days 3–5: KPI 12. Move to 5–7: preview still shows KPI 12, release changes it once to 18. Cancel a resize: KPI and hash stay unchanged. Applying 5–8 in the form yields 26. The source chart retains context.
2. On a scatter with points (1,1), (2,2), (3,3), (4,4), move the inclusive rectangle [1,2] × [1,2] to [2,3] × [2,3]. Only the middle two points match; no intermediate one-axis result. A second finger cancels the tentative move without a click.
3. Two synced plots span 0–100. Zoom in gives 25–75, pan right once gives 37.5–87.5, Undo returns both to 25–75. A local y change never reaches the peer or the link. Reload restores the primary window only; Undo is disabled. KPIs and query counts stay fixed.
4. A series ending 2026-12-10 shows Dec 4–10 for 7 days. A peer with a different width points to Dec 6 on both plots or hides its guide if outside the view. No filter chip appears.
5. With A and C visible and B hidden, isolate C then restore: only A and C are visible. Adjust colour bounds: row count is unchanged. Export offline and inspect a nonempty PNG with the current view and no hover overlay.
6. Repeat applicable flows on both engines, including authored bindings, keyboard only, touch cancellation, narrow and doubled-text layouts, German labels and offline Chromium/Firefox. No duplicate gesture, page overflow, console error or network dependency.

## Approved delivery order

Preview during drag and commit on release. Deliver §§2–3 first, then §4. Keep the existing renderer boundary. Validate native brush editing and Vega parity in a bounded browser probe before choosing internals. No new ADR unless the boundary or dependency policy changes.
