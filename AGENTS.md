# FeatherBI

## Project

- Repository: `legout/featherBI`. Default branch: `main`.
- Setup: `npm ci` and `uv sync --locked` (dev only; tests need Node >= 22, uv and the DuckDB CLI >= 2.0 on PATH). The builder is the Python CLI `uv run --locked featherbi`; Node is for tests and asset tools only.
- Python candidate checks: `npm run test:python` (node:test against the Python CLI).
- Focused local checks: `node --test tests/<file>.test.mjs` or `npx playwright test tests/<file>.spec.mjs --project=chromium`. Use Firefox locally only when the change or a specific failure hypothesis needs it.
- CI: the `CI` workflow — the detector (findings advisory, execution must succeed), Node and Python CLI tests, all Chromium Playwright tests in four shards, and a Firefox smoke run. Do not run the full suite locally.
- The `Docs` workflow builds the docs and gallery on matching PR paths; its Pages deploy runs on non-PR events, including `main` pushes and manual dispatch. An authorized merge includes its automatic Pages deploy; manual deployments still need specific authorization.
- Sources of truth: `project`, `CONTEXT.md`. Resolve conflicts that affect the outcome.

## Working approach

- A clear request to implement is enough. Deliver the simplest useful result, choose sensible dependencies and check the affected behavior. Plans, tickets and new tests only as needed.
- After substantial or completed work, weigh complexity and risk to decide whether to review. No automatic review.
- Local edits and commits of your own work are allowed within scope. Push and merge each require approval. Reuse scoped approvals. Protect work, data and secrets. Get explicit permission for releases, tags, deployments, destructive actions, extra costs and changes to repository settings or permissions.

## UI work (the built dashboard, the themes, the shell, the authoring playbook)

- Dashboards are **Operate** surfaces: earned familiarity, standard controls, and a visual world that lends only type, palette, density and one signature move; the design still owns its layout (ADR 0004). Impeccable's Operate mode is optional; `project/archive/research/2026-12-02-ui-design-skills-review.md` states the rules either way.
- Rules come in tiers (ADR 0007). **Floor**, never waived: WCAG 2.2 A and AA, including a single-pointer path for every drag; one self-contained file; no horizontal scroll at 320 px or at doubled text; visible focus; reduced motion; no state by colour alone; tile order as configured within each group and in full on narrow screens. **Reflex** and **Finish** are guidance, not approval steps. Review the built page against the relevant criteria when useful.
- No marketing-page skill (Hallmark, taste-skill) directs a dashboard. The header line, the KPI tile, the `pie`, `donut` and `gauge` presets and the `pareto` second axis are deliberate (ADR 0007).
