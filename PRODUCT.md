# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Mixed recipients of generated dashboards: business users who need to understand the current situation quickly, and analysts who filter, compare and explore. Dashboard authors create the dashboards from local or remote data with the featherBI command-line builder (a Python package), directly, in CI, or through an agent skill that runs the same CLI.

## Product Purpose

featherBI turns a dashboard description into deterministic standalone BI dashboards. Recipients should first grasp the state of the data quickly, then narrow it with filters and cross-filters, and explore further only when needed.

## Positioning

featherBI produces an interactive dashboard as one self-contained HTML artifact, opened by double-click or offline, without a server or dashboard service.

## Operating Context

Recipients open generated files from local storage or shared links in a desktop browser; dashboards must also remain usable on smaller screens. Snapshot data is embedded or fetched from configured remote storage.

## Capabilities and Constraints

- Single-file HTML output is a hard product constraint; standalone and offline modes must remain usable.
- Tiles cover KPIs, ECharts presets, pivot tables, source and SQL tables, text, sections and tabs.
- Filters are shared across tiles and are reflected in the URL hash. Multi-value filters are shipped ([spec 0007](project/specs/2026-11-30-0007-multi-value-filters.md)): a dimension filters by a set of values, chosen in the filter control, by a chart click or through a copied link.
- Page chrome is provided through the versioned shell contract, today v2; shell v3 is planned for every dashboard ([spec 0009](project/specs/2026-11-30-0009-pair-mode-and-custom-tiles.md)).

## Accessibility & Inclusion

- The default colours meet WCAG AA text contrast (4.5:1), and the build warns when a theme's text pair falls below ([spec 0003](project/specs/2026-11-26-0003-themes.md) r3).
- No design scrolls horizontally at 320 px wide or at doubled text.
- Nothing animates under `prefers-reduced-motion: reduce`; charts draw still and update within 250 ms (spec 0011 §4).

## Evidence on Hand

Repository fixtures and examples under `fixtures/` and `examples/` provide synthetic demonstration data. No customer testimonials, benchmarks or production deployments are documented.

## Product Principles

- Make the current situation understandable before inviting exploration.
- Keep every dashboard portable as one file.
- Preserve trustworthy filter state and copied links.
- Use exploration depth only when a recipient needs it.
