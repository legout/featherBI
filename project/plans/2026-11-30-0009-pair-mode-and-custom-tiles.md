# Plan 0009: Pair Mode and custom tiles

Status: **approved for planning and issue creation** by the owner on 2026-12-02 ("ja" to the P0–P5 plan and issue-creation request); not approved for execution. Source: [spec 0009 revision 1](../specs/2026-11-30-0009-pair-mode-and-custom-tiles.md), approved by the owner as a planning basis, and [ADR 0005](../adr/0005-custom-tiles-and-pair-mode.md), architectural direction accepted. The owner selected the [spec 0010](../specs/2026-12-01-0010-standalone-python-builder.md) Python-builder cutover **first**. This plan does not authorize implementation, integration, dependencies, release or publication.

**Readiness:** installed-wheel verification [#186](https://github.com/legout/featherBI/issues/186) is not complete. P0 is a bounded investigation and contract-resolution gate; P1–P4 must not start until P0's findings are reconciled into spec 0009, the owner approves any material amendment, and post-cutover interfaces and paths are confirmed. If those prerequisites change the tasks, revise this plan before dispatch. Research evidence alone is not an implementation grant.

Capture checkpoint: `CONTEXT.md` records planned Pair Mode, custom tile and local-undo terminology and distinguishes current shell v2 from planned v3; ADR 0005 records the decision. Behavior and remaining uncertainty are in spec 0009. Planning contract v1; installed provenance unknown.

## Goal and constraints

A source-based local pair session previews successful builds and supplies recovery copies without automatically overwriting sources. A custom tile works independently of Pair Mode, with named SQL results, validated two-way filters, shell v3 and portable offline packaging. Trusted custom JavaScript is **not** sandboxed. The produced HTML does not depend on the pair process. Editing standalone HTML without sources and expanding the existing remote snapshot contract are out of scope.

The Python package paths in the issues derive from approved plan 0010, not yet integrated code. Verify them against #186's actual integrated SHA at dispatch; if different, amend the plan and issues rather than creating a second builder. No new runtime dependency without owner approval; no Node prerequisite for the installed builder. The required project CI applies to implementation PRs.

## Canonical task bodies and dependencies

The linked issues own the task acceptance criteria, expected touches and focused validation. The originally approved detailed task text is retained at [commit `5834697`](https://github.com/legout/featherBI/blob/5834697/project/plans/2026-11-30-0009-pair-mode-and-custom-tiles.md); the issues carry that content forward. No issue is `status:ready` merely because this plan is approved.

| Task | Issue | Lane | Depends on |
|---|---|---|---|
| P0: resolve Python asset and integration contracts | [#189](https://github.com/legout/featherBI/issues/189) | spike | #186; owner contract gate before P1 |
| P1: standalone custom tile and shell v3 | [#190](https://github.com/legout/featherBI/issues/190) | deep, UI | #189 |
| P2: offline custom assets | [#191](https://github.com/legout/featherBI/issues/191) | deep | #190 |
| P3: local pair preview | [#192](https://github.com/legout/featherBI/issues/192) | deep, UI | #191 |
| P4: session recovery copies | [#193](https://github.com/legout/featherBI/issues/193) | deep | #192 |
| P5: integrated verification (verify-only) | [#194](https://github.com/legout/featherBI/issues/194) | deep | #189–#193 |

## Acceptance coverage

| Spec 0009 | Task |
|---|---|
| asset/integration feasibility and remaining contract | #189 |
| custom tile, named results, filter actions, error attribution and shell v3; 5, 6, 8, 10 | #190 |
| static assets, explicit lookup, offline packaging and failure; 7 | #191 |
| local preview, snapshot freshness, state retention, loopback boundary; 1–3, 9 | #192 |
| session recovery copies, multiple steps and no automatic overwrite; 4 | #193 |
| integrated CLI/browser journeys and limitations; 1–10 | #194 |

P5 reuses still-applicable CI and focused evidence instead of rerunning equivalent checks for a final label. It checks the real installed Python CLI, browser and filesystem against the acceptance examples; physical touch and arbitrary network-free behavior of trusted custom code are not implied. No `verify-*` recipe was found in the pre-cutover checkout; do not create one without a separate request.
