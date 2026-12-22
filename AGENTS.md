# Agent software factory

One **foreman** agent session runs this project. It triages GitHub issues, routes each one to a lane, starts **worker** agent sessions on its host (Herdr, Paseo, BB, or Orca), checks their results, and merges the work. The foreman follows the `foreman` skill. Workers follow the shared rules below and the section for their role.

## Project

- Repository: `legout/featherBI`. Default branch: `main`.
- Setup: `npm ci` and `uv sync --locked` (dev only; tests need Node >= 22, uv and the DuckDB CLI >= 2.0 on PATH). The builder is the Python CLI `uv run --locked featherbi`; Node is for tests and asset tools only.
- Python candidate checks: `npm run test:python` (node:test against the Python CLI).
- Focused local checks: `node --test tests/<file>.test.mjs` or `npx playwright test tests/<file>.spec.mjs --project=chromium`. Use Firefox locally only when the change or a specific failure hypothesis needs it. Run the full suite on GitHub, not locally.
- Full gate (CI): the `CI` workflow — the detector (findings advisory, execution must succeed), Node and Python CLI tests, all Chromium Playwright tests in four shards, and a Firefox smoke run. Workers do not run the full suite locally.
- The `Docs` workflow builds the docs and gallery on matching PR paths; its Pages deploy runs on non-PR events, including `main` pushes and manual dispatch. Deployment authority is defined below.
- Sources of truth: `project`, `CONTEXT.md`. If they conflict with each other or with an issue, stop and ask the foreman.

## Authority (owner grant)

The foreman may do the following without asking:

- create, label, comment on, and close issues;
- create worktrees and branches, push `issue/*` branches, and open PRs;
- squash-merge a PR into `main` once its lane gate passes and CI is green; this grant includes the automatic Docs/Pages publication triggered by that authorized merge;
- start, steer, and stop the worker sessions it started.

These always need the owner:

- a release, publish, deploy, or tag, except the Docs/Pages publication automatically triggered by an authorized merge above; manual Docs deploys and all other publications still need the owner;
- a force-push to `main`, or any rewrite of its history;
- a change to repository settings, secrets, or CI permissions;
- a new runtime dependency;
- deleting data or unmerged work;
- anything that no spec or ADR covers.

## GitHub is the state

| Label | Meaning |
|---|---|
| `lane:quick` · `lane:standard` · `lane:deep` · `lane:spike` | Route. The owner or the foreman sets it. |
| `status:ready` · `status:active` · `status:review` | Dispatchable · owned by a worker · PR waiting on its gate |
| `needs:owner` | Waits on a human decision. The question is in the last comment. |
| `ui` · `docs` | Selects visual or documentation expertise; lane and project gates still apply. |

Each issue body holds these fields:

- **Goal** (observable outcome, supported use and exclusions; for product work name the first usable path)
- **Acceptance criteria** (checkable)
- **Touches** (expected files or modules)
- **Source** (approved owner request, spec, ADR, or parent issue)
- **Validation** (how to try it, expected result, immediate safeguards, required checks and applicable evidence)
- **Depends on #n**

One implementation issue produces one branch (`issue/<n>-<slug>`) and one PR, whose body says `Closes #n`. Only the foreman changes labels, merges, and closes issues.

## Shared rules (every session)

