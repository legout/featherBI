# ADR 0005: Source-based custom tiles and local Pair Mode

Status: **accepted as an architectural direction** (owner, 2026-12-02, “ja. freigabe” to the reviewed spec and ADR). Amends decisions 3 and 7 of [ADR 0001](0001-dashboard-stack.md), not its snapshot and engine decisions. Implementation and release require their own gates. Behavior belongs to [spec 0009](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md).

## Context

Built-in presets make dashboards repeatable and easy to author, but cannot express every desired visualization. The owner also wants to work with an agent while watching a local browser preview. Editing the generated HTML alone would lose changes on the next build and cannot reliably recover the original source project.

## Decision

- Retain the config-to-build-to-dashboard workflow. A custom tile is declared in `dashboard.yaml`, with its code in a separate source file included at build time. Built-in presets remain the default; custom tiles are an explicit escape hatch and can be used without Pair Mode.
- Custom tile code runs as trusted code in the dashboard recipient's browser, not in a security sandbox. A versioned integration contract, with core-validated filter actions, decouples tiles from renderer internals but does not limit browser privileges.
- The owner chose shell v3 for every dashboard, rather than maintaining v2 alongside v3, when custom tiles are introduced. The new builder rejects v2 shells, including for dashboards without custom tiles; shell authors must migrate. This follows ADR 0003's version-bump rule.
- Pair Mode edits the dashboard sources locally and publishes successful builds to a local automatically refreshing preview. It provides local recovery copies without a Git dependency or automatically overwriting source files; the exported dashboard has no dependency on the preview process.
- The owner chose the spec 0010 Python-builder cutover first, followed by Pair Mode and custom tiles on that one builder. This avoids maintaining two builder implementations; the existing spec 0010 feasibility and release gates still apply.
- Offline exports embed required resources, discovered automatically where possible and explicitly supplied when discovery cannot resolve them. Arbitrary JavaScript may still contain undiscovered runtime network access, so a blocked-network journey is evidence for exercised paths, not a static proof for every possible execution.

## Alternatives

- **Only expand ECharts options:** preserves a narrower stack, but cannot satisfy arbitrary forms and interactions.
- **Edit generated HTML:** can change one artifact but breaks source-based repeatability and subsequent rebuilds.
- **Sandbox arbitrary custom code:** could reduce privileges but imposes additional integration and portability constraints; it is not claimed by this proposal. Its feasibility and trade-offs remain a future decision if isolation becomes a requirement.

## Consequences

ECharts remains the built-in chart library, not the only permitted visualization. Agents may write rendering code for explicitly declared custom tiles. Builds must resolve declared source and asset inputs; runtime code and third-party dependencies are a trust and maintenance responsibility. Deterministic build inputs do not guarantee deterministic behavior of arbitrary code at runtime. The existing snapshot architecture and shell ownership remain unless separately amended.