- Load the `agent-guardrails` skill before you implement, test, review, or claim completion.
- **MVP-first:** prioritize the first usable path for the approved operating model and use the simplest complete solution. Route by concrete risk, not phase, file count or the “MVP” label. Do not infer reduced scope from “MVP” or waive approved criteria, security, data or access safeguards, the UI Floor, or mandatory gates. Put extra ideas in one line of your report, not in code.
- **Builder:** own the change and its checks against an independent expectation. For a real bug with a cheap, stable reproduction, get a failing regression test first; extend an existing test if possible. New behavior does not automatically require a new test.
- **Deep:** independent review is required. Add an independent tester's red → builder's green proof or a separate verifier for a named need or an explicit project, plan or issue requirement. All assigned checks and mandatory project/CI gates apply in every lane.
- Preserve stricter approved plan/issue gates and all gates for work already assigned, including follow-on roles for that work. The 0.9.0 defaults apply to new work only where those rules do not require more.
- For a usable milestone, the foreman requests one **Preview**: try the real flow with safe data and report reproduction steps, observed result and remaining limits through host progress. Keep working; a preview is not acceptance, approval or deployment. Without interim messaging, include it in the final report.
- Reuse suitable fixtures, synthetic data and verification tools. Run only the checks your brief assigns. Do not rerun a check that is already green unless something relevant changed.
- After 10–15 minutes without a checkable result, report the obstacle and next step; do not send routine updates or restart automatically. Bound long commands and browser waits, and stop your own test servers on exit.
- Run slow commands (full suites, builds, `gh run watch`) in the background where your host allows it, and never sleep-poll.
- **Talking to the foreman:** send an interim Preview through host progress; final evidence and decisions go on GitHub in the comment your role asks for. If the brief assigns an attempt, include `Foreman-Attempt: <uuid>` and `Foreman-SHA: <full SHA>` on separate lines (the actual commit covered by the report; explain if a blocked preflight has none). Run the wake-up step if specified, then end your turn.
- Workers are child sessions. Do not run `memo` or write shared memory, wiki, or knowledge notes; global "parent session" rules do not apply to you.
- Workers never start other factory workers, merge, push to `main`, edit labels, or close issues.

## UI work (the built dashboard, the themes, the shell, the authoring playbook)

- Dashboards are **Operate** surfaces: earned familiarity, standard controls, and a visual world that lends only type, palette, density and one signature move; the design still owns its layout (ADR 0004). Work in impeccable's Operate mode when it is installed; `project/archive/research/2026-12-02-ui-design-skills-review.md` states the rules either way.
- Rules come in tiers (ADR 0007). **Floor**, never waived: WCAG 2.2 A and AA, including a single-pointer path for every drag; one self-contained file; no horizontal scroll at 320 px or at doubled text; visible focus; reduced motion; no state by colour alone; tile order as configured within each group and in full on narrow screens. **Reflex**, waivable in the PR with guard evidence and a reason: soft-shadow card walls, equal tile sizes, bare KPIs, entrance animation, decorative colour, nested cards. **Finish**, answered in the PR, never blocking. The same Reflex waiver on three merged PRs is a house style: raise `needs:owner` to record it in `DESIGN.md` or an ADR.
- Every `ui` PR receives an independent reviewer; the foreman pastes Appendix A of the review into the brief with the issue's criteria.
- No marketing-page skill (Hallmark, taste-skill) directs a dashboard. The header line, the KPI tile, the `pie`, `donut` and `gauge` presets and the `pareto` second axis are deliberate (ADR 0007).

## Writing workers (builder, tester, writer)

1. **Preflight before any write.** Check that your cwd, branch, and base match the brief. If anything differs, post `BLOCKED: <mismatch>` on the issue and end your turn.
2. Do your role's part:
   - `tester`: write only the assigned independent tests and commit them red after observing the intended failure. Report a wrong premise rather than manufacturing a failure.
   - `builder`: implement the goal and show the agreed result. Preserve assigned independent tests and demonstrate green; never weaken a test to pass. If an expectation contradicts the contract, ask the foreman via the host; if unavailable, post `BLOCKED: <why>` on the issue and end your turn.
3. Choose implementation details within the brief. If an unresolved choice changes scope, a promised interface, or acceptance, post `BLOCKED: <question>` on the issue and end your turn. Never guess an owner decision.
4. Commit in small steps with messages like `<type>: <what> (#<n>)`, then push the branch.
   - Builders and writers open the PR with `gh pr create --fill --body "Closes #<n>"`.
   - Testers push only.
5. Post a report as a PR comment, or as an issue comment if no PR exists. Include:
   - what you ran or observed, compared with what you expected (red/green when required);
   - each acceptance criterion marked ✅ with evidence, or ❌ with the reason;
   - any checks you skipped;
   - one line of extra ideas.
6. End your turn. A fresh worker handles any next pass.

## Read-only workers (reviewer, verifier)

- **Reviewer**: apply the dispatch contract pasted in your brief. Bundle proven findings in one PR comment ending with the verdict `pass` or `fix-first`. Then end your turn. Never edit files or start a recheck.
- **Verifier**: build the real artifact and drive the assigned user journey through the CLI or browser. Post observations against the assigned acceptance criteria; for a recheck, cover only affected behavior and mandatory gates. Then end your turn. Report a failure; do not fix it.
